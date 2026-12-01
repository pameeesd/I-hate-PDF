export type NavSection =
  | 'inicio'
  | 'word-to-pdf'
  | 'pdf-to-word'
  | 'pdf-tools'
  | 'activity'
  | 'privacy'
  | 'settings';

export type ConversionKind =
  | 'word-to-pdf'
  | 'pdf-to-word'
  | 'merge-pdf'
  | 'split-pdf'
  | 'extract-text';

export type RuntimeKind = 'tauri-rust' | 'wasm-rust' | 'browser-local';

export type DocumentStatus = 'ready' | 'processing' | 'done' | 'error';

export interface PdfMetadata {
  pageCount: number;
  pdfVersion: string;
  title?: string | null;
  author?: string | null;
  creator?: string | null;
  isEncrypted: boolean;
  byteSize: number;
}

export interface PageText {
  pageNumber: number;
  paragraphs: string[];
}

export interface PdfTextResult {
  pageCount: number;
  pages: PageText[];
  fullText: string;
}

export interface QueuedDocument {
  id: string;
  name: string;
  size: number;
  extension: 'docx' | 'pdf' | 'other';
  bytes: Uint8Array;
  status: DocumentStatus;
  targetOperation?: ConversionKind;
  outputBytes?: Uint8Array;
  outputName?: string;
  outputMime?: string;
  durationMs?: number;
  metadata?: PdfMetadata;
  error?: string;
}

/**
 * Metadata-only history record.
 * Never persists file bytes, paths, or document contents.
 */
export interface ActivityEntry {
  id: string;
  fileName: string;
  outputName: string;
  operation: ConversionKind;
  inputBytes: number;
  outputBytes: number;
  durationMs: number;
  runtime: RuntimeKind;
  timestampIso: string;
  status: 'completed' | 'error';
  errorMessage?: string;
}

export interface AppSettings {
  recordActivityMetadata: boolean;
  autoDownloadResults: boolean;
  usePdfJsTextAssist: boolean;
}
