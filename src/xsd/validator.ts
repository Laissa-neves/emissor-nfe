import fs from 'node:fs';
import path from 'node:path';
import { validateXML } from 'xmllint-wasm';

export interface XsdResult {
  valid: boolean;
  errors: string[];
}

export interface XsdValidator {
  validate(xml: string, schema?: string): Promise<XsdResult>;
}

const SCHEMAS_DIR = path.resolve(__dirname, '..', '..', 'schemas');

export const NFE_SCHEMA = 'nfe_v4.00.xsd';

// valida com a libxml2 compilada para WebAssembly, sem binário nativo
export class XmllintValidator implements XsdValidator {
  private readonly files: { fileName: string; contents: string }[];

  constructor(schemasDir = SCHEMAS_DIR) {
    this.files = fs
      .readdirSync(schemasDir)
      .filter((file) => file.endsWith('.xsd'))
      .map((fileName) => ({ fileName, contents: fs.readFileSync(path.join(schemasDir, fileName), 'utf8') }));
  }

  async validate(xml: string, schema = NFE_SCHEMA): Promise<XsdResult> {
    const main = this.files.find((file) => file.fileName === schema);
    if (!main) throw new Error(`schema ${schema} não encontrado`);

    const result = await validateXML({
      xml: { fileName: 'documento.xml', contents: xml },
      schema: main,
      // os outros arquivos entram no sistema de arquivos do xmllint para resolver include e import
      preload: this.files.filter((file) => file !== main),
      initialMemoryPages: 1024,
      maxMemoryPages: 4096,
    });

    return { valid: result.valid, errors: result.errors.map((error) => error.message.trim()) };
  }
}
