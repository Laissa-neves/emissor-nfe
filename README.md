# Emissor NF-e

API que emite NF-e modelo 55 (layout 4.00) a partir de um pedido em JSON: gera o XML, assina com certificado A1, valida contra os schemas oficiais, envia à SEFAZ em homologação e gera o DANFE em PDF.

É uma versão de estudo, com dados fictícios, de um tipo de recurso que já construí em produção, onde integrei a emissão de NFC-e ao sistema de vendas.

## O que faz

- **XML da NF-e**: monta emitente, destinatário, itens, impostos do Simples Nacional (CSOSN 102), totais e pagamento a partir do pedido.
- **Chave de acesso**: calcula os 44 dígitos e o dígito verificador pelo módulo 11.
- **Assinatura digital**: XMLDSig enveloped sobre a `infNFe`, com RSA-SHA1 e C14N, como pede o manual da NF-e 4.00.
- **Validação XSD**: confere o XML assinado com os schemas oficiais do Portal Nacional da NF-e antes de enviar.
- **Envio à SEFAZ**: NFeAutorizacao4 em SOAP 1.2 com TLS mútuo, atrás de uma interface com dois modos, `simulado` e `homologacao`.
- **DANFE**: PDF em retrato com emitente, chave de acesso em código de barras Code 128, destinatário, itens, totais, protocolo e a tarja "SEM VALOR FISCAL".
- **Só homologação**: o serviço recusa `tpAmb=1`. Não há caminho para emitir em produção.

## Stack

Node.js, TypeScript, Express, Zod, xml-crypto, node-forge, xmllint-wasm, PDFKit, Vitest e GitHub Actions.

## Como rodar

Em modo simulado, sem certificado de verdade e sem falar com a SEFAZ:

```bash
cp .env.example .env
npm install
npm run cert:teste
npm run dev
```

`npm run cert:teste` cria `certs/teste.pfx`, um certificado autoassinado da empresa fictícia "EMPRESA EXEMPLO LTDA". A pasta `certs/` não é versionada. Se o arquivo não existir, o modo simulado gera um certificado igual em memória ao subir.

### Emitindo uma nota

```bash
curl -X POST http://localhost:3000/nfe \
  -H 'Content-Type: application/json' \
  -d @exemplos/pedido.json
```

A resposta traz a chave de acesso e o protocolo:

```json
{
  "accessKey": "35261211222333000181550010000000011698907158",
  "number": 1,
  "series": 1,
  "status": "autorizada",
  "cStat": 100,
  "xMotivo": "Autorizado o uso da NF-e",
  "protocol": "135260000000001",
  "issuedAt": "2026-12-03T19:54:54-03:00",
  "authorizedAt": "2026-12-03T19:54:54-03:00",
  "issuer": { "cnpj": "11222333000181", "name": "Empresa Exemplo Ltda" },
  "recipient": { "document": "99999999000191", "name": "Cliente Exemplo Comércio Ltda" },
  "total": 149.8,
  "links": {
    "xml": "/nfe/35261211222333000181550010000000011698907158/xml",
    "danfe": "/nfe/35261211222333000181550010000000011698907158/danfe"
  }
}
```

Com a chave, baixe o XML autorizado e o DANFE:

```bash
curl -o nota.xml http://localhost:3000/nfe/CHAVE/xml
curl -o danfe.pdf http://localhost:3000/nfe/CHAVE/danfe
```

Sem `number`, a nota recebe o próximo número da série. Para ver uma rejeição, envie o mesmo pedido duas vezes com `"number": 1`: a segunda volta com `cStat` 539, duplicidade.

### Postman

A coleção em `postman/emissor-nfe.postman_collection.json` tem as requisições na ordem de uso. A emissão guarda a chave de acesso, e as consultas seguintes usam essa chave.

### Enviando à SEFAZ de homologação

Exige um certificado A1 válido da ICP-Brasil e um emitente credenciado em homologação na UF. No `.env`, defina `SEFAZ_MODE=homologacao`, `SEFAZ_URL` com o endereço do NFeAutorizacao4 de homologação da UF, e `CERT_PFX_PATH` e `CERT_PFX_PASSWORD` com o certificado. Se o Node não reconhecer o certificado do servidor da SEFAZ, aponte `SEFAZ_CA_PATH` para a cadeia da ICP-Brasil em PEM. O certificado nunca deve ir para o repositório.

## API

| Método | Rota | O que faz |
|---|---|---|
| `POST` | `/nfe` | Emite a nota: gera o XML, assina, valida, envia e guarda |
| `GET` | `/nfe/:chave` | Dados da nota autorizada |
| `GET` | `/nfe/:chave/xml` | XML autorizado (`nfeProc`: nota assinada e protocolo) |
| `GET` | `/nfe/:chave/danfe` | DANFE em PDF |
| `GET` | `/health` | Situação do serviço e modo de envio |

Respostas de erro do `POST /nfe`:

| Status | Quando |
|---|---|
| `400` | Pedido inválido. O campo `errors` lista o que está errado |
| `422` | Pedido de produção, pagamento que não fecha com o total, XML fora do schema ou nota rejeitada pela SEFAZ (com `cStat` e `xMotivo`) |
| `502` | Falha de comunicação com a SEFAZ, ou lote recebido sem resultado (`cStat` 103 ou 105). A resposta leva a `accessKey`, porque nesses casos não se sabe se a nota foi autorizada |

## Como está organizado

```
src/
  nfe/order.ts            formato do pedido e validação de entrada
  nfe/access-key.ts       chave de acesso e dígito verificador
  nfe/builder.ts          XML da NF-e e cálculo dos totais
  nfe/issuer.ts           o fluxo de emissão, do pedido à nota guardada
  signature/              leitura do A1, assinatura, verificação e certificado de teste
  xsd/validator.ts        validação contra os schemas
  sefaz/soap.ts           envelope do NFeAutorizacao4 e leitura do retorno
  sefaz/simulated.ts      SEFAZ simulada, com autorização e rejeições
  sefaz/homologation.ts   envio real, com TLS mútuo
  danfe/                  PDF e código de barras Code 128
  store/                  armazenamento em memória
  app.ts                  rotas HTTP
schemas/                  XSD oficiais da NF-e 4.00
scripts/                  geração do certificado de teste
exemplos/pedido.json      pedido de exemplo
tests/                    testes de cada etapa e das rotas
```

O fluxo do `POST /nfe`:

```
pedido ──► XML ──► assinatura ──► XSD ──► SEFAZ ──► nfeProc guardado
             │                     │        │
             └─ 422 pagamento      └─ 422   └─ 422 rejeição, 502 sem resposta
```

A SEFAZ fica atrás da interface `SefazClient` e o armazenamento atrás de `NfeStore`. As rotas e o fluxo de emissão não sabem qual implementação está em uso, o que permite testar tudo sem rede e trocar a memória por um banco sem mexer na emissão.

## Schemas

Os arquivos em `schemas/` são os oficiais, sem alteração, do Pacote de Liberação nº 010h v.1.03 (publicado em 13/11/2026), baixado do [Portal Nacional da NF-e](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=BMPFMBoln3w=), na área de Schemas XML: `nfe_v4.00.xsd`, `leiauteNFe_v4.00.xsd`, `tiposBasico_v4.00.xsd`, `DFeTiposBasicos_v1.00.xsd` e `xmldsig-core-schema_v1.01.xsd`. Para atualizar, basta substituir os arquivos pelos de um pacote mais novo.

A validação usa a libxml2 compilada para WebAssembly (xmllint-wasm), que roda igual no macOS, no Linux e no CI, sem compilar nada nativo.

## Decisões e limites

- **Dados fictícios.** O CNPJ 11.222.333/0001-81 do emitente e o 99.999.999/0001-91 do destinatário são números de exemplo: só têm dígitos verificadores válidos. Não foi conferido na Receita se algum deles está atribuído a uma empresa. As razões sociais, os endereços e a inscrição estadual também são inventados.
- **Certificado de teste.** É autoassinado e não tem validade na ICP-Brasil. Serve para exercitar a assinatura e é recusado por qualquer SEFAZ. Nenhum certificado é versionado.
- **Produção bloqueada.** O XML sai sempre com `tpAmb=2`, o pedido com `environment: 1` é recusado e o cliente de homologação não envia nota marcada como produção. O nome do destinatário no XML é trocado por "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL", como a SEFAZ exige nesse ambiente. O nome original fica na resposta da API e nos dados adicionais do DANFE.
- **A validação vem depois da assinatura.** O schema oficial exige o elemento `Signature` dentro de `NFe`, então a ordem é gerar, assinar, validar e enviar.
- **O modo `homologacao` não foi testado contra a SEFAZ.** Isso exige certificado válido e emitente credenciado, que este projeto não tem. Os testes cobrem a montagem do envelope SOAP e a leitura do retorno com XML de exemplo. A conexão com TLS mútuo está implementada, mas sem prova contra o servidor real.
- **A SEFAZ simulada confere pouca coisa.** Schema, ambiente, assinatura, CNPJ do certificado e duplicidade (rejeições 225, 252, 297, 213, 204 e 539). As centenas de regras de negócio da SEFAZ real ficaram de fora, e o protocolo devolvido é fictício.
- **Valores com casas limitadas.** Quantidade e preço unitário aceitam até 4 casas decimais, e desconto e pagamento até 2, que é o que vai no XML. O valor do item é calculado com inteiros a partir desses números, e meio centavo arredonda para cima.
- **Consumidor final.** Sem `finalConsumer` no destinatário, quem não tem inscrição estadual sai como consumidor final (`indFinal=1`) e quem tem sai como revenda. O campo existe para o contribuinte que compra para uso próprio.
- **Sem resposta, a situação da nota fica desconhecida.** Se a SEFAZ não responde a tempo, a nota pode ter sido autorizada do outro lado. A API devolve 502 com a chave de acesso e não guarda nada. A consulta pela chave (NFeConsultaProtocolo4), que resolveria a dúvida, não foi implementada.
- **Só envio síncrono.** O lote vai com uma nota e `indSinc=1`. A consulta de recibo (NFeRetAutorizacao4), usada quando a SEFAZ responde de forma assíncrona (`cStat` 103 ou 105), não foi implementada: a emissão volta com 502.
- **Impostos de exemplo.** Toda nota sai como venda de emitente do Simples Nacional: CSOSN 102, PIS e COFINS com CST 49 e valores zerados. Regime normal, ICMS ST, IPI, DIFAL, frete e os grupos da reforma tributária (IBS e CBS) não são tratados.
- **Sem cancelamento, carta de correção, inutilização e contingência.** O projeto cobre só a autorização.
- **DANFE simplificado.** Tem os blocos principais, mas não segue todas as medidas do manual de orientação. Faltam o canhoto, os dados do transportador e as faturas.
- **Uma emissão por vez.** As emissões entram em fila dentro do processo, para duas notas não receberem o mesmo número. Com mais de uma instância, a numeração precisa ser controlada no banco.
- **Sem login e sem banco.** As notas ficam em memória e somem ao reiniciar. Em produção, as rotas precisam de autenticação e o XML autorizado tem de ser guardado pelo prazo legal.

## Testes

```bash
npm test
```

Os testes rodam sem rede e sem certificado em disco: o certificado é gerado em memória. Cobrem a chave de acesso e o dígito verificador, a geração do XML, a validação XSD (nota válida e inválida), a assinatura (inclusive adulterar o XML e ver a verificação falhar, e uma conferência do digest feita só com o `crypto` do Node), a SEFAZ simulada, o envelope SOAP, a leitura do retorno, o código de barras, o PDF e as rotas.

`npm run typecheck` confere os tipos do código e dos testes.
