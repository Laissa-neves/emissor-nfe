import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { SimulatedSefaz } from '../src/sefaz/simulated';
import { SefazClient, SefazError } from '../src/sefaz/types';
import { Certificate } from '../src/signature/certificate';
import { verifyNfeSignature } from '../src/signature/signer';
import { MemoryStore } from '../src/store/memory';
import { XmllintValidator } from '../src/xsd/validator';
import { sampleInput, testCertificate } from './helpers';

const validator = new XmllintValidator();
let certificate: Certificate;

beforeAll(() => {
  certificate = testCertificate();
});

const build = (sefaz: SefazClient = new SimulatedSefaz(validator)) =>
  createApp({ store: new MemoryStore(), validator, sefaz, certificate });

describe('POST /nfe', () => {
  it('gera, assina, valida, envia e devolve a nota autorizada', async () => {
    const response = await request(build()).post('/nfe').send(sampleInput());

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      number: 1,
      series: 1,
      status: 'autorizada',
      cStat: 100,
      total: 149.8,
      issuer: { cnpj: '11222333000181', name: 'Empresa Exemplo Ltda' },
    });
    expect(response.body.accessKey).toMatch(/^35\d{4}11222333000181550010000000011\d{9}$/);
    expect(response.body.protocol).toMatch(/^135\d{12}$/);
    expect(response.body.links.danfe).toBe(`/nfe/${response.body.accessKey}/danfe`);
  });

  it('numera as notas em sequência por série', async () => {
    const app = build();
    const first = await request(app).post('/nfe').send(sampleInput());
    const second = await request(app).post('/nfe').send(sampleInput());
    const otherSeries = await request(app).post('/nfe').send({ ...sampleInput(), series: 2 });

    expect([first.body.number, second.body.number, otherSeries.body.number]).toEqual([1, 2, 1]);
  });

  it('não repete número em emissões simultâneas', async () => {
    const app = build();
    const responses = await Promise.all([1, 2, 3].map(() => request(app).post('/nfe').send(sampleInput())));

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(responses.map((r) => r.body.number).sort()).toEqual([1, 2, 3]);
  });

  it('recusa emissão em produção', async () => {
    const response = await request(build()).post('/nfe').send({ ...sampleInput(), environment: 1 });

    expect(response.status).toBe(422);
    expect(response.body.error).toContain('homologação');
  });

  it('recusa pedido inválido e mostra os campos', async () => {
    const input = sampleInput();
    input.issuer.cnpj = '11.222.333/0001-99';
    input.items[0].ncm = '123';
    const response = await request(build()).post('/nfe').send(input);

    expect(response.status).toBe(400);
    expect(response.body.errors).toEqual(['issuer.cnpj: CNPJ inválido', 'items.0.ncm: NCM com 8 dígitos']);
  });

  it('recusa pagamento que não fecha com o total', async () => {
    const input = sampleInput();
    input.payments[0].amount = 10;
    const response = await request(build()).post('/nfe').send(input);

    expect(response.status).toBe(422);
    expect(response.body.error).toContain('pagamentos somam 10.00');
  });

  it('devolve a rejeição da SEFAZ para número já usado', async () => {
    const app = build();
    await request(app).post('/nfe').send({ ...sampleInput(), number: 10 });
    const response = await request(app).post('/nfe').send({ ...sampleInput(), number: 10 });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ error: 'nota rejeitada pela SEFAZ', cStat: 539 });
    expect((await request(app).get(`/nfe/${response.body.accessKey}`)).status).toBe(404);
  });

  it('responde 502 quando a SEFAZ fica com o lote e não devolve o resultado', async () => {
    const pending: SefazClient = {
      name: 'assíncrona',
      authorize: async () => ({ authorized: false, statusCode: 103, reason: 'Lote recebido com sucesso' }),
    };
    const response = await request(build(pending)).post('/nfe').send(sampleInput());

    expect(response.status).toBe(502);
    expect(response.body).toMatchObject({ error: 'a SEFAZ recebeu a nota e ainda não respondeu se autorizou', cStat: 103 });
    expect(response.body.accessKey).toMatch(/^\d{44}$/);
  });

  it('recusa a emissão quando a numeração da série acabou', async () => {
    const store = new MemoryStore();
    store.lastNumber = async () => 999_999_999;
    const app = createApp({ store, validator, sefaz: new SimulatedSefaz(validator), certificate });
    const response = await request(app).post('/nfe').send(sampleInput());

    expect(response.status).toBe(422);
    expect(response.body.error).toBe('a numeração da série 1 chegou ao fim');
  });

  it('responde 502 quando a SEFAZ está fora do ar', async () => {
    const offline: SefazClient = {
      name: 'fora do ar',
      authorize: async () => {
        throw new SefazError('tempo esgotado ao falar com a SEFAZ');
      },
    };
    const response = await request(build(offline)).post('/nfe').send(sampleInput());

    expect(response.status).toBe(502);
    expect(response.body.error).toContain('tempo esgotado');
    // sem resposta não se sabe o que aconteceu com a nota; a chave vai junto para conferência
    expect(response.body.accessKey).toMatch(/^\d{44}$/);
  });

  it('recusa corpo que não é JSON', async () => {
    const response = await request(build()).post('/nfe').set('Content-Type', 'application/json').send('{"issuer":');

    expect(response.status).toBe(400);
  });
});

describe('consulta da nota', () => {
  it('GET /nfe/:chave devolve os dados da nota', async () => {
    const app = build();
    const issued = await request(app).post('/nfe').send(sampleInput());
    const response = await request(app).get(`/nfe/${issued.body.accessKey}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual(issued.body);
    expect(response.body.recipient).toEqual({ document: '99999999000191', name: 'Cliente Exemplo Comércio Ltda' });
  });

  it('GET /nfe/:chave/xml devolve o nfeProc com assinatura válida', async () => {
    const app = build();
    const issued = await request(app).post('/nfe').send(sampleInput());
    const response = await request(app).get(`/nfe/${issued.body.accessKey}/xml`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/xml');
    expect(response.text).toContain('<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">');
    expect(response.text).toContain(`<chNFe>${issued.body.accessKey}</chNFe>`);
    expect(response.text).toContain(`<nProt>${issued.body.protocol}</nProt>`);

    const nfe = /<NFe .*<\/NFe>/.exec(response.text)![0];
    expect(verifyNfeSignature(nfe).valid).toBe(true);
    expect((await validator.validate(nfe)).valid).toBe(true);
  });

  it('GET /nfe/:chave/danfe devolve o PDF', async () => {
    const app = build();
    const issued = await request(app).post('/nfe').send(sampleInput());
    const response = await request(app).get(`/nfe/${issued.body.accessKey}/danfe`).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('responde 400 para chave inválida e 404 para nota que não existe', async () => {
    const app = build();

    expect((await request(app).get('/nfe/123')).status).toBe(400);
    expect((await request(app).get('/nfe/35261211222333000181550010000000011123456787/xml')).status).toBe(400);
    expect((await request(app).get('/nfe/35261211222333000181550010000000011123456788')).status).toBe(404);
    expect((await request(app).get('/nfe/35261211222333000181550010000000011123456788/danfe')).status).toBe(404);
  });

  it('GET /health informa o modo de envio', async () => {
    const response = await request(build()).get('/health');

    expect(response.body).toEqual({ status: 'ok', sefaz: 'simulado', environment: 'homologacao' });
  });
});
