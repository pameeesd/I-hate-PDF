import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractPagesWithPdfJs, fallbackDocxToPdf } from './browserFallback';

async function convert(body: string) {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  const docx = zipSync({ 'word/document.xml': strToU8(xml) });
  return extractPagesWithPdfJs(await fallbackDocxToPdf(docx));
}

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const box = `<w:txbxContent><w:p>${run('EnLaCaja')}</w:p></w:txbxContent>`;
const count = (text: string, word: string) => text.split(word).length - 1;
const words = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe('contenido de un DOCX en el PDF', () => {
  it('muestra una sola vez un cuadro de texto y conserva el párrafo que lo rodea', async () => {
    const { fullText } = await convert(
      `<w:p>${run('Antes ')}<w:r><mc:AlternateContent>` +
        `<mc:Choice Requires="wps"><w:drawing>${box}</w:drawing></mc:Choice>` +
        `<mc:Fallback><w:pict>${box}</w:pict></mc:Fallback>` +
        `</mc:AlternateContent></w:r>${run('despues')}</w:p>`
    );

    expect(count(fullText, 'EnLaCaja')).toBe(1);
    expect(fullText).toContain('Antes despues');
  });

  it('usa la versión de respaldo cuando la preferida no trae texto', async () => {
    const { fullText } = await convert(
      '<w:p><w:r><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx/></mc:Choice>' +
        '<mc:Fallback><w:t>Respaldo</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>'
    );

    expect(fullText).toContain('Respaldo');
  });

  it('ajusta las celdas largas en varias líneas sin recortarlas, incluso entre páginas', async () => {
    const long = words('dato', 900);
    const cell = (text: string) => `<w:tc><w:p>${run(text)}</w:p></w:tc>`;
    const { fullText, pageCount } = await convert(
      `<w:tbl><w:tr>${cell(long.join(' '))}${cell('fin')}</w:tr></w:tbl>`
    );

    const found = new Set(fullText.split(/\s+/));
    expect(long.filter((word) => !found.has(word))).toEqual([]);
    expect(pageCount).toBeGreaterThan(1);
  });
});
