import { describe, expect, it } from 'vitest';
import { code128Widths, encodeCode128C } from '../src/danfe/barcode';
import { renderDanfe } from '../src/danfe/danfe';
import { buildNfe } from '../src/nfe/builder';
import { Order } from '../src/nfe/order';
import { NfeRecord } from '../src/store/types';
import { FIXED_DATE, sampleOrder } from './helpers';

function record(order: Order): NfeRecord {
  const { data } = buildNfe(order, { series: 1, number: 1, now: FIXED_DATE });
  return {
    accessKey: data.accessKey,
    status: 'autorizada',
    statusCode: 100,
    reason: 'Autorizado o uso da NF-e',
    protocol: '135260000000001',
    receivedAt: data.issuedAt,
    xml: '',
    data,
  };
}

const pageCount = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;

describe('código de barras da chave', () => {
  it('codifica os dígitos em pares, com início, verificador e parada', () => {
    // 105 + 12*1 + 34*2 = 185, e 185 % 103 = 82
    expect(encodeCode128C('1234')).toEqual([105, 12, 34, 82, 106]);
  });

  it('gera 277 módulos para a chave de 44 dígitos', () => {
    const widths = code128Widths('35261211222333000181550010000000011123456788');

    // início, 22 pares e verificador com 11 módulos cada, mais a parada com 13
    expect(widths.reduce((sum, width) => sum + width, 0)).toBe(24 * 11 + 13);
    expect(widths.slice(0, 6)).toEqual([2, 1, 1, 2, 3, 2]);
    expect(widths.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
  });

  it('recusa quantidade ímpar de dígitos', () => {
    expect(() => code128Widths('123')).toThrow();
  });
});

describe('DANFE', () => {
  it('gera um PDF de uma página', async () => {
    const pdf = await renderDanfe(record(sampleOrder()));

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString()).toContain('%%EOF');
    expect(pageCount(pdf)).toBe(1);
    expect(pdf.length).toBeGreaterThan(2000);
  });

  it('quebra em mais páginas quando os itens não cabem', async () => {
    const order = sampleOrder((input) => {
      input.items = Array.from({ length: 90 }, (_, i) => ({
        code: `P-${i + 1}`,
        description: `Produto de teste ${i + 1}`,
        ncm: '39269090',
        unit: 'UN',
        quantity: 1,
        unitPrice: 10,
      }));
      input.payments = [{ method: '01', amount: 900 }];
    });

    expect(pageCount(await renderDanfe(record(order)))).toBe(3);
  });
});
