import fs from 'node:fs';
import https from 'node:https';
import { Certificate } from '../signature/certificate';
import { AUTHORIZATION_ACTION, buildAuthorizationEnvelope, parseAuthorizationResponse } from './soap';
import { AuthorizationResult, SefazClient, SefazError } from './types';

interface HomologationOptions {
  url: string;
  certificate: Certificate;
  // cadeia da ICP-Brasil em PEM, quando o Node não reconhece o certificado do servidor
  caPath?: string;
  timeoutMs?: number;
}

// envia ao NFeAutorizacao4 de homologação. O certificado A1 identifica o emitente no TLS mútuo
export class HomologationSefaz implements SefazClient {
  readonly name = 'homologacao';
  private readonly agent: https.Agent;

  constructor(private readonly options: HomologationOptions) {
    if (!/^https:\/\//.test(options.url)) throw new Error('SEFAZ_URL precisa ser um endereço https');
    this.agent = new https.Agent({
      key: options.certificate.privateKeyPem,
      cert: options.certificate.certificatePem,
      ca: options.caPath ? fs.readFileSync(options.caPath) : undefined,
    });
  }

  async authorize(signedXml: string): Promise<AuthorizationResult> {
    if (!signedXml.includes('<tpAmb>2</tpAmb>')) {
      throw new SefazError('só é permitido enviar notas de homologação (tpAmb=2)');
    }
    const envelope = buildAuthorizationEnvelope(signedXml, String(Date.now()));
    return parseAuthorizationResponse(await this.post(envelope));
  }

  private post(envelope: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const request = https.request(
        this.options.url,
        {
          method: 'POST',
          agent: this.agent,
          timeout: this.options.timeoutMs ?? 30_000,
          headers: {
            'Content-Type': `application/soap+xml; charset=utf-8; action="${AUTHORIZATION_ACTION}"`,
            'Content-Length': Buffer.byteLength(envelope),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            if (response.statusCode !== 200) {
              reject(new SefazError(`SEFAZ respondeu HTTP ${response.statusCode}`));
            } else {
              resolve(body);
            }
          });
        },
      );
      request.on('timeout', () => request.destroy(new SefazError('tempo esgotado ao falar com a SEFAZ')));
      request.on('error', (error) => reject(error instanceof SefazError ? error : new SefazError(error.message)));
      request.end(envelope);
    });
  }
}
