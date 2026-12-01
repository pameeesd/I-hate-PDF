import { describe, expect, it } from 'vitest';
import {
  fallbackBuildDocxFromPages,
  fallbackDocxToPdf,
  fallbackInspectPdf,
  fallbackMergePdfs,
  fallbackSplitPdf,
  parsePageSpecification,
} from './browserFallback';

describe('Local-first browser fallback engine', () => {
  it('builds a DOCX, converts it to PDF, inspects pages, merges and splits cleanly', async () => {
    const docx1 = fallbackBuildDocxFromPages(
      [
        {
          pageNumber: 1,
          paragraphs: [
            'Documento de Prueba I Hate PDF',
            'Procesamiento 100% local con acentos: áéíóúñ ¿listo?',
          ],
        },
      ],
      'Prueba 1'
    );
    expect(docx1[0]).toBe(0x50); // 'P' from PK zip header
    expect(docx1[1]).toBe(0x4b);

    const pdf1 = await fallbackDocxToPdf(docx1);
    const header = new TextDecoder().decode(pdf1.slice(0, 5));
    expect(header).toBe('%PDF-');

    const meta1 = await fallbackInspectPdf(pdf1);
    expect(meta1.pageCount).toBe(1);
    expect(meta1.isEncrypted).toBe(false);

    const docx2 = fallbackBuildDocxFromPages(
      [
        { pageNumber: 1, paragraphs: ['Segundo documento - p1'] },
        { pageNumber: 2, paragraphs: ['Segundo documento - p2'] },
      ],
      'Prueba 2'
    );
    const pdf2 = await fallbackDocxToPdf(docx2);

    const merged = await fallbackMergePdfs([pdf1, pdf2]);
    const mergedMeta = await fallbackInspectPdf(merged);
    expect(mergedMeta.pageCount).toBe(3);

    const split = await fallbackSplitPdf(merged, '2-3');
    const splitMeta = await fallbackInspectPdf(split);
    expect(splitMeta.pageCount).toBe(2);
  });

  it('validates page specifications strictly', () => {
    expect(parsePageSpecification('1, 3-4', 5)).toEqual([1, 3, 4]);
    expect(() => parsePageSpecification('0', 5)).toThrow();
    expect(() => parsePageSpecification('4-2', 5)).toThrow();
    expect(() => parsePageSpecification('6', 5)).toThrow();
  });
});
