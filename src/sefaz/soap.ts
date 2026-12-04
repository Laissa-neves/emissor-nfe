import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { NFE_NAMESPACE } from '../nfe/builder';
import { AuthorizationResult, SefazError } from './types';

export const AUTHORIZATION_WSDL = 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4';
export const AUTHORIZATION_ACTION = `${AUTHORIZATION_WSDL}/nfeAutorizacaoLote`;

// lote com uma nota e resposta síncrona (indSinc=1)
export function buildBatch(signedXml: string, batchId: string): string {
  const nfe = signedXml.replace(/^<\?xml[^>]*\?>\s*/, '');
  return `<enviNFe xmlns="${NFE_NAMESPACE}" versao="4.00"><idLote>${batchId}</idLote><indSinc>1</indSinc>${nfe}</enviNFe>`;
}

// envelope SOAP 1.2 do NFeAutorizacao4. O XML da nota entra como está, para não invalidar a assinatura
export function buildAuthorizationEnvelope(signedXml: string, batchId: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">' +
    '<soap12:Body>' +
    `<nfeDadosMsg xmlns="${AUTHORIZATION_WSDL}">${buildBatch(signedXml, batchId)}</nfeDadosMsg>` +
    '</soap12:Body>' +
    '</soap12:Envelope>'
  );
}

// lê o retEnviNFe de dentro do envelope de resposta
export function parseAuthorizationResponse(soapXml: string): AuthorizationResult {
  const document = new DOMParser({ onError: () => undefined }).parseFromString(soapXml, 'text/xml');
  const ret = document.getElementsByTagNameNS(NFE_NAMESPACE, 'retEnviNFe')[0];
  if (!ret) throw new SefazError('resposta da SEFAZ sem retEnviNFe');

  const text = (parent: { getElementsByTagNameNS(ns: string, name: string): ArrayLike<{ textContent: string | null }> }, name: string) =>
    parent.getElementsByTagNameNS(NFE_NAMESPACE, name)[0]?.textContent ?? '';

  const prot = ret.getElementsByTagNameNS(NFE_NAMESPACE, 'protNFe')[0];
  // sem protNFe, o lote não foi processado: o motivo está no próprio retEnviNFe
  if (!prot) {
    return { authorized: false, statusCode: Number(text(ret, 'cStat')), reason: text(ret, 'xMotivo') };
  }

  const statusCode = Number(text(prot, 'cStat'));
  // 100 = autorizado; 150 = autorizado fora do prazo
  const authorized = statusCode === 100 || statusCode === 150;
  return {
    authorized,
    statusCode,
    reason: text(prot, 'xMotivo'),
    protocol: text(prot, 'nProt') || undefined,
    receivedAt: text(prot, 'dhRecbto') || undefined,
    protocolXml: authorized ? new XMLSerializer().serializeToString(prot) : undefined,
  };
}

// nota e protocolo juntos: é o XML com validade jurídica, entregue ao destinatário
export function buildNfeProc(signedXml: string, protocolXml: string): string {
  const nfe = signedXml.replace(/^<\?xml[^>]*\?>\s*/, '');
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NFE_NAMESPACE}" versao="4.00">${nfe}${protocolXml}</nfeProc>`;
}
