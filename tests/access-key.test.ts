import { describe, expect, it } from 'vitest';
import { buildAccessKey, checkDigit, isAllowedCode, isValidAccessKey, randomCode } from '../src/nfe/access-key';
import { isValidCnpj, isValidCpf } from '../src/nfe/documents';

const parts = {
  ufCode: '35',
  yearMonth: '2612',
  cnpj: '11222333000181',
  model: '55',
  series: 1,
  number: 1,
  emissionType: '1',
  code: '12345678',
};

describe('chave de acesso', () => {
  it('monta os 44 dígitos na ordem do manual', () => {
    const key = buildAccessKey(parts);

    expect(key).toBe('35261211222333000181550010000000011123456788');
    expect(key).toHaveLength(44);
  });

  it('calcula o dígito verificador pelo módulo 11', () => {
    expect(checkDigit('3526121122233300018155001000000001112345678')).toBe(8);
  });

  it('usa dígito 0 quando o resto da divisão é 0 ou 1', () => {
    expect(checkDigit('3526121122233300018155001000000001100000005')).toBe(0);
    expect(checkDigit('3526121122233300018155001000000001100000014')).toBe(0);
  });

  it('recusa chave com dígito errado ou tamanho errado', () => {
    expect(isValidAccessKey('35261211222333000181550010000000011123456788')).toBe(true);
    expect(isValidAccessKey('35261211222333000181550010000000011123456787')).toBe(false);
    expect(isValidAccessKey('3526121122233300018155001000000001112345678')).toBe(false);
    expect(() => checkDigit('123')).toThrow();
  });

  it('gera o código numérico com 8 dígitos e diferente do número da nota', () => {
    for (let i = 0; i < 50; i++) {
      const code = randomCode(7);
      expect(code).toMatch(/^\d{8}$/);
      expect(Number(code)).not.toBe(7);
    }
  });

  it('recusa código igual ao número da nota, repetido ou em sequência', () => {
    expect(isAllowedCode('48271935', 42)).toBe(true);
    expect(isAllowedCode('00000042', 42)).toBe(false);
    expect(isAllowedCode('00000000', 42)).toBe(false);
    expect(isAllowedCode('77777777', 42)).toBe(false);
    expect(isAllowedCode('12345678', 42)).toBe(false);
    expect(isAllowedCode('01234567', 42)).toBe(false);
    expect(isAllowedCode('90123456', 42)).toBe(false);
    expect(isAllowedCode('1234', 42)).toBe(false);
  });
});

describe('CNPJ e CPF', () => {
  it('confere os dígitos verificadores', () => {
    expect(isValidCnpj('11222333000181')).toBe(true);
    expect(isValidCnpj('11222333000182')).toBe(false);
    expect(isValidCnpj('00000000000000')).toBe(false);
    expect(isValidCpf('12345678909')).toBe(true);
    expect(isValidCpf('12345678900')).toBe(false);
  });
});
