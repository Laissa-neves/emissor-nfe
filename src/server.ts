import fs from 'node:fs';
import { createApp } from './app';
import { config } from './config';
import { HomologationSefaz } from './sefaz/homologation';
import { SimulatedSefaz } from './sefaz/simulated';
import { Certificate, loadPfx } from './signature/certificate';
import { createTestCertificate } from './signature/test-certificate';
import { MemoryStore } from './store/memory';
import { XmllintValidator } from './xsd/validator';

function loadCertificate(): Certificate {
  if (fs.existsSync(config.certPath)) {
    return loadPfx(fs.readFileSync(config.certPath), config.certPassword);
  }
  if (config.sefazMode === 'homologacao') {
    throw new Error(`certificado não encontrado em ${config.certPath}`);
  }
  console.log(`sem certificado em ${config.certPath}: usando um de teste, gerado em memória`);
  return loadPfx(createTestCertificate(config.certPassword), config.certPassword);
}

const certificate = loadCertificate();
const validator = new XmllintValidator();
const sefaz =
  config.sefazMode === 'homologacao'
    ? new HomologationSefaz({ url: config.sefazUrl, certificate, caPath: config.sefazCaPath })
    : new SimulatedSefaz(validator);

const app = createApp({ store: new MemoryStore(), validator, sefaz, certificate });

app.listen(config.port, () => {
  console.log(`emissor de NF-e na porta ${config.port} (SEFAZ: ${sefaz.name}, ambiente de homologação)`);
  console.log(`certificado: ${certificate.subject}`);
});
