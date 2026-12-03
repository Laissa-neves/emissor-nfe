import 'dotenv/config';

function int(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isNaN(value) ? fallback : value;
}

export const config = {
  port: int('PORT', 3000),
  sefazMode: process.env.SEFAZ_MODE === 'homologacao' ? 'homologacao' : 'simulado',
  sefazUrl: process.env.SEFAZ_URL || '',
  sefazCaPath: process.env.SEFAZ_CA_PATH || undefined,
  certPath: process.env.CERT_PFX_PATH || 'certs/teste.pfx',
  certPassword: process.env.CERT_PFX_PASSWORD || 'teste123',
};
