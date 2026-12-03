import express, { NextFunction, Request, Response } from 'express';
import { renderDanfe } from './danfe/danfe';
import { isValidAccessKey } from './nfe/access-key';
import { IssueError, NfeIssuer } from './nfe/issuer';
import { SefazClient } from './sefaz/types';
import { Certificate } from './signature/certificate';
import { NfeRecord, NfeStore } from './store/types';
import { XsdValidator } from './xsd/validator';

interface AppOptions {
  store: NfeStore;
  validator: XsdValidator;
  sefaz: SefazClient;
  certificate: Certificate;
}

function summary(record: NfeRecord) {
  const { data } = record;
  return {
    accessKey: record.accessKey,
    number: data.number,
    series: data.series,
    status: record.status,
    cStat: record.statusCode,
    xMotivo: record.reason,
    protocol: record.protocol,
    issuedAt: data.issuedAt,
    authorizedAt: record.receivedAt,
    issuer: { cnpj: data.issuer.cnpj, name: data.issuer.name },
    recipient: { document: data.recipient.cnpj ?? data.recipient.cpf, name: data.recipient.name },
    total: data.totals.invoice,
    links: {
      xml: `/nfe/${record.accessKey}/xml`,
      danfe: `/nfe/${record.accessKey}/danfe`,
    },
  };
}

export function createApp({ store, validator, sefaz, certificate }: AppOptions) {
  const app = express();
  const issuer = new NfeIssuer({ store, validator, sefaz, certificate });

  app.use(express.json({ limit: '500kb' }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', sefaz: sefaz.name, environment: 'homologacao' }));

  app.post('/nfe', async (req, res) => {
    try {
      const record = await issuer.issue(req.body);
      res.status(201).json(summary(record));
    } catch (error) {
      if (error instanceof IssueError) {
        return res.status(error.httpStatus).json({ error: error.message, ...error.details });
      }
      console.error('falha na emissão:', error);
      res.status(500).json({ error: 'não foi possível emitir a nota' });
    }
  });

  // as rotas de consulta recebem a chave de acesso de 44 dígitos
  app.param('accessKey', async (req, res, next, accessKey: string) => {
    if (!isValidAccessKey(accessKey)) return res.status(400).json({ error: 'chave de acesso inválida' });
    const record = await store.find(accessKey);
    if (!record) return res.status(404).json({ error: 'nota não encontrada' });
    res.locals.record = record;
    next();
  });

  app.get('/nfe/:accessKey', (_req, res) => res.json(summary(res.locals.record)));

  app.get('/nfe/:accessKey/xml', (_req, res) => {
    const record: NfeRecord = res.locals.record;
    res.type('application/xml').attachment(`${record.accessKey}-procNFe.xml`).send(record.xml);
  });

  app.get('/nfe/:accessKey/danfe', async (_req, res) => {
    const record: NfeRecord = res.locals.record;
    const pdf = await renderDanfe(record);
    res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="${record.accessKey}-danfe.pdf"`);
    res.send(pdf);
  });

  app.use((error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (error.status === 400 || error.status === 413) {
      return res.status(error.status).json({ error: 'corpo da requisição inválido' });
    }
    console.error(error);
    res.status(500).json({ error: 'erro interno' });
  });

  return app;
}
