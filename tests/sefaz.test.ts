import { DOMParser } from '@xmldom/xmldom';
import { beforeAll, describe, expect, it } from 'vitest';
import { HomologationSefaz } from '../src/sefaz/homologation';
import { SimulatedSefaz } from '../src/sefaz/simulated';
import { buildAuthorizationEnvelope, buildNfeProc, parseAuthorizationResponse } from '../src/sefaz/soap';
import { Certificate } from '../src/signature/certificate';
import { buildNfe } from '../src/nfe/builder';
import { signNfe, verifyNfeSignature } from '../src/signature/signer';
import { XmllintValidator } from '../src/xsd/validator';
import { FIXED_DATE, sampleOrder, signedSample, testCertificate } from './helpers';

const validator = new XmllintValidator();
let certificate: Certificate;
let signed: string;

beforeAll(() => {
  certificate = testCertificate();
  signed = signedSample(certificate);
});

describe('SEFAZ simulada', () => {
  const build = () => new SimulatedSefaz(validator, () => FIXED_DATE);

  it('autoriza e devolve um protocolo fictício', async () => {
    const result = await build().authorize(signed);

    expect(result).toMatchObject({
      authorized: true,
      statusCode: 100,
      reason: 'Autorizado o uso da NF-e',
      protocol: '135260000000001',
      receivedAt: '2026-12-01T12:30:00-03:00',
    });
    expect(result.protocolXml).toContain('<tpAmb>2</tpAmb>');
    expect(result.protocolXml).toContain('<nProt>135260000000001</nProt>');
  });

  it('rejeita a mesma nota enviada duas vezes', async () => {
    const sefaz = build();
    await sefaz.authorize(signed);

    expect(await sefaz.authorize(signed)).toMatchObject({ authorized: false, statusCode: 204 });
  });

  it('rejeita número repetido com outra chave de acesso', async () => {
    const sefaz = build();
    await sefaz.authorize(signed);
    const result = await sefaz.authorize(signedSample(certificate));

    expect(result.statusCode).toBe(539);
    expect(result.reason).toContain('Duplicidade');
  });

  it('rejeita XML fora do schema', async () => {
    const result = await build().authorize(signed.replace('<CFOP>5102</CFOP>', ''));

    expect(result).toMatchObject({ authorized: false, statusCode: 225 });
  });

  it('rejeita nota marcada como produção', async () => {
    const { xml } = buildNfe(sampleOrder(), { series: 1, number: 1, now: FIXED_DATE });
    const production = signNfe(xml.replace('<tpAmb>2</tpAmb>', '<tpAmb>1</tpAmb>'), certificate);

    expect(await build().authorize(production)).toMatchObject({ authorized: false, statusCode: 252 });
  });

  it('rejeita XML adulterado depois da assinatura', async () => {
    const result = await build().authorize(signed.replace('<vNF>149.80</vNF>', '<vNF>149.70</vNF>'));

    expect(result).toMatchObject({ authorized: false, statusCode: 297 });
  });

  it('rejeita emitente diferente do titular do certificado', async () => {
    const order = sampleOrder((input) => {
      input.issuer.cnpj = '99.999.999/0001-91';
    });
    const result = await build().authorize(signedSample(certificate, 1, order));

    expect(result).toMatchObject({ authorized: false, statusCode: 213 });
  });
});

describe('envelope SOAP do NFeAutorizacao4', () => {
  it('monta o lote síncrono dentro de nfeDadosMsg', () => {
    const envelope = buildAuthorizationEnvelope(signed, '123456789012345');
    const document = new DOMParser().parseFromString(envelope, 'text/xml');
    const body = document.getElementsByTagNameNS('http://www.w3.org/2003/05/soap-envelope', 'Body')[0];
    const message = body.getElementsByTagNameNS('http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4', 'nfeDadosMsg')[0];
    const batch = message.getElementsByTagNameNS('http://www.portalfiscal.inf.br/nfe', 'enviNFe')[0];

    expect(batch.getAttribute('versao')).toBe('4.00');
    expect(batch.getElementsByTagName('idLote')[0].textContent).toBe('123456789012345');
    expect(batch.getElementsByTagName('indSinc')[0].textContent).toBe('1');
    expect(batch.getElementsByTagName('NFe')).toHaveLength(1);
  });

  it('leva a nota sem alterar um byte, para a assinatura continuar válida', () => {
    const envelope = buildAuthorizationEnvelope(`<?xml version="1.0" encoding="UTF-8"?>${signed}`, '1');
    const inside = /<NFe .*<\/NFe>/.exec(envelope)![0];

    expect(inside).toBe(signed);
    expect(verifyNfeSignature(inside).valid).toBe(true);
    expect(envelope.match(/<\?xml/g)).toHaveLength(1);
  });
});

// respostas de exemplo, no formato do retEnviNFe
const soapResponse = (content: string) =>
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>' +
  '<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4">' +
  '<retEnviNFe versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">' +
  `<tpAmb>2</tpAmb><verAplic>SP_NFE_PL009_V4</verAplic>${content}</retEnviNFe>` +
  '</nfeResultMsg></soap:Body></soap:Envelope>';

const protocol = (cStat: number, xMotivo: string, nProt = '') =>
  '<cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>35</cUF><dhRecbto>2026-12-01T12:30:01-03:00</dhRecbto>' +
  '<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SP_NFE_PL009_V4</verAplic>' +
  '<chNFe>35261211222333000181550010000000011123456788</chNFe><dhRecbto>2026-12-01T12:30:01-03:00</dhRecbto>' +
  `${nProt ? `<nProt>${nProt}</nProt><digVal>abc=</digVal>` : ''}<cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo>` +
  '</infProt></protNFe>';

describe('leitura da resposta da SEFAZ', () => {
  it('lê a autorização e guarda o protNFe', () => {
    const result = parseAuthorizationResponse(soapResponse(protocol(100, 'Autorizado o uso da NF-e', '135260000012345')));

    expect(result).toMatchObject({
      authorized: true,
      statusCode: 100,
      reason: 'Autorizado o uso da NF-e',
      protocol: '135260000012345',
      receivedAt: '2026-12-01T12:30:01-03:00',
    });
    expect(result.protocolXml).toMatch(/^<protNFe [^>]*xmlns="http:\/\/www\.portalfiscal\.inf\.br\/nfe"/);

    const proc = buildNfeProc(signed, result.protocolXml!);
    const document = new DOMParser().parseFromString(proc, 'text/xml');
    expect(document.documentElement?.localName).toBe('nfeProc');
    expect(document.getElementsByTagName('nProt')[0].textContent).toBe('135260000012345');
    expect(verifyNfeSignature(/<NFe .*<\/NFe>/.exec(proc)![0]).valid).toBe(true);
  });

  it('trata 150, autorizado fora do prazo, como autorização', () => {
    const result = parseAuthorizationResponse(soapResponse(protocol(150, 'Autorizado o uso da NF-e, autorização fora de prazo', '135260000012346')));

    expect(result).toMatchObject({ authorized: true, statusCode: 150, protocol: '135260000012346' });
    expect(result.protocolXml).toContain('<cStat>150</cStat>');
  });

  it('lê a rejeição da nota', () => {
    const result = parseAuthorizationResponse(soapResponse(protocol(539, 'Rejeição: Duplicidade de NF-e')));

    expect(result).toEqual({
      authorized: false,
      statusCode: 539,
      reason: 'Rejeição: Duplicidade de NF-e',
      protocol: undefined,
      receivedAt: '2026-12-01T12:30:01-03:00',
      protocolXml: undefined,
    });
  });

  it('lê a rejeição do lote, que vem sem protNFe', () => {
    const result = parseAuthorizationResponse(
      soapResponse('<cStat>225</cStat><xMotivo>Rejeição: Falha no Schema XML do lote de NFe</xMotivo><cUF>35</cUF>'),
    );

    expect(result).toEqual({ authorized: false, statusCode: 225, reason: 'Rejeição: Falha no Schema XML do lote de NFe' });
  });

  it('falha quando a resposta não é um retEnviNFe', () => {
    expect(() => parseAuthorizationResponse('<html>Service Unavailable</html>')).toThrow('sem retEnviNFe');
  });
});

describe('cliente de homologação', () => {
  it('exige endereço https', () => {
    expect(() => new HomologationSefaz({ url: 'http://sefaz.exemplo.test/ws', certificate })).toThrow('https');
  });

  it('não envia nota marcada como produção', async () => {
    const sefaz = new HomologationSefaz({ url: 'https://sefaz.exemplo.test/ws', certificate });

    await expect(sefaz.authorize(signed.replace('<tpAmb>2</tpAmb>', '<tpAmb>1</tpAmb>'))).rejects.toThrow('tpAmb=2');
  });
});
