import { NfeRecord, NfeStore } from './types';

export class MemoryStore implements NfeStore {
  private readonly records = new Map<string, NfeRecord>();
  private readonly numbers = new Map<string, number>();

  async save(record: NfeRecord): Promise<void> {
    this.records.set(record.accessKey, record);
    const key = `${record.data.issuer.cnpj}/${record.data.series}`;
    this.numbers.set(key, Math.max(this.numbers.get(key) ?? 0, record.data.number));
  }

  async find(accessKey: string): Promise<NfeRecord | undefined> {
    return this.records.get(accessKey);
  }

  async lastNumber(cnpj: string, series: number): Promise<number> {
    return this.numbers.get(`${cnpj}/${series}`) ?? 0;
  }
}
