export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// a NF-e não aceita quebra de linha nem espaços repetidos ou nas pontas
export function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

// campos sem valor ficam fora do XML
export function tag(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return '';
  return `<${name}>${escapeXml(clean(String(value)))}</${name}>`;
}

export function group(name: string, children: string[], attributes = ''): string {
  return `<${name}${attributes ? ` ${attributes}` : ''}>${children.join('')}</${name}>`;
}
