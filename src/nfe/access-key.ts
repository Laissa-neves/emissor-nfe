import { randomInt } from 'node:crypto';

export interface AccessKeyParts {
  ufCode: string;
  // ano e mês da emissão, AAMM
  yearMonth: string;
  cnpj: string;
  model: string;
  series: number;
  number: number;
  emissionType: string;
  // código numérico aleatório de 8 dígitos (cNF)
  code: string;
}

// módulo 11 com pesos de 2 a 9, da direita para a esquerda
export function checkDigit(key43: string): number {
  if (!/^\d{43}$/.test(key43)) throw new Error('a chave sem o dígito verificador precisa ter 43 dígitos');

  let weight = 2;
  let sum = 0;
  for (let i = key43.length - 1; i >= 0; i--) {
    sum += Number(key43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function buildAccessKey(parts: AccessKeyParts): string {
  const key43 =
    parts.ufCode +
    parts.yearMonth +
    parts.cnpj +
    parts.model +
    String(parts.series).padStart(3, '0') +
    String(parts.number).padStart(9, '0') +
    parts.emissionType +
    parts.code;
  return key43 + checkDigit(key43);
}

export function isValidAccessKey(key: string): boolean {
  return /^\d{44}$/.test(key) && checkDigit(key.slice(0, 43)) === Number(key[43]);
}

// a NT 2019.001 proíbe cNF igual ao número da nota, com oito dígitos repetidos ou em sequência
export function isAllowedCode(code: string, number: number): boolean {
  if (!/^\d{8}$/.test(code) || Number(code) === number) return false;
  if (/^(\d)\1{7}$/.test(code)) return false;
  return !'01234567890123456'.includes(code);
}

export function randomCode(number: number): string {
  let code: string;
  do {
    code = String(randomInt(0, 100_000_000)).padStart(8, '0');
  } while (!isAllowedCode(code, number));
  return code;
}

export function formatAccessKey(key: string): string {
  return key.replace(/(\d{4})(?=\d)/g, '$1 ');
}
