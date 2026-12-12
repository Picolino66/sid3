/** Montagem mínima de XML para as respostas do S3. */

export const S3_XMLNS = 'http://s3.amazonaws.com/doc/2006-03-01/';

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export type XmlNode = string | number | boolean | null | undefined | XmlNode[] | { [tag: string]: XmlNode };

function render(node: XmlNode): string {
  if (node === null || node === undefined) {
    return '';
  }
  if (Array.isArray(node)) {
    return node.map(render).join('');
  }
  if (typeof node === 'object') {
    return Object.entries(node)
      .map(([tag, value]) => {
        if (value === undefined) {
          return '';
        }
        if (Array.isArray(value)) {
          return value.map((item) => `<${tag}>${render(item)}</${tag}>`).join('');
        }
        return `<${tag}>${render(value)}</${tag}>`;
      })
      .join('');
  }
  return escapeXml(String(node));
}

export function xmlDocument(rootTag: string, body: XmlNode, withNamespace = true): string {
  const attributes = withNamespace ? ` xmlns="${S3_XMLNS}"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${rootTag}${attributes}>${render(body)}</${rootTag}>`;
}

/** Extrai o texto de todas as ocorrências de <tag>…</tag> (XML simples enviado por clientes S3). */
export function xmlValues(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g');
  return [...xml.matchAll(pattern)].map((match) => unescapeXml(match[1] ?? ''));
}

export function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}
