import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { createTestCertificate, TEST_CNPJ, TEST_COMPANY } from '../src/signature/test-certificate';

const file = process.env.CERT_PFX_PATH || 'certs/teste.pfx';
const password = process.env.CERT_PFX_PASSWORD || 'teste123';

fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, createTestCertificate(password));

console.log(`certificado de teste gravado em ${file}`);
console.log(`titular fictício: ${TEST_COMPANY}, CNPJ ${TEST_CNPJ}`);
console.log('autoassinado: serve para assinar e testar, não é aceito pela SEFAZ');
