import fs from 'node:fs';
import path from 'node:path';
import { buildNfe } from '../src/nfe/builder';
import { z } from 'zod';
import { Order, orderSchema } from '../src/nfe/order';
import { Certificate, loadPfx } from '../src/signature/certificate';
import { createTestCertificate } from '../src/signature/test-certificate';
import { signNfe } from '../src/signature/signer';

export const FIXED_DATE = new Date('2026-12-01T15:30:00Z');

// pedido de exemplo do repositório, com dados fictícios
export type OrderInput = z.input<typeof orderSchema>;

export function sampleInput(): OrderInput {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'exemplos', 'pedido.json'), 'utf8'));
}

export function sampleOrder(change: (input: OrderInput) => void = () => undefined): Order {
  const input = sampleInput();
  change(input);
  return orderSchema.parse(input);
}

// certificado autoassinado, gerado em memória a cada execução dos testes
export function testCertificate(): Certificate {
  return loadPfx(createTestCertificate('senha-de-teste'), 'senha-de-teste');
}

export function signedSample(certificate: Certificate, number = 1, order = sampleOrder()): string {
  const { xml } = buildNfe(order, { series: 1, number, now: FIXED_DATE });
  return signNfe(xml, certificate);
}
