import type { RuntimeKind } from '../types/document';
import { formatBytes, stripExtension } from '../utils/format';
import {
  mergePdfDocuments,
  SAVE_CANCELLED_MESSAGE,
  saveBytesAsFile,
  splitPdfDocument,
} from './documentEngine';

/** Resultado ya generado, pendiente de que el usuario decida guardarlo. */
export interface PreviewDocument {
  fileName: string;
  bytes: Uint8Array;
  savedMessage: string;
}

export interface BuiltPreview {
  preview: PreviewDocument;
  runtime: RuntimeKind;
}

export type SaveOutcome = { saved: true; message: string } | { saved: false; message: string };

/** Nombre del PDF unido; también lo usa el registro de actividad cuando unir falla. */
export function mergedFileName(fileCount: number): string {
  return `${fileCount}_documentos_unidos.pdf`;
}

export async function buildMergePreview(files: Uint8Array[]): Promise<BuiltPreview> {
  const { bytes, runtime } = await mergePdfDocuments(files);
  return {
    preview: {
      fileName: mergedFileName(files.length),
      bytes,
      savedMessage: `PDF unido guardado correctamente (${formatBytes(bytes.byteLength)}).`,
    },
    runtime,
  };
}

export async function buildSplitPreview(
  sourceName: string,
  bytes: Uint8Array,
  pageSpec: string
): Promise<BuiltPreview> {
  const result = await splitPdfDocument(bytes, pageSpec);
  return {
    preview: {
      fileName: `${stripExtension(sourceName)}_paginas.pdf`,
      bytes: result.bytes,
      savedMessage: `Archivo dividido guardado correctamente (${formatBytes(result.bytes.byteLength)}).`,
    },
    runtime: result.runtime,
  };
}

/** PDF ya convertido en la cola de documentos: solo falta que el usuario decida guardarlo. */
export function buildConvertedPreview(fileName: string, bytes: Uint8Array): PreviewDocument {
  return {
    fileName,
    bytes,
    savedMessage: `PDF guardado correctamente (${formatBytes(bytes.byteLength)}).`,
  };
}

async function savePreview(preview: PreviewDocument): Promise<SaveOutcome> {
  try {
    const saved = await saveBytesAsFile(preview.bytes, preview.fileName, 'application/pdf');
    return saved
      ? { saved: true, message: preview.savedMessage }
      : { saved: false, message: SAVE_CANCELLED_MESSAGE };
  } catch (err) {
    return { saved: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Crea la acción de guardar: las llamadas simultáneas comparten un único guardado. */
export function createPreviewSaver(preview: PreviewDocument): () => Promise<SaveOutcome> {
  let pending: Promise<SaveOutcome> | null = null;
  return () => {
    pending ??= savePreview(preview).finally(() => {
      pending = null;
    });
    return pending;
  };
}
