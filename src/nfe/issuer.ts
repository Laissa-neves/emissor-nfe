import { SefazClient, SefazError } from '../sefaz/types';
import { buildNfeProc } from '../sefaz/soap';
import { Certificate } from '../signature/certificate';
import { signNfe } from '../signature/signer';
import { NfeRecord, NfeStore } from '../store/types';
import { XsdValidator } from '../xsd/validator';
import { buildNfe, OrderError } from './builder';
import { orderSchema } from './order';

const MAX_NUMBER = 999_999_999;
const PENDING_STATUS = [103, 105];

export class IssueError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface IssuerOptions {
  store: NfeStore;
  validator: XsdValidator;
  sefaz: SefazClient;
  certificate: Certificate;
  now?: () => Date;
}

export class NfeIssuer {
  // uma emissão por vez, para duas notas não pegarem o mesmo número
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: IssuerOptions) {}

  issue(input: unknown): Promise<NfeRecord> {
    const result = this.queue.then(() => this.run(input));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async run(input: unknown): Promise<NfeRecord> {
    const { store, validator, sefaz, certificate } = this.options;

    const environment = (input as { environment?: unknown } | null)?.environment;
    if (environment !== undefined && environment !== 2) {
      throw new IssueError('este serviço só emite em homologação (environment=2, tpAmb=2)', 422);
    }

    const parsed = orderSchema.safeParse(input);
    if (!parsed.success) {
      const errors = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
      throw new IssueError('pedido inválido', 400, { errors });
    }
    const order = parsed.data;

    const series = order.series ?? 1;
    const number = order.number ?? (await store.lastNumber(order.issuer.cnpj, series)) + 1;
    if (number > MAX_NUMBER) throw new IssueError(`a numeração da série ${series} chegou ao fim`, 422);

    let built: ReturnType<typeof buildNfe>;
    try {
      built = buildNfe(order, { series, number, now: this.options.now?.() });
    } catch (error) {
      if (error instanceof OrderError) throw new IssueError(error.message, 422);
      throw error;
    }

    // o schema exige a assinatura dentro de NFe, por isso a validação vem depois de assinar
    const signedXml = signNfe(built.xml, certificate);
    const schema = await validator.validate(signedXml);
    if (!schema.valid) {
      throw new IssueError('o XML gerado não passou no schema da NF-e', 422, { errors: schema.errors });
    }

    let result;
    try {
      result = await sefaz.authorize(signedXml);
    } catch (error) {
      // sem resposta, não dá para saber se a nota foi autorizada: a chave vai junto para quem chamou conferir
      if (error instanceof SefazError) {
        throw new IssueError(`falha ao enviar à SEFAZ: ${error.message}`, 502, { accessKey: built.data.accessKey });
      }
      throw error;
    }

    // 103 e 105: a SEFAZ ficou com o lote e a resposta só sai na consulta do recibo, que este projeto não faz
    if (PENDING_STATUS.includes(result.statusCode)) {
      throw new IssueError('a SEFAZ recebeu a nota e ainda não respondeu se autorizou', 502, {
        accessKey: built.data.accessKey,
        cStat: result.statusCode,
        xMotivo: result.reason,
      });
    }

    if (!result.authorized || !result.protocol || !result.protocolXml) {
      throw new IssueError('nota rejeitada pela SEFAZ', 422, {
        accessKey: built.data.accessKey,
        cStat: result.statusCode,
        xMotivo: result.reason,
      });
    }

    const record: NfeRecord = {
      accessKey: built.data.accessKey,
      status: 'autorizada',
      statusCode: result.statusCode,
      reason: result.reason,
      protocol: result.protocol,
      receivedAt: result.receivedAt ?? built.data.issuedAt,
      xml: buildNfeProc(signedXml, result.protocolXml),
      data: built.data,
    };
    await store.save(record);
    return record;
  }
}
