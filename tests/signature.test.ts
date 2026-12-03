import { createHash, createVerify, X509Certificate } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildNfe } from '../src/nfe/builder';
import { Certificate, certificateBase64, loadPfx } from '../src/signature/certificate';
import { createTestCertificate, TEST_CNPJ } from '../src/signature/test-certificate';
import { digestValue, signNfe, verifyNfeSignature } from '../src/signature/signer';
import { FIXED_DATE, sampleOrder, testCertificate } from './helpers';

let certificate: Certificate;
let unsigned: string;
let signed: string;

beforeAll(() => {
  certificate = testCertificate();
  unsigned = buildNfe(sampleOrder(), { series: 1, number: 1, now: FIXED_DATE, code: '12345678' }).xml;
  signed = signNfe(unsigned, certificate);
});

describe('certificado de teste', () => {
  it('é autoassinado e de uma empresa fictícia', () => {
    const x509 = new X509Certificate(certificate.certificatePem);

    expect(certificate.subject).toBe(`EMPRESA EXEMPLO LTDA:${TEST_CNPJ}`);
    expect(x509.issuer).toBe(x509.subject);
    expect(certificate.notAfter.getTime()).toBeGreaterThan(Date.now());
  });

  it('não abre com a senha errada', () => {
    expect(() => loadPfx(createTestCertificate('certa'), 'errada')).toThrow('arquivo ou senha inválidos');
  });
});

describe('assinatura digital', () => {
  it('assina a infNFe com os algoritmos do manual da NF-e', () => {
    expect(signed).toContain('</infNFe><Signature xmlns="http://www.w3.org/2000/09/xmldsig#">');
    expect(signed).toMatch(/<\/Signature><\/NFe>$/);
    expect(signed).toContain('<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>');
    expect(signed).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
    expect(signed).toContain('<Reference URI="#NFe35261211222333000181550010000000011123456788">');
    expect(signed).toContain(
      '<Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>' +
        '<Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></Transforms>',
    );
    expect(signed).toContain('<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>');
    expect(signed).toContain(`<X509Certificate>${certificateBase64(certificate.certificatePem)}</X509Certificate>`);
  });

  it('não altera o conteúdo da nota', () => {
    expect(signed.replace(/<Signature.*<\/Signature>/, '')).toBe(unsigned);
  });

  it('verifica a assinatura gerada', () => {
    expect(verifyNfeSignature(signed)).toEqual({ valid: true });
  });

  // conferência feita só com o crypto do Node, sem a biblioteca que assinou
  it('confere o digest e a assinatura de forma independente', () => {
    const namespace = 'xmlns="http://www.portalfiscal.inf.br/nfe"';
    const canonicalInfNFe = /<infNFe.*<\/infNFe>/
      .exec(unsigned)![0]
      .replace(/^<infNFe versao="4.00" (Id="NFe\d{44}")>/, `<infNFe ${namespace} $1 versao="4.00">`);
    const digest = createHash('sha1').update(canonicalInfNFe, 'utf8').digest('base64');
    expect(digestValue(signed)).toBe(digest);

    const canonicalSignedInfo = /<SignedInfo>.*<\/SignedInfo>/
      .exec(signed)![0]
      .replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">')
      .replace(/<(\w+)([^>]*)\/>/g, '<$1$2></$1>');
    const signature = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(signed)![1];
    const verifier = createVerify('RSA-SHA1').update(canonicalSignedInfo, 'utf8');
    expect(verifier.verify(certificate.certificatePem, signature, 'base64')).toBe(true);
  });

  it('falha quando o XML é adulterado depois de assinado', () => {
    const tampered = signed.replace('<vNF>149.80</vNF>', '<vNF>1.00</vNF>');

    expect(tampered).not.toBe(signed);
    expect(verifyNfeSignature(tampered).valid).toBe(false);
  });

  it('falha quando a assinatura é trocada ou removida', () => {
    const other = signNfe(unsigned.replace('<nNF>1</nNF>', '<nNF>2</nNF>'), certificate);
    const swapped = signed.replace(/<SignatureValue>[^<]+/, /<SignatureValue>[^<]+/.exec(other)![0]);

    expect(verifyNfeSignature(swapped).valid).toBe(false);
    expect(verifyNfeSignature(unsigned).valid).toBe(false);
  });

  it('falha quando a assinatura referencia outro elemento', () => {
    const wrongReference = signed.replace('URI="#NFe', 'URI="#XYZ');

    expect(verifyNfeSignature(wrongReference)).toEqual({
      valid: false,
      reason: 'a assinatura não referencia o Id da infNFe',
    });
  });
});
