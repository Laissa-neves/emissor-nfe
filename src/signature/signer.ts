import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';
import { Certificate, certificateBase64 } from './certificate';

// algoritmos exigidos pelo manual da NF-e 4.00
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
const SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';
const DSIG_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#';

export interface SignatureCheck {
  valid: boolean;
  reason?: string;
}

// assinatura enveloped sobre a infNFe, colocada logo depois dela, dentro de NFe
export function signNfe(xml: string, certificate: Certificate): string {
  const signer = new SignedXml({
    privateKey: certificate.privateKeyPem,
    publicCert: certificate.certificatePem,
    signatureAlgorithm: RSA_SHA1,
    canonicalizationAlgorithm: C14N,
    // a SEFAZ só aceita o certificado do titular dentro de X509Data
    getKeyInfoContent: () =>
      `<X509Data><X509Certificate>${certificateBase64(certificate.certificatePem)}</X509Certificate></X509Data>`,
  });

  signer.addReference({
    xpath: "//*[local-name(.)='infNFe']",
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: SHA1,
  });
  signer.computeSignature(xml, {
    location: { reference: "//*[local-name(.)='infNFe']", action: 'after' },
  });

  return signer.getSignedXml();
}

export function verifyNfeSignature(xml: string): SignatureCheck {
  try {
    const document = new DOMParser().parseFromString(xml, 'text/xml');
    const signatures = document.getElementsByTagNameNS(DSIG_NAMESPACE, 'Signature');
    if (signatures.length !== 1) return { valid: false, reason: 'o XML precisa ter exatamente uma assinatura' };
    const signature = signatures[0];

    const infNFe = document.getElementsByTagName('infNFe')[0];
    const reference = signature.getElementsByTagNameNS(DSIG_NAMESPACE, 'Reference')[0];
    if (!infNFe || reference?.getAttribute('URI') !== `#${infNFe.getAttribute('Id')}`) {
      return { valid: false, reason: 'a assinatura não referencia o Id da infNFe' };
    }

    const certificate = signature.getElementsByTagNameNS(DSIG_NAMESPACE, 'X509Certificate')[0]?.textContent;
    if (!certificate) return { valid: false, reason: 'assinatura sem certificado' };

    const verifier = new SignedXml({
      publicCert: `-----BEGIN CERTIFICATE-----\n${certificate.trim()}\n-----END CERTIFICATE-----`,
    });
    verifier.loadSignature(signature as unknown as Node);
    return verifier.checkSignature(xml) ? { valid: true } : { valid: false, reason: 'assinatura não confere' };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : 'assinatura não confere' };
  }
}

export function digestValue(signedXml: string): string {
  return /<DigestValue>([^<]+)<\/DigestValue>/.exec(signedXml)?.[1] ?? '';
}
