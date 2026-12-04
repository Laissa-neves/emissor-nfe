import { buildAccessKey, randomCode } from './access-key';
import { Address, Order, UF_CODES } from './order';
import { group, tag } from './xml';

export const NFE_NAMESPACE = 'http://www.portalfiscal.inf.br/nfe';
export const HOMOLOGATION_RECIPIENT_NAME = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';
const APP_VERSION = 'emissor-nfe 1.0.0';

export class OrderError extends Error {}

export interface NfeItem {
  code: string;
  description: string;
  ncm: string;
  cfop: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  total: number;
  discount: number;
}

// dados já calculados da nota, usados no XML e no DANFE
export interface NfeData {
  accessKey: string;
  series: number;
  number: number;
  issuedAt: string;
  operationNature: string;
  issuer: Order['issuer'];
  recipient: Order['recipient'];
  recipientName: string;
  items: NfeItem[];
  payments: Order['payments'];
  totals: { products: number; discount: number; invoice: number };
  additionalInfo?: string;
}

export interface BuildOptions {
  series: number;
  number: number;
  now?: Date;
  // cNF fixo, para testes
  code?: string;
}

// os valores chegam do schema com no máximo 2 casas, então o arredondamento só tira o erro do ponto flutuante
const cents = (value: number) => Math.round(value * 100);
const MAX_ITEM_TOTAL = 99_999_999_999_999n;

// vProd em centavos, calculado dos mesmos qCom e vUnCom de 4 casas que vão no XML.
// A conta é feita com inteiros e arredonda meio centavo para cima
function itemTotal(quantity: number, unitPrice: number): bigint {
  const product = BigInt(Math.round(quantity * 10_000)) * BigInt(Math.round(unitPrice * 10_000));
  return (product + 500_000n) / 1_000_000n;
}
const money = (valueInCents: number) => (valueInCents / 100).toFixed(2);

// data e hora no horário de Brasília, no formato da NF-e
export function formatDateTime(date: Date): string {
  const local = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

function addressTags(address: Address): string[] {
  return [
    tag('xLgr', address.street),
    tag('nro', address.number),
    tag('xCpl', address.complement),
    tag('xBairro', address.district),
    tag('cMun', address.cityCode),
    tag('xMun', address.city),
    tag('UF', address.state),
    tag('CEP', address.zipCode),
    tag('cPais', '1058'),
    tag('xPais', 'BRASIL'),
    tag('fone', address.phone),
  ];
}

export function buildNfe(order: Order, options: BuildOptions): { xml: string; data: NfeData } {
  const { issuer, recipient } = order;
  const sameState = issuer.address.state === recipient.address.state;
  const issuedAt = formatDateTime(options.now ?? new Date());
  const code = options.code ?? randomCode(options.number);

  const accessKey = buildAccessKey({
    ufCode: UF_CODES[issuer.address.state],
    yearMonth: issuedAt.slice(2, 4) + issuedAt.slice(5, 7),
    cnpj: issuer.cnpj,
    model: '55',
    series: options.series,
    number: options.number,
    emissionType: '1',
    code,
  });

  const items: NfeItem[] = order.items.map((item) => {
    const total = itemTotal(item.quantity, item.unitPrice);
    if (total === 0n) throw new OrderError(`valor do item ${item.code} menor que um centavo`);
    if (total > MAX_ITEM_TOTAL) throw new OrderError(`valor do item ${item.code} acima do limite da NF-e`);
    return {
      code: item.code,
      description: item.description,
      ncm: item.ncm,
      cfop: item.cfop ?? (sameState ? '5102' : '6102'),
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      total: Number(total),
      discount: cents(item.discount ?? 0),
    };
  });

  for (const item of items) {
    if ((item.cfop[0] === '5') !== sameState) {
      throw new OrderError(`CFOP ${item.cfop} não combina com a UF do destinatário`);
    }
    if (item.discount >= item.total) {
      throw new OrderError(`desconto do item ${item.code} maior ou igual ao valor do item`);
    }
  }

  const products = items.reduce((sum, item) => sum + item.total, 0);
  const discount = items.reduce((sum, item) => sum + item.discount, 0);
  const invoice = products - discount;
  const paid = order.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
  const noPayment = order.payments.every((payment) => payment.method === '90');
  if (!noPayment && paid !== invoice) {
    throw new OrderError(`pagamentos somam ${money(paid)} e a nota soma ${money(invoice)}`);
  }

  const ide = group('ide', [
    tag('cUF', accessKey.slice(0, 2)),
    tag('cNF', code),
    tag('natOp', order.operationNature ?? 'VENDA DE MERCADORIA'),
    tag('mod', '55'),
    tag('serie', options.series),
    tag('nNF', options.number),
    tag('dhEmi', issuedAt),
    tag('tpNF', '1'),
    tag('idDest', sameState ? '1' : '2'),
    tag('cMunFG', issuer.address.cityCode),
    tag('tpImp', '1'),
    tag('tpEmis', '1'),
    tag('cDV', accessKey[43]),
    // este projeto só emite em homologação
    tag('tpAmb', '2'),
    tag('finNFe', '1'),
    tag('indFinal', (recipient.finalConsumer ?? !recipient.stateRegistration) ? '1' : '0'),
    tag('indPres', '9'),
    tag('indIntermed', '0'),
    tag('procEmi', '0'),
    tag('verProc', APP_VERSION),
  ]);

  const emit = group('emit', [
    tag('CNPJ', issuer.cnpj),
    tag('xNome', issuer.name),
    tag('xFant', issuer.tradeName),
    group('enderEmit', addressTags(issuer.address)),
    tag('IE', issuer.stateRegistration),
    // 1 = Simples Nacional
    tag('CRT', '1'),
  ]);

  const dest = group('dest', [
    tag('CNPJ', recipient.cnpj),
    tag('CPF', recipient.cpf),
    tag('xNome', HOMOLOGATION_RECIPIENT_NAME),
    group('enderDest', addressTags(recipient.address)),
    tag('indIEDest', recipient.stateRegistration ? '1' : '9'),
    tag('IE', recipient.stateRegistration),
    tag('email', recipient.email),
  ]);

  const det = items.map((item, index) => {
    const source = order.items[index];
    const prod = group('prod', [
      tag('cProd', item.code),
      tag('cEAN', source.gtin ?? 'SEM GTIN'),
      tag('xProd', item.description),
      tag('NCM', item.ncm),
      tag('CFOP', item.cfop),
      tag('uCom', item.unit),
      tag('qCom', item.quantity.toFixed(4)),
      tag('vUnCom', item.unitPrice.toFixed(4)),
      tag('vProd', money(item.total)),
      tag('cEANTrib', source.gtin ?? 'SEM GTIN'),
      tag('uTrib', item.unit),
      tag('qTrib', item.quantity.toFixed(4)),
      tag('vUnTrib', item.unitPrice.toFixed(4)),
      tag('vDesc', item.discount ? money(item.discount) : undefined),
      tag('indTot', '1'),
    ]);

    // Simples Nacional sem crédito de ICMS; PIS e COFINS recolhidos no DAS
    const zeroed = (name: string, rate: string, value: string) =>
      group(name, [tag('CST', '49'), tag('vBC', '0.00'), tag(rate, '0.00'), tag(value, '0.00')]);
    const imposto = group('imposto', [
      group('ICMS', [group('ICMSSN102', [tag('orig', '0'), tag('CSOSN', '102')])]),
      group('PIS', [zeroed('PISOutr', 'pPIS', 'vPIS')]),
      group('COFINS', [zeroed('COFINSOutr', 'pCOFINS', 'vCOFINS')]),
    ]);

    return group('det', [prod, imposto], `nItem="${index + 1}"`);
  });

  const zero = '0.00';
  const total = group('total', [
    group('ICMSTot', [
      tag('vBC', zero),
      tag('vICMS', zero),
      tag('vICMSDeson', zero),
      tag('vFCP', zero),
      tag('vBCST', zero),
      tag('vST', zero),
      tag('vFCPST', zero),
      tag('vFCPSTRet', zero),
      tag('vProd', money(products)),
      tag('vFrete', zero),
      tag('vSeg', zero),
      tag('vDesc', money(discount)),
      tag('vII', zero),
      tag('vIPI', zero),
      tag('vIPIDevol', zero),
      tag('vPIS', zero),
      tag('vCOFINS', zero),
      tag('vOutro', zero),
      tag('vNF', money(invoice)),
    ]),
  ]);

  // 9 = sem frete
  const transp = group('transp', [tag('modFrete', '9')]);

  const pag = group(
    'pag',
    order.payments.map((payment) =>
      group('detPag', [tag('tPag', payment.method), tag('vPag', money(noPayment ? 0 : cents(payment.amount)))]),
    ),
  );

  const infAdic = order.additionalInfo ? group('infAdic', [tag('infCpl', order.additionalInfo)]) : '';

  const infNFe = group(
    'infNFe',
    [ide, emit, dest, ...det, total, transp, pag, infAdic],
    `versao="4.00" Id="NFe${accessKey}"`,
  );
  const xml = group('NFe', [infNFe], `xmlns="${NFE_NAMESPACE}"`);

  return {
    xml,
    data: {
      accessKey,
      series: options.series,
      number: options.number,
      issuedAt,
      operationNature: order.operationNature ?? 'VENDA DE MERCADORIA',
      issuer,
      recipient,
      recipientName: HOMOLOGATION_RECIPIENT_NAME,
      items: items.map((item) => ({ ...item, total: item.total / 100, discount: item.discount / 100 })),
      payments: order.payments,
      totals: { products: products / 100, discount: discount / 100, invoice: invoice / 100 },
      additionalInfo: order.additionalInfo,
    },
  };
}
