import { X509Certificate } from 'node:crypto';
import { NFE_NAMESPACE, formatDateTime } from '../nfe/builder';
import { digestValue, verifyNfeSignature } from '../signature/signer';
import { XsdValidator } from '../xsd/validator';
import { AuthorizationResult, SefazClient } from './types';

const field = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '';

// faz o papel da SEFAZ: confere schema, assinatura e duplicidade, e devolve um protocolo fictício
export class SimulatedSefaz implements SefazClient {
  readonly name = 'simulado';
  // chave de acesso por emitente, série e número
  private readonly authorized = new Map<string, string>();
  private sequence = 0;

  constructor(
    private readonly validator: XsdValidator,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async authorize(signedXml: string): Promise<AuthorizationResult> {
    const schema = await this.validator.validate(signedXml);
    if (!schema.valid) return reject(225, 'Rejeição: Falha no Schema XML do lote de NFe');

    if (field(signedXml, 'tpAmb') !== '2') {
      return reject(252, 'Rejeição: Ambiente informado diverge do Ambiente de recebimento');
    }
    if (!verifyNfeSignature(signedXml).valid) return reject(297, 'Rejeição: Assinatura difere do calculado');

    const accessKey = /Id="NFe(\d{44})"/.exec(signedXml)?.[1] ?? '';
    const emit = /<emit>.*?<\/emit>/s.exec(signedXml)?.[0] ?? '';
    if (certificateCnpj(signedXml).slice(0, 8) !== field(emit, 'CNPJ').slice(0, 8)) {
      return reject(213, 'Rejeição: CNPJ-Base do Emitente difere do CNPJ-Base do Certificado Digital');
    }
    const number = `${field(emit, 'CNPJ')}/${field(signedXml, 'serie')}/${field(signedXml, 'nNF')}`;
    const previous = this.authorized.get(number);
    if (previous === accessKey) return reject(204, 'Rejeição: Duplicidade de NF-e');
    if (previous) return reject(539, `Rejeição: Duplicidade de NF-e, com diferença na Chave de Acesso [chNFe: ${previous}]`);

    this.authorized.set(number, accessKey);
    this.sequence += 1;
    const receivedAt = formatDateTime(this.now());
    // 1 (SEFAZ), UF, ano e sequência: mesmo formato do número de protocolo real
    const protocol = `1${accessKey.slice(0, 2)}${receivedAt.slice(2, 4)}${String(this.sequence).padStart(10, '0')}`;
    const reason = 'Autorizado o uso da NF-e';

    const protocolXml =
      `<protNFe xmlns="${NFE_NAMESPACE}" versao="4.00"><infProt>` +
      '<tpAmb>2</tpAmb><verAplic>SIMULADO_1.0</verAplic>' +
      `<chNFe>${accessKey}</chNFe><dhRecbto>${receivedAt}</dhRecbto><nProt>${protocol}</nProt>` +
      `<digVal>${digestValue(signedXml)}</digVal><cStat>100</cStat><xMotivo>${reason}</xMotivo>` +
      '</infProt></protNFe>';

    return { authorized: true, statusCode: 100, reason, protocol, receivedAt, protocolXml };
  }
}

// nos certificados e-CNPJ, o nome do titular termina com dois-pontos e o CNPJ
function certificateCnpj(signedXml: string): string {
  const base64 = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(signedXml)?.[1] ?? '';
  const { subject } = new X509Certificate(Buffer.from(base64, 'base64'));
  return /CN=.*:(\d{14})/.exec(subject)?.[1] ?? '';
}

function reject(statusCode: number, reason: string): AuthorizationResult {
  return { authorized: false, statusCode, reason };
}
