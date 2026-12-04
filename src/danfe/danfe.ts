import PDFDocument from 'pdfkit';
import { formatAccessKey } from '../nfe/access-key';
import { Address, PAYMENT_METHODS } from '../nfe/order';
import { formatCnpj, formatCpf } from '../nfe/documents';
import { NfeRecord } from '../store/types';
import { code128Widths } from './barcode';

type Doc = InstanceType<typeof PDFDocument>;

const MARGIN = 20;
const WIDTH = 595.28 - MARGIN * 2;
const PAGE_BOTTOM = 841.89 - MARGIN;
const ROW = 24;

const brl = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const unitPrice = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const quantity = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const dateTime = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}`;
const zipCode = (value: string) => value.replace(/^(\d{5})(\d{3})$/, '$1-$2');
const addressLine = (a: Address) => `${a.street}, ${a.number}${a.complement ? `, ${a.complement}` : ''}`;

// corta o texto que não cabe na largura, com reticências. Vale para a fonte e o tamanho já definidos no documento
export function fitText(doc: Doc, text: string, width: number): string {
  if (doc.widthOfString(text) <= width) return text;
  let cut = text;
  while (cut.length > 0 && doc.widthOfString(`${cut}...`) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}...`;
}

// escreve em uma linha só, dentro da largura. Texto é cortado com reticências; número, alinhado à direita,
// não pode perder dígito, então diminui a fonte até caber
function cell(doc: Doc, text: string, x: number, y: number, width: number, size: number, align: 'left' | 'right' = 'left') {
  doc.fontSize(size);
  if (align === 'right') {
    while (size > 4 && doc.widthOfString(text) > width) doc.fontSize((size -= 0.25));
    doc.text(text, x + width - doc.widthOfString(text), y, { lineBreak: false });
  } else {
    doc.text(fitText(doc, text, width), x, y, { lineBreak: false });
  }
}

// caixa com rótulo pequeno em cima e valor embaixo, como nos campos do DANFE
function field(doc: Doc, x: number, y: number, width: number, label: string, value: string, align: 'left' | 'right' = 'left') {
  doc.lineWidth(0.5).rect(x, y, width, ROW).stroke();
  doc.font('Helvetica').fontSize(5.5).text(label.toUpperCase(), x + 3, y + 3, { width: width - 6, lineBreak: false });
  cell(doc.font('Helvetica'), value, x + 3, y + 12, width - 6, 8.5, align);
}

// uma linha de campos; as larguras são frações da largura útil
function row(doc: Doc, y: number, fields: [label: string, value: string, share: number, align?: 'left' | 'right'][]): number {
  let x = MARGIN;
  for (const [label, value, share, align] of fields) {
    field(doc, x, y, WIDTH * share, label, value, align);
    x += WIDTH * share;
  }
  return y + ROW;
}

function sectionTitle(doc: Doc, y: number, title: string): number {
  doc.font('Helvetica-Bold').fontSize(6.5).text(title.toUpperCase(), MARGIN, y + 5, { lineBreak: false });
  return y + 14;
}

function barcode(doc: Doc, digits: string, x: number, y: number, width: number, height: number) {
  const widths = code128Widths(digits);
  const module = width / widths.reduce((sum, w) => sum + w, 0);
  let position = x;
  widths.forEach((w, i) => {
    if (i % 2 === 0) doc.rect(position, y, w * module, height).fill('black');
    position += w * module;
  });
}

function watermark(doc: Doc) {
  doc.save();
  doc.rotate(-35, { origin: [297.64, 470] });
  doc.font('Helvetica-Bold').fontSize(58).fillColor('#bbbbbb').opacity(0.45);
  doc.text('SEM VALOR FISCAL', 0, 440, { width: 595.28, align: 'center', lineBreak: false });
  doc.restore();
  doc.fillColor('black').opacity(1);
}

function header(doc: Doc, record: NfeRecord, page: number, pages: number): number {
  const { data } = record;
  const { issuer } = data;
  const top = MARGIN;
  const height = 92;
  const issuerWidth = 205;
  const danfeWidth = 95;
  const keyWidth = WIDTH - issuerWidth - danfeWidth;

  doc.lineWidth(0.5).rect(MARGIN, top, issuerWidth, height).stroke();
  doc.font('Helvetica-Bold').fontSize(10).text(issuer.name, MARGIN + 6, top + 12, { width: issuerWidth - 12, height: 26, ellipsis: true, align: 'center' });
  doc.font('Helvetica').fontSize(7.5).text(
    [
      addressLine(issuer.address),
      `${issuer.address.district} - ${issuer.address.city}/${issuer.address.state}`,
      `CEP ${zipCode(issuer.address.zipCode)}${issuer.address.phone ? ` - Fone ${issuer.address.phone}` : ''}`,
    ].join('\n'),
    MARGIN + 6,
    top + 44,
    { width: issuerWidth - 12, height: 44, ellipsis: true, align: 'center' },
  );

  const danfeX = MARGIN + issuerWidth;
  doc.rect(danfeX, top, danfeWidth, height).stroke();
  doc.font('Helvetica-Bold').fontSize(13).text('DANFE', danfeX, top + 6, { width: danfeWidth, align: 'center' });
  doc.font('Helvetica').fontSize(6).text('Documento Auxiliar da\nNota Fiscal Eletrônica', danfeX, top + 22, { width: danfeWidth, align: 'center' });
  doc.fontSize(6.5).text('0 - Entrada\n1 - Saída', danfeX + 10, top + 42);
  doc.rect(danfeX + 62, top + 41, 16, 16).stroke();
  doc.font('Helvetica-Bold').fontSize(10).text('1', danfeX + 62, top + 45, { width: 16, align: 'center' });
  doc.fontSize(8).text(
    `Nº ${String(data.number).padStart(9, '0').replace(/(\d{3})(?=\d)/g, '$1.')}\nSérie ${String(data.series).padStart(3, '0')}\nFolha ${page}/${pages}`,
    danfeX,
    top + 62,
    { width: danfeWidth, align: 'center' },
  );

  const keyX = danfeX + danfeWidth;
  doc.rect(keyX, top, keyWidth, height).stroke();
  barcode(doc, record.accessKey, keyX + 10, top + 6, keyWidth - 20, 34);
  doc.moveTo(keyX, top + 46).lineTo(keyX + keyWidth, top + 46).stroke();
  doc.font('Helvetica').fontSize(5.5).text('CHAVE DE ACESSO', keyX + 3, top + 49);
  doc.font('Helvetica-Bold').fontSize(8).text(formatAccessKey(record.accessKey), keyX, top + 57, { width: keyWidth, align: 'center' });
  doc.moveTo(keyX, top + 69).lineTo(keyX + keyWidth, top + 69).stroke();
  doc.font('Helvetica').fontSize(6.5).text(
    'Consulta de autenticidade no portal nacional da NF-e\nwww.nfe.fazenda.gov.br/portal ou no site da SEFAZ autorizadora',
    keyX,
    top + 73,
    { width: keyWidth, align: 'center' },
  );

  let y = top + height;
  y = row(doc, y, [
    ['Natureza da operação', data.operationNature, 0.55],
    ['Protocolo de autorização de uso', `${record.protocol} - ${dateTime(record.receivedAt)}`, 0.45],
  ]);
  y = row(doc, y, [
    ['Inscrição estadual', issuer.stateRegistration, 0.5],
    ['CNPJ', formatCnpj(issuer.cnpj), 0.5],
  ]);
  return y;
}

const COLUMNS: { title: string; share: number; align?: 'right' }[] = [
  { title: 'Código', share: 0.1 },
  { title: 'Descrição do produto', share: 0.33 },
  { title: 'NCM', share: 0.08 },
  { title: 'CSOSN', share: 0.06 },
  { title: 'CFOP', share: 0.06 },
  { title: 'Un', share: 0.05 },
  { title: 'Qtd', share: 0.08, align: 'right' },
  { title: 'V. unitário', share: 0.08, align: 'right' },
  { title: 'Desconto', share: 0.07, align: 'right' },
  { title: 'V. total', share: 0.09, align: 'right' },
];

function tableRow(doc: Doc, y: number, values: string[], bold = false): number {
  const height = 13;
  let x = MARGIN;
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
  COLUMNS.forEach((column, i) => {
    const width = WIDTH * column.share;
    doc.rect(x, y, width, height).stroke();
    cell(doc, values[i], x + 2, y + 4, width - 4, bold ? 6 : 7, column.align);
    x += width;
  });
  return y + height;
}

export function renderDanfe(record: NfeRecord): Promise<Buffer> {
  const { data } = record;
  const { recipient, totals } = data;
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Title: `DANFE ${record.accessKey}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // a tarja vai primeiro em cada página, para ficar por baixo dos campos
  watermark(doc);
  doc.on('pageAdded', () => watermark(doc));

  // o cabeçalho é desenhado no fim, quando já se sabe o total de páginas
  const headerHeight = 92 + ROW * 2;
  let y = MARGIN + headerHeight;

  y = sectionTitle(doc, y, 'Destinatário / remetente');
  y = row(doc, y, [
    ['Nome / razão social', data.recipientName, 0.6],
    ['CNPJ / CPF', recipient.cnpj ? formatCnpj(recipient.cnpj) : formatCpf(recipient.cpf ?? ''), 0.2],
    ['Data de emissão', dateTime(data.issuedAt).slice(0, 10), 0.2],
  ]);
  y = row(doc, y, [
    ['Endereço', addressLine(recipient.address), 0.5],
    ['Bairro', recipient.address.district, 0.3],
    ['CEP', zipCode(recipient.address.zipCode), 0.2],
  ]);
  y = row(doc, y, [
    ['Município', recipient.address.city, 0.5],
    ['UF', recipient.address.state, 0.1],
    ['Inscrição estadual', recipient.stateRegistration ?? '', 0.2],
    ['Hora de emissão', dateTime(data.issuedAt).slice(11), 0.2],
  ]);

  y = sectionTitle(doc, y, 'Cálculo do imposto');
  y = row(doc, y, [
    ['Base de cálculo do ICMS', brl(0), 0.2, 'right'],
    ['Valor do ICMS', brl(0), 0.2, 'right'],
    ['Base de cálculo do ICMS ST', brl(0), 0.2, 'right'],
    ['Valor do ICMS ST', brl(0), 0.2, 'right'],
    ['Valor total dos produtos', brl(totals.products), 0.2, 'right'],
  ]);
  y = row(doc, y, [
    ['Valor do frete', brl(0), 0.16, 'right'],
    ['Valor do seguro', brl(0), 0.16, 'right'],
    ['Desconto', brl(totals.discount), 0.16, 'right'],
    ['Outras despesas', brl(0), 0.16, 'right'],
    ['Valor do IPI', brl(0), 0.16, 'right'],
    ['Valor total da nota', brl(totals.invoice), 0.2, 'right'],
  ]);

  y = sectionTitle(doc, y, 'Dados dos produtos');
  const titles = COLUMNS.map((column) => column.title.toUpperCase());
  y = tableRow(doc, y, titles, true);
  for (const item of data.items) {
    if (y + 13 > PAGE_BOTTOM) {
      doc.addPage();
      y = sectionTitle(doc, MARGIN + headerHeight, 'Dados dos produtos (continuação)');
      y = tableRow(doc, y, titles, true);
    }
    y = tableRow(doc, y, [
      item.code,
      item.description,
      item.ncm,
      '102',
      item.cfop,
      item.unit,
      quantity(item.quantity),
      unitPrice(item.unitPrice),
      brl(item.discount),
      brl(item.total),
    ]);
  }

  const payments = data.payments.map((payment) => `${PAYMENT_METHODS[payment.method]}: R$ ${brl(payment.amount)}`).join('; ');
  const additional = [data.additionalInfo, `Pagamento: ${payments}`, `Destinatário: ${recipient.name}`].filter(Boolean).join('\n');
  const additionalHeight = 70;
  if (y + 14 + additionalHeight > PAGE_BOTTOM) {
    doc.addPage();
    y = MARGIN + headerHeight;
  }
  y = sectionTitle(doc, y, 'Dados adicionais');
  doc.rect(MARGIN, y, WIDTH, additionalHeight).stroke();
  doc.font('Helvetica').fontSize(5.5).text('INFORMAÇÕES COMPLEMENTARES', MARGIN + 3, y + 3, { lineBreak: false });
  doc.fontSize(7).text(additional, MARGIN + 3, y + 12, { width: WIDTH - 6, height: additionalHeight - 14, ellipsis: true });

  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page++) {
    doc.switchToPage(page);
    header(doc, record, page + 1, count);
  }

  doc.end();
  return done;
}
