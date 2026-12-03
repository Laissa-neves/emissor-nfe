import { beforeAll, describe, expect, it } from 'vitest';
import { buildNfe } from '../src/nfe/builder';
import { XmllintValidator } from '../src/xsd/validator';
import { FIXED_DATE, sampleOrder, signedSample, testCertificate } from './helpers';

const validator = new XmllintValidator();
let signed: string;

beforeAll(() => {
  signed = signedSample(testCertificate());
});

describe('validação contra o XSD da NF-e 4.00', () => {
  it('aceita a nota gerada e assinada', async () => {
    expect(await validator.validate(signed)).toEqual({ valid: true, errors: [] });
  });

  it('aceita destinatário pessoa física e de outro estado', async () => {
    const order = sampleOrder((input) => {
      delete input.recipient.cnpj;
      input.recipient.cpf = '123.456.789-09';
      input.recipient.address.state = 'MG';
      input.recipient.address.cityCode = '3106200';
    });

    expect((await validator.validate(signedSample(testCertificate(), 2, order))).valid).toBe(true);
  });

  it('recusa nota sem assinatura', async () => {
    const { xml } = buildNfe(sampleOrder(), { series: 1, number: 1, now: FIXED_DATE });
    const result = await validator.validate(xml);

    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Signature');
  });

  it('aponta o campo com formato errado', async () => {
    const result = await validator.validate(signed.replace('<NCM>39269090</NCM>', '<NCM>ABC</NCM>'));

    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('NCM');
  });

  it('recusa campo obrigatório ausente e campo desconhecido', async () => {
    const missing = await validator.validate(signed.replace(/<natOp>[^<]*<\/natOp>/, ''));
    const unknown = await validator.validate(signed.replace('<ide>', '<ide><campoInventado>1</campoInventado>'));

    expect(missing.valid).toBe(false);
    expect(unknown.valid).toBe(false);
  });

  it('recusa XML malformado', async () => {
    expect((await validator.validate('<NFe><infNFe>')).valid).toBe(false);
  });
});
