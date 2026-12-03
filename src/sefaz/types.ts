export interface AuthorizationResult {
  authorized: boolean;
  // cStat e xMotivo devolvidos pela SEFAZ
  statusCode: number;
  reason: string;
  protocol?: string;
  receivedAt?: string;
  // elemento protNFe, que vai junto da nota no nfeProc
  protocolXml?: string;
}

export interface SefazClient {
  readonly name: string;
  authorize(signedXml: string): Promise<AuthorizationResult>;
}

export class SefazError extends Error {}
