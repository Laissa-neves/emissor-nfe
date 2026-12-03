import { generateKeyPairSync } from 'node:crypto';
import forge from 'node-forge';

export const TEST_COMPANY = 'EMPRESA EXEMPLO LTDA';
// CNPJ fictício, com dígitos verificadores válidos
export const TEST_CNPJ = '11222333000181';

// certificado autoassinado de uma empresa fictícia. Não tem validade na ICP-Brasil nem na SEFAZ
export function createTestCertificate(password: string): Buffer {
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const privateKey = forge.pki.privateKeyFromPem(pair.privateKey);

  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(pair.publicKey);
  cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(8));
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  // mesmo formato de nome dos certificados e-CNPJ: razão social e CNPJ
  const name = [
    { name: 'countryName', value: 'BR' },
    { name: 'organizationName', value: 'Certificado de Teste' },
    { name: 'organizationalUnitName', value: 'Autoassinado, sem validade fiscal' },
    { name: 'commonName', value: `${TEST_COMPANY}:${TEST_CNPJ}` },
  ];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, keyEncipherment: true },
    { name: 'extKeyUsage', clientAuth: true },
  ]);
  cert.sign(privateKey, forge.md.sha256.create());

  const p12 = forge.pkcs12.toPkcs12Asn1(privateKey, cert, password, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary');
}
