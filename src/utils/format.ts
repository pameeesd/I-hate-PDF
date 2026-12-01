import type { ConversionKind, RuntimeKind } from '../types/document';

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value < 10 && idx > 0 ? value.toFixed(1) : Math.round(value)} ${units[idx]}`;
}

export function replaceExtension(fileName: string, newExt: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const base = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  return `${base}.${newExt}`;
}

export function stripExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

export function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-CL', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function operationLabel(op: ConversionKind): string {
  switch (op) {
    case 'word-to-pdf':
      return 'Word a PDF';
    case 'pdf-to-word':
      return 'PDF a Word';
    case 'merge-pdf':
      return 'Unir PDFs';
    case 'split-pdf':
      return 'Dividir PDF';
    case 'extract-text':
      return 'Extraer texto';
  }
}

export function runtimeLabel(runtime: RuntimeKind): string {
  switch (runtime) {
    case 'tauri-rust':
      return 'Tauri 2 · Rust nativo';
    case 'wasm-rust':
      return 'WebAssembly · Rust';
    case 'browser-local':
      return 'Navegador · Local-First';
  }
}
