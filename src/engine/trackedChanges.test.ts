import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractPagesWithPdfJs, fallbackDocxToPdf } from './browserFallback';

function docxWithBody(body: string): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  return zipSync({ 'word/document.xml': strToU8(xml) });
}

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const deleted = (text: string) =>
  `<w:del w:id="1" w:author="a"><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;

describe('DOCX con control de cambios', () => {
  it('no incluye en el PDF el texto borrado ni el origen de un texto movido', async () => {
    const docx = docxWithBody(
      `<w:p>${run('Visible ')}${deleted('BORRADO ')}${run('final')}</w:p>` +
        `<w:p><w:moveFrom w:id="2" w:author="a">${run('ORIGEN')}</w:moveFrom></w:p>` +
        `<w:p><w:moveTo w:id="3" w:author="a">${run('Destino')}</w:moveTo></w:p>` +
        `<w:tbl><w:tr><w:tc><w:p>${run('Celda')}${deleted('OCULTO')}</w:p></w:tc></w:tr></w:tbl>` +
        // Marca de párrafo borrado (elemento vacío): no debe eliminar el texto que le sigue.
        `<w:p><w:pPr><w:rPr><w:del w:id="4" w:author="a"/></w:rPr></w:pPr>${run('Conservado')}</w:p>` +
        `<w:p><w:del w:id="5" w:author="a"><w:r><w:br w:type="page"/></w:r></w:del>${run('Cierre')}</w:p>`
    );

    const { pageCount, fullText } = await extractPagesWithPdfJs(await fallbackDocxToPdf(docx));

    for (const kept of ['Visible', 'final', 'Destino', 'Celda', 'Conservado', 'Cierre']) {
      expect(fullText).toContain(kept);
    }
    for (const gone of ['BORRADO', 'ORIGEN', 'OCULTO']) {
      expect(fullText).not.toContain(gone);
    }
    expect(pageCount).toBe(1);
  });
});
