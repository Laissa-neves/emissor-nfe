import { NfeData } from '../nfe/builder';

export interface NfeRecord {
  accessKey: string;
  status: 'autorizada';
  statusCode: number;
  reason: string;
  protocol: string;
  receivedAt: string;
  // nfeProc: nota assinada e protocolo de autorização
  xml: string;
  data: NfeData;
}

export interface NfeStore {
  save(record: NfeRecord): Promise<void>;
  find(accessKey: string): Promise<NfeRecord | undefined>;
  // último número autorizado do emitente na série, ou 0
  lastNumber(cnpj: string, series: number): Promise<number>;
}
