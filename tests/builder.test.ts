import { describe, expect, it } from 'vitest';
import { isValidAccessKey } from '../src/nfe/access-key';
import { buildNfe, formatDateTime, HOMOLOGATION_RECIPIENT_NAME, OrderError } from '../src/nfe/builder';
import { orderSchema } from '../src/nfe/order';
import { FIXED_DATE, sampleInput, sampleOrder } from './helpers';

const options = { series: 1, number: 42, now: FIXED_DATE, code: '48271935' };

describe('geração do XML', () => {
  it('monta a NF-e modelo 55 com a chave de acesso no Id', () => {
    const { xml, data } = buildNfe(sampleOrder(), options);

    expect(data.accessKey).toBe('35261211222333000181550010000000421482719356');
    expect(isValidAccessKey(data.accessKey)).toBe(true);
    expect(xml).toMatch(/^<NFe xmlns="http:\/\/www\.portalfiscal\.inf\.br\/nfe"><infNFe versao="4\.00" Id="NFe35261211222333000181550010000000421482719356">/);
    expect(xml).toContain('<mod>55</mod><serie>1</serie><nNF>42</nNF><dhEmi>2026-12-01T12:30:00-03:00</dhEmi>');
    expect(xml).toContain('<cNF>48271935</cNF>');
    expect(xml).toContain('<cDV>6</cDV>');
    expect(xml).toContain('<emit><CNPJ>11222333000181</CNPJ><xNome>Empresa Exemplo Ltda</xNome>');
  });

  it('emite sempre em homologação, com o nome do destinatário exigido pela SEFAZ', () => {
    const { xml, data } = buildNfe(sampleOrder(), options);

    expect(xml).toContain('<tpAmb>2</tpAmb>');
    expect(xml).toContain(`<dest><CNPJ>99999999000191</CNPJ><xNome>${HOMOLOGATION_RECIPIENT_NAME}</xNome>`);
    expect(xml).not.toContain('Cliente Exemplo');
    expect(data.recipient.name).toBe('Cliente Exemplo Comércio Ltda');
  });

  it('calcula itens, totais e pagamento', () => {
    const { xml, data } = buildNfe(sampleOrder(), options);

    expect(data.totals).toEqual({ products: 153.3, discount: 3.5, invoice: 149.8 });
    expect(xml).toContain('<qCom>2.0000</qCom><vUnCom>39.9000</vUnCom><vProd>79.80</vProd>');
    expect(xml).toContain('<vProd>153.30</vProd>');
    expect(xml).toContain('<vDesc>3.50</vDesc><vII>0.00</vII>');
    expect(xml).toContain('<vNF>149.80</vNF>');
    expect(xml).toContain('<pag><detPag><tPag>15</tPag><vPag>149.80</vPag></detPag></pag>');
    expect(xml.match(/<det nItem=/g)).toHaveLength(2);
  });

  it('usa os impostos do Simples Nacional', () => {
    const { xml } = buildNfe(sampleOrder(), options);

    expect(xml).toContain('<CRT>1</CRT>');
    expect(xml).toContain('<ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS>');
    expect(xml).toContain('<PISOutr><CST>49</CST>');
  });

  it('troca CFOP e destino quando o destinatário é de outro estado', () => {
    const order = sampleOrder((input) => {
      input.recipient.address.state = 'MG';
      input.recipient.address.cityCode = '3106200';
      input.recipient.address.city = 'Belo Horizonte';
    });
    const { xml } = buildNfe(order, options);

    expect(xml).toContain('<idDest>2</idDest>');
    expect(xml).toContain('<CFOP>6102</CFOP>');
  });

  it('aceita destinatário pessoa física', () => {
    const order = sampleOrder((input) => {
      delete input.recipient.cnpj;
      input.recipient.cpf = '123.456.789-09';
    });

    expect(buildNfe(order, options).xml).toContain('<dest><CPF>12345678909</CPF>');
  });

  it('escapa caracteres especiais e remove quebras de linha', () => {
    const order = sampleOrder((input) => {
      input.items[0].description = 'Capa "A&B" <azul>\n  tamanho M';
    });

    expect(buildNfe(order, options).xml).toContain('<xProd>Capa &quot;A&amp;B&quot; &lt;azul&gt; tamanho M</xProd>');
  });

  it('recusa pagamento diferente do total e CFOP que não combina com a UF', () => {
    const wrongPayment = sampleOrder((input) => {
      input.payments[0].amount = 100;
    });
    const wrongCfop = sampleOrder((input) => {
      input.items[0].cfop = '6102';
    });

    expect(() => buildNfe(wrongPayment, options)).toThrow(OrderError);
    expect(() => buildNfe(wrongCfop, options)).toThrow('CFOP 6102');
  });

  it('calcula o valor do item dos mesmos números de 4 casas que vão no XML', () => {
    const order = sampleOrder((input) => {
      input.items = [
        { code: 'A', description: 'Item fracionado', ncm: '39269090', unit: 'KG', quantity: 1.2345, unitPrice: 3.3333 },
        // 3 x 0,335 = 1,005: com ponto flutuante vira 1,00
        { code: 'B', description: 'Item de meio centavo', ncm: '39269090', unit: 'UN', quantity: 3, unitPrice: 0.335 },
      ];
      input.payments = [{ method: '01', amount: 5.12 }];
    });
    const { xml, data } = buildNfe(order, options);

    expect(xml).toContain('<qCom>1.2345</qCom><vUnCom>3.3333</vUnCom><vProd>4.11</vProd>');
    expect(xml).toContain('<qCom>3.0000</qCom><vUnCom>0.3350</vUnCom><vProd>1.01</vProd>');
    expect(data.totals).toEqual({ products: 5.12, discount: 0, invoice: 5.12 });
  });

  it('recusa item que não chega a um centavo', () => {
    const order = sampleOrder((input) => {
      input.items[0].quantity = 0.0001;
      input.items[0].unitPrice = 0.01;
    });

    expect(() => buildNfe(order, options)).toThrow('valor do item CAP-001 menor que um centavo');
  });

  it('marca consumidor final pela inscrição estadual, a não ser que o pedido diga', () => {
    const withRegistration = sampleOrder((input) => {
      input.recipient.stateRegistration = '110042490114';
    });
    const finalWithRegistration = sampleOrder((input) => {
      input.recipient.stateRegistration = '110042490114';
      input.recipient.finalConsumer = true;
    });

    expect(buildNfe(sampleOrder(), options).xml).toContain('<indFinal>1</indFinal>');
    expect(buildNfe(withRegistration, options).xml).toContain('<indFinal>0</indFinal>');
    expect(buildNfe(finalWithRegistration, options).xml).toContain('<indFinal>1</indFinal>');
  });

  it('formata a data no horário de Brasília', () => {
    expect(formatDateTime(new Date('2026-01-01T01:00:00Z'))).toBe('2025-12-31T22:00:00-03:00');
  });
});

describe('validação do pedido', () => {
  it('recusa CNPJ com dígito errado, pedido sem itens e produção', () => {
    const badCnpj = sampleInput();
    badCnpj.issuer.cnpj = '11.222.333/0001-80';
    const noItems = { ...sampleInput(), items: [] };
    const production = { ...sampleInput(), environment: 1 };

    expect(orderSchema.safeParse(badCnpj).success).toBe(false);
    expect(orderSchema.safeParse(noItems).success).toBe(false);
    expect(orderSchema.safeParse(production).success).toBe(false);
  });

  it('recusa mais casas decimais do que o XML leva', () => {
    const errors = (change: (input: ReturnType<typeof sampleInput>) => void) => {
      const input = sampleInput();
      change(input);
      const result = orderSchema.safeParse(input);
      return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    };

    expect(errors((i) => (i.items[0].quantity = 1.23456))).toEqual(['items.0.quantity: quantidade com no máximo 4 casas decimais']);
    expect(errors((i) => (i.items[0].unitPrice = 0.00001))).toEqual(['items.0.unitPrice: preço unitário com no máximo 4 casas decimais']);
    expect(errors((i) => (i.items[1].discount = 0.005))).toEqual(['items.1.discount: valor com no máximo 2 casas decimais']);
    expect(errors((i) => (i.payments[0].amount = 149.805))).toEqual(['payments.0.amount: valor com no máximo 2 casas decimais']);
    expect(errors((i) => (i.items[0].unitPrice = 39.9))).toEqual([]);
  });

  it('exige cnpj ou cpf do destinatário, nunca os dois', () => {
    const both = sampleInput();
    both.recipient.cpf = '12345678909';
    const none = sampleInput();
    delete none.recipient.cnpj;

    expect(orderSchema.safeParse(both).success).toBe(false);
    expect(orderSchema.safeParse(none).success).toBe(false);
  });
});
