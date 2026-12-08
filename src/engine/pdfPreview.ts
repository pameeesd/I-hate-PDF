import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfJs } from './pdfjsLoader';

const MAX_SCALE = 1.5;
const MAX_PIXEL_RATIO = 2;

export async function openPdfForPreview(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    // pdf.js transfiere el búfer a su worker; se le entrega una copia para poder guardar el original.
    data: bytes.slice(),
    standardFontDataUrl: '/standard_fonts/',
    useSystemFonts: false,
    isEvalSupported: false,
  });
  try {
    return await task.promise;
  } catch (err) {
    // Si no se pudo abrir, se libera el worker y la memoria antes de informar del fallo.
    await task.destroy().catch(() => {});
    throw err;
  }
}

export function pageRenderSize(
  pageWidth: number,
  pageHeight: number,
  availableWidth: number,
  devicePixelRatio: number
): { scale: number; cssWidth: number; cssHeight: number; pixelRatio: number } {
  const scale = Math.min(availableWidth / pageWidth, MAX_SCALE);
  return {
    scale,
    cssWidth: pageWidth * scale,
    cssHeight: pageHeight * scale,
    pixelRatio: Math.min(devicePixelRatio, MAX_PIXEL_RATIO),
  };
}
