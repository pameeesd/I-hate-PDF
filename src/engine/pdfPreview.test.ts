import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { openPdfForPreview, pageRenderSize } from './pdfPreview';
import { loadPdfJs } from './pdfjsLoader';

// Se usa el pdf.js real salvo en la prueba que necesita simular una apertura fallida.
vi.mock('./pdfjsLoader', async (importOriginal) => {
  const real = await importOriginal<typeof import('./pdfjsLoader')>();
  return { loadPdfJs: vi.fn(real.loadPdfJs) };
});

async function pdfWithPages(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage();
  return doc.save();
}

describe('vista previa de un PDF', () => {
  it('abre el PDF sin inutilizar los bytes que luego se guardan', async () => {
    const bytes = await pdfWithPages(3);
    const length = bytes.byteLength;
    const doc = await openPdfForPreview(bytes);
    try {
      expect(doc.numPages).toBe(3);
      expect(bytes.byteLength).toBe(length);
    } finally {
      await doc.destroy();
    }
  });

  it('rechaza un archivo que no es un PDF válido', async () => {
    await expect(openPdfForPreview(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it('libera la carga de pdf.js si no se puede abrir', async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const failure = new Error('PDF dañado');
    vi.mocked(loadPdfJs).mockResolvedValueOnce({
      getDocument: () => ({ promise: Promise.reject(failure), destroy }),
    } as unknown as Awaited<ReturnType<typeof loadPdfJs>>);

    await expect(openPdfForPreview(new Uint8Array([1]))).rejects.toBe(failure);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('ajusta una página apaisada al ancho disponible', () => {
    const size = pageRenderSize(842, 595, 421, 1);
    expect(size.cssWidth).toBe(421);
    expect(size.cssHeight).toBeCloseTo(297.5);
  });

  it('limita la ampliación y la densidad de píxeles', () => {
    const size = pageRenderSize(200, 200, 1000, 3);
    expect(size.scale).toBe(1.5);
    expect(size.pixelRatio).toBe(2);
  });
});
