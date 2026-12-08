import type { PdfMetadata, PdfTextResult, RuntimeKind } from '../types/document';
import {
  extractPagesWithPdfJs,
  fallbackBuildDocxFromPages,
  fallbackDocxToPdf,
  fallbackInspectPdf,
  fallbackMergePdfs,
  fallbackSplitPdf,
} from './browserFallback';

interface WasmBindings {
  default: () => Promise<unknown>;
  docx_to_pdf: (bytes: Uint8Array) => Uint8Array;
  pdf_to_docx: (bytes: Uint8Array, title?: string) => Uint8Array;
  build_docx_from_pages_json: (pagesJson: string, title: string) => Uint8Array;
  inspect_pdf: (bytes: Uint8Array) => string;
  extract_pdf_text: (bytes: Uint8Array) => string;
  merge_pdfs: (files: Uint8Array[]) => Uint8Array;
  split_pdf: (bytes: Uint8Array, pageSpec: string) => Uint8Array;
}

let wasmModulePromise: Promise<WasmBindings | null> | null = null;

export function isTauriEnvironment(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>)
  );
}

const wasmModules = import.meta.glob('../wasm-pkg/ihatepdf_wasm.js');

async function loadWasmModule(): Promise<WasmBindings | null> {
  if (isTauriEnvironment()) return null;
  if (!wasmModulePromise) {
    wasmModulePromise = (async () => {
      try {
        const loader = wasmModules['../wasm-pkg/ihatepdf_wasm.js'];
        if (!loader) return null;
        const mod = (await loader()) as WasmBindings;
        await mod.default();
        return mod;
      } catch {
        return null;
      }
    })();
  }
  return wasmModulePromise;
}

export async function detectActiveRuntime(): Promise<RuntimeKind> {
  if (isTauriEnvironment()) return 'tauri-rust';
  const wasm = await loadWasmModule();
  if (wasm) return 'wasm-rust';
  return 'browser-local';
}

async function invokeTauri<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function convertWordToPdf(
  docxBytes: Uint8Array
): Promise<{ bytes: Uint8Array; runtime: RuntimeKind }> {
  if (isTauriEnvironment()) {
    const raw = await invokeTauri<number[]>('convert_docx_to_pdf', {
      bytes: Array.from(docxBytes),
    });
    return { bytes: new Uint8Array(raw), runtime: 'tauri-rust' };
  }

  const wasm = await loadWasmModule();
  if (wasm) {
    return { bytes: new Uint8Array(wasm.docx_to_pdf(docxBytes)), runtime: 'wasm-rust' };
  }

  return { bytes: await fallbackDocxToPdf(docxBytes), runtime: 'browser-local' };
}

export async function convertPdfToWord(
  pdfBytes: Uint8Array,
  title: string,
  usePdfJsAssist = true
): Promise<{ bytes: Uint8Array; runtime: RuntimeKind }> {
  if (isTauriEnvironment()) {
    if (usePdfJsAssist) {
      try {
        const extracted = await extractPagesWithPdfJs(pdfBytes);
        const raw = await invokeTauri<number[]>('build_docx_from_pages', {
          pages: extracted.pages,
          title,
        });
        return { bytes: new Uint8Array(raw), runtime: 'tauri-rust' };
      } catch {
        // Fall through to pure Rust extractor
      }
    }
    const raw = await invokeTauri<number[]>('convert_pdf_to_docx', {
      bytes: Array.from(pdfBytes),
      title,
    });
    return { bytes: new Uint8Array(raw), runtime: 'tauri-rust' };
  }

  const wasm = await loadWasmModule();
  if (wasm) {
    if (usePdfJsAssist) {
      try {
        const extracted = await extractPagesWithPdfJs(pdfBytes);
        const bytes = wasm.build_docx_from_pages_json(JSON.stringify(extracted.pages), title);
        return { bytes: new Uint8Array(bytes), runtime: 'wasm-rust' };
      } catch {
        // Fall back to direct Rust extractor
      }
    }
    return { bytes: new Uint8Array(wasm.pdf_to_docx(pdfBytes, title)), runtime: 'wasm-rust' };
  }

  const extracted = await extractPagesWithPdfJs(pdfBytes);
  return {
    bytes: fallbackBuildDocxFromPages(extracted.pages, title),
    runtime: 'browser-local',
  };
}

export async function inspectPdfDocument(pdfBytes: Uint8Array): Promise<PdfMetadata> {
  if (isTauriEnvironment()) {
    return invokeTauri<PdfMetadata>('inspect_pdf_bytes', {
      bytes: Array.from(pdfBytes),
    });
  }
  const wasm = await loadWasmModule();
  if (wasm) {
    return JSON.parse(wasm.inspect_pdf(pdfBytes)) as PdfMetadata;
  }
  return fallbackInspectPdf(pdfBytes);
}

export async function extractPdfText(
  pdfBytes: Uint8Array,
  usePdfJsAssist = true
): Promise<{ result: PdfTextResult; runtime: RuntimeKind }> {
  if (isTauriEnvironment()) {
    if (usePdfJsAssist) {
      try {
        return { result: await extractPagesWithPdfJs(pdfBytes), runtime: 'tauri-rust' };
      } catch {
        // Fall through to Rust extractor
      }
    }
    const result = await invokeTauri<PdfTextResult>('extract_pdf_text_bytes', {
      bytes: Array.from(pdfBytes),
    });
    return { result, runtime: 'tauri-rust' };
  }

  const wasm = await loadWasmModule();
  if (wasm) {
    if (usePdfJsAssist) {
      try {
        return { result: await extractPagesWithPdfJs(pdfBytes), runtime: 'wasm-rust' };
      } catch {
        // Fall through to Rust Wasm extractor
      }
    }
    return {
      result: JSON.parse(wasm.extract_pdf_text(pdfBytes)) as PdfTextResult,
      runtime: 'wasm-rust',
    };
  }

  return { result: await extractPagesWithPdfJs(pdfBytes), runtime: 'browser-local' };
}

export async function mergePdfDocuments(
  files: Uint8Array[]
): Promise<{ bytes: Uint8Array; runtime: RuntimeKind }> {
  if (isTauriEnvironment()) {
    const raw = await invokeTauri<number[]>('merge_pdf_files', {
      files: files.map((f) => Array.from(f)),
    });
    return { bytes: new Uint8Array(raw), runtime: 'tauri-rust' };
  }
  const wasm = await loadWasmModule();
  if (wasm) {
    return { bytes: new Uint8Array(wasm.merge_pdfs(files)), runtime: 'wasm-rust' };
  }
  return { bytes: await fallbackMergePdfs(files), runtime: 'browser-local' };
}

export async function splitPdfDocument(
  pdfBytes: Uint8Array,
  pageSpec: string
): Promise<{ bytes: Uint8Array; runtime: RuntimeKind }> {
  if (isTauriEnvironment()) {
    const raw = await invokeTauri<number[]>('split_pdf_bytes', {
      bytes: Array.from(pdfBytes),
      pageSpec,
    });
    return { bytes: new Uint8Array(raw), runtime: 'tauri-rust' };
  }
  const wasm = await loadWasmModule();
  if (wasm) {
    return { bytes: new Uint8Array(wasm.split_pdf(pdfBytes, pageSpec)), runtime: 'wasm-rust' };
  }
  return { bytes: await fallbackSplitPdf(pdfBytes, pageSpec), runtime: 'browser-local' };
}

export const SAVE_CANCELLED_MESSAGE = 'Guardado cancelado: no se escribió ningún archivo.';

/** Guarda el archivo y devuelve el mensaje que corresponde a lo que ocurrió. */
export async function saveWithStatus(
  bytes: Uint8Array,
  fileName: string,
  mimeType: string,
  savedMessage: string
): Promise<string> {
  const saved = await saveBytesAsFile(bytes, fileName, mimeType);
  return saved ? savedMessage : SAVE_CANCELLED_MESSAGE;
}

export async function saveBytesAsFile(
  bytes: Uint8Array,
  fileName: string,
  mimeType: string
): Promise<boolean> {
  if (isTauriEnvironment()) {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const { writeFile } = await import('@tauri-apps/plugin-fs');
      const ext = fileName.split('.').pop() ?? 'pdf';
      const destination = await save({
        defaultPath: fileName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (!destination) return false;
      await writeFile(destination, bytes);
      return true;
    } catch (err) {
      // En la app de escritorio no hay descarga del navegador a la que recurrir.
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`No se pudo guardar el archivo: ${reason}`);
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
