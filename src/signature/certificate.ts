import forge from 'node-forge';

export interface Certificate {
  privateKeyPem: string;
  certificatePem: string;
  subject: string;
  notAfter: Date;
}

// lê o A1 com node-forge porque o OpenSSL 3 do Node recusa os PFX antigos (RC2/3DES) por padrão
export function loadPfx(pfx: Buffer, password: string): Certificate {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')), password);
  } catch {
    throw new Error('não foi possível abrir o certificado: arquivo ou senha inválidos');
  }

  const keyBags = {
    ...p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag }),
    ...p12.getBags({ bagType: forge.pki.oids.keyBag }),
  };
  const key = Object.values(keyBags).flat()[0]?.key;
  const certificates = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((bag) => bag.cert)
    .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
  if (!key || certificates.length === 0) throw new Error('o certificado não tem chave privada');

  // o PFX pode trazer a cadeia inteira; o certificado do titular é o que não é autoridade
  const own = certificates.find((cert) => !isAuthority(cert)) ?? certificates[0];

  return {
    privateKeyPem: forge.pki.privateKeyToPem(key),
    certificatePem: forge.pki.certificateToPem(own),
    subject: String(own.subject.getField('CN')?.value ?? ''),
    notAfter: own.validity.notAfter,
  };
}

function isAuthority(cert: forge.pki.Certificate): boolean {
  const constraints = cert.getExtension('basicConstraints') as { cA?: boolean } | null;
  return Boolean(constraints?.cA);
}

// conteúdo em base64 do certificado, como vai no X509Certificate
export function certificateBase64(certificatePem: string): string {
  return certificatePem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
}
