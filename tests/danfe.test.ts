import { describe, expect, it } from 'vitest';
import { code128Widths, encodeCode128C } from '../src/danfe/barcode';
import PDFDocument from 'pdfkit';
import { fitText, renderDanfe } from '../src/danfe/danfe';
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

describe('texto que não cabe no campo', () => {
  const doc = new PDFDocument();
  doc.font('Helvetica').fontSize(7);

  it('mantém o texto que cabe', () => {
    expect(fitText(doc, 'Cabo USB-C 1 metro', 180)).toBe('Cabo USB-C 1 metro');
  });

  it('corta com reticências na largura da coluna', () => {
    const long = 'Suporte articulado de alumínio para monitor de até 32 polegadas com braço a gás e passagem de cabos '.repeat(2).trim();
    const fitted = fitText(doc, long, 180);

    expect(fitted.endsWith('...')).toBe(true);
    expect(long.startsWith(fitted.slice(0, -3))).toBe(true);
    expect(doc.widthOfString(fitted)).toBeLessThanOrEqual(180);
    expect(doc.widthOfString(fitted)).toBeGreaterThan(150);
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

  it('continua com uma página quando os textos são longos', async () => {
    const order = sampleOrder((input) => {
      input.items[0].description = 'Suporte articulado de alumínio para monitor de até 32 polegadas com braço a gás, passagem de cabos e base'.padEnd(120, ' X');
      input.items[0].code = 'C'.repeat(60);
      input.issuer.name = 'Empresa Exemplo de Comércio e Distribuição de Acessórios Ltda'.padEnd(60, 'x').slice(0, 60);
      input.recipient.address.street = 'Avenida dos Testes de Nome Muito Comprido Para Caber no Campo'.padEnd(60, 'x').slice(0, 60);
      input.recipient.address.district = 'Jardim Modelo das Amostras e dos Exemplos de Bairro Comprido'.padEnd(60, 'x').slice(0, 60);
    });

    expect(pageCount(await renderDanfe(record(order)))).toBe(1);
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
