import { z } from 'zod';
import { isValidCnpj, isValidCpf } from './documents';

export const UF_CODES: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
  MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29',
  MG: '31', ES: '32', RJ: '33', SP: '35',
  PR: '41', SC: '42', RS: '43',
  MS: '50', MT: '51', GO: '52', DF: '53',
};

const digits = (value: unknown) => (typeof value === 'string' ? value.replace(/\D/g, '') : value);
const text = (max: number) => z.string().trim().min(1).max(max);
// aceita no máximo `places` casas decimais, que é o que cabe no campo do XML
const decimals = (places: number) => (value: number) => {
  const scaled = value * 10 ** places;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
};
const money = z.number().nonnegative().max(999_999_999.99).refine(decimals(2), 'valor com no máximo 2 casas decimais');

const cnpj = z.preprocess(digits, z.string().refine(isValidCnpj, 'CNPJ inválido'));
const cpf = z.preprocess(digits, z.string().refine(isValidCpf, 'CPF inválido'));

const address = z.object({
  street: text(60),
  number: text(60),
  complement: text(60).optional(),
  district: text(60),
  // código do município na tabela do IBGE
  cityCode: z.string().regex(/^\d{7}$/, 'código IBGE do município com 7 dígitos'),
  city: text(60),
  state: z.enum(Object.keys(UF_CODES) as [string, ...string[]]),
  zipCode: z.preprocess(digits, z.string().regex(/^\d{8}$/, 'CEP com 8 dígitos')),
  phone: z.preprocess(digits, z.string().regex(/^\d{6,14}$/)).optional(),
});

const issuer = z.object({
  cnpj,
  name: text(60),
  tradeName: text(60).optional(),
  stateRegistration: z.preprocess(digits, z.string().regex(/^\d{2,14}$/, 'inscrição estadual inválida')),
  address,
});

const recipient = z
  .object({
    cnpj: cnpj.optional(),
    cpf: cpf.optional(),
    name: text(60),
    // sem inscrição estadual, o destinatário é tratado como não contribuinte
    stateRegistration: z.preprocess(digits, z.string().regex(/^\d{2,14}$/)).optional(),
    // sem este campo, quem não tem inscrição estadual é tratado como consumidor final
    finalConsumer: z.boolean().optional(),
    email: z.string().email().max(60).optional(),
    address,
  })
  .refine((r) => Boolean(r.cnpj) !== Boolean(r.cpf), 'informe cnpj ou cpf do destinatário');

const item = z.object({
  code: text(60),
  description: text(120),
  ncm: z.string().regex(/^\d{8}$/, 'NCM com 8 dígitos'),
  // sem CFOP, usa 5102 dentro do estado e 6102 fora
  cfop: z.string().regex(/^[56]\d{3}$/, 'CFOP de saída com 4 dígitos').optional(),
  gtin: z.string().regex(/^(\d{8}|\d{12,14})$/).optional(),
  unit: text(6),
  quantity: z.number().positive().max(99_999_999).refine(decimals(4), 'quantidade com no máximo 4 casas decimais'),
  unitPrice: z.number().positive().max(99_999_999).refine(decimals(4), 'preço unitário com no máximo 4 casas decimais'),
  discount: money.optional(),
});

// formas de pagamento aceitas neste projeto (tPag)
export const PAYMENT_METHODS: Record<string, string> = {
  '01': 'Dinheiro',
  '15': 'Boleto bancário',
  '16': 'Depósito bancário',
  '18': 'Transferência bancária',
  '90': 'Sem pagamento',
};

const payment = z.object({
  method: z.enum(Object.keys(PAYMENT_METHODS) as [string, ...string[]]),
  amount: money,
});

export const orderSchema = z.object({
  // 2 = homologação. Produção (1) é recusada antes de chegar aqui
  environment: z.literal(2).optional(),
  series: z.number().int().min(0).max(889).optional(),
  number: z.number().int().min(1).max(999_999_999).optional(),
  operationNature: text(60).optional(),
  issuer,
  recipient,
  items: z.array(item).min(1).max(990),
  payments: z.array(payment).min(1).max(100),
  additionalInfo: text(2000).optional(),
});

export type Order = z.infer<typeof orderSchema>;
export type Address = z.infer<typeof address>;
