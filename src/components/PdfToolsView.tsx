import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Eye,
  FileText,
  Layers,
  Loader2,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { extractPdfText, inspectPdfDocument, saveWithStatus } from '../engine/documentEngine';
import {
  buildMergePreview,
  buildSplitPreview,
  mergedFileName,
  type PreviewDocument,
} from '../engine/previewDocuments';
import type { ConversionKind, PdfMetadata, RuntimeKind } from '../types/document';
import { formatBytes, stripExtension } from '../utils/format';
import { Dropzone } from './Dropzone';
import { PdfPreviewDialog } from './PdfPreviewDialog';

interface LoadedPdf {
  id: string;
  name: string;
  size: number;
  bytes: Uint8Array;
  metadata?: PdfMetadata;
}

interface PdfToolsViewProps {
  usePdfJsAssist: boolean;
  onRecordActivity: (entry: {
    fileName: string;
    outputName: string;
    operation: ConversionKind;
    inputBytes: number;
    outputBytes: number;
    durationMs: number;
    runtime: RuntimeKind;
    status: 'completed' | 'error';
    errorMessage?: string;
  }) => void;
}

type ToolTab = 'merge' | 'split' | 'extract';

export function PdfToolsView({ usePdfJsAssist, onRecordActivity }: PdfToolsViewProps) {
  const [activeTab, setActiveTab] = useState<ToolTab>('merge');
  const [files, setFiles] = useState<LoadedPdf[]>([]);
  const [pageRange, setPageRange] = useState('1-2');
  const [extractedText, setExtractedText] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // `id` cambia con cada documento generado: el panel se vuelve a montar desde cero.
  const [preview, setPreview] = useState<{ id: number; document: PreviewDocument } | null>(
    null
  );
  const showPreview = (document: PreviewDocument) =>
    setPreview((current) => ({ id: (current?.id ?? 0) + 1, document }));

  const handleFilesSelected = async (selected: File[]) => {
    setErrorMessage(null);
    setStatusMessage(null);

    const pdfFiles = selected.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (pdfFiles.length === 0) {
      setErrorMessage('Selecciona archivos en formato PDF (.pdf).');
      return;
    }

    const loaded: LoadedPdf[] = [];
    for (const file of pdfFiles) {
      const buf = new Uint8Array(await file.arrayBuffer());
      let metadata: PdfMetadata | undefined;
      try {
        metadata = await inspectPdfDocument(buf);
      } catch {
        metadata = undefined;
      }
      loaded.push({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        bytes: buf,
        metadata,
      });
    }

    if (activeTab === 'merge') {
      setFiles((prev) => [...prev, ...loaded]);
    } else {
      setFiles([loaded[0]]);
      if (loaded[0].metadata) {
        const count = loaded[0].metadata.pageCount;
        setPageRange(count > 1 ? `1-${count}` : '1');
      }
      setExtractedText('');
    }
  };

  const moveFile = (index: number, delta: -1 | 1) => {
    setFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleMerge = async () => {
    if (files.length < 2) {
      setErrorMessage('Añade al menos 2 archivos PDF para unirlos.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const start = performance.now();
    const totalInput = files.reduce((acc, f) => acc + f.size, 0);

    try {
      const { preview: built, runtime } = await buildMergePreview(files.map((f) => f.bytes));
      const durationMs = Math.round(performance.now() - start);
      showPreview(built);
      onRecordActivity({
        fileName: files.map((f) => f.name).join(' + '),
        outputName: built.fileName,
        operation: 'merge-pdf',
        inputBytes: totalInput,
        outputBytes: built.bytes.byteLength,
        durationMs,
        runtime,
        status: 'completed',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      onRecordActivity({
        fileName: files.map((f) => f.name).join(' + '),
        outputName: mergedFileName(files.length),
        operation: 'merge-pdf',
        inputBytes: totalInput,
        outputBytes: 0,
        durationMs: Math.round(performance.now() - start),
        runtime: 'browser-local',
        status: 'error',
        errorMessage: msg,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSplit = async () => {
    const target = files[0];
    if (!target) {
      setErrorMessage('Selecciona un archivo PDF para dividir.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const start = performance.now();

    try {
      const { preview: built, runtime } = await buildSplitPreview(
        target.name,
        target.bytes,
        pageRange
      );
      const durationMs = Math.round(performance.now() - start);
      showPreview(built);
      onRecordActivity({
        fileName: target.name,
        outputName: built.fileName,
        operation: 'split-pdf',
        inputBytes: target.size,
        outputBytes: built.bytes.byteLength,
        durationMs,
        runtime,
        status: 'completed',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleExtract = async () => {
    const target = files[0];
    if (!target) {
      setErrorMessage('Selecciona un archivo PDF para extraer texto.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const start = performance.now();

    try {
      const { result, runtime } = await extractPdfText(target.bytes, usePdfJsAssist);
      const durationMs = Math.round(performance.now() - start);
      setExtractedText(result.fullText || '(No se detectó texto extraíble en este PDF.)');
      setStatusMessage(`Texto extraído de ${result.pageCount} página(s) en ${durationMs} ms.`);
      onRecordActivity({
        fileName: target.name,
        outputName: `${stripExtension(target.name)}.txt`,
        operation: 'extract-text',
        inputBytes: target.size,
        outputBytes: new TextEncoder().encode(result.fullText).byteLength,
        durationMs,
        runtime,
        status: 'completed',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async () => {
    if (!extractedText) return;
    await navigator.clipboard.writeText(extractedText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadTxt = async () => {
    const target = files[0];
    if (!target || !extractedText) return;
    const bytes = new TextEncoder().encode(extractedText);
    setErrorMessage(null);
    try {
      setStatusMessage(
        await saveWithStatus(
          bytes,
          `${stripExtension(target.name)}.txt`,
          'text/plain;charset=utf-8',
          'Texto guardado correctamente.'
        )
      );
    } catch (err) {
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={activeTab === 'merge' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => {
              setActiveTab('merge');
              setErrorMessage(null);
              setStatusMessage(null);
            }}
          >
            <Layers size={14} />
            <span>Unir PDFs</span>
          </button>
          <button
            type="button"
            className={activeTab === 'split' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => {
              setActiveTab('split');
              setFiles((prev) => prev.slice(0, 1));
              setErrorMessage(null);
              setStatusMessage(null);
            }}
          >
            <Scissors size={14} />
            <span>Dividir por páginas</span>
          </button>
          <button
            type="button"
            className={activeTab === 'extract' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => {
              setActiveTab('extract');
              setFiles((prev) => prev.slice(0, 1));
              setErrorMessage(null);
              setStatusMessage(null);
            }}
          >
            <FileText size={14} />
            <span>Extraer texto</span>
          </button>
        </div>
      </div>

      <Dropzone
        accept=".pdf,application/pdf"
        multiple={activeTab === 'merge'}
        title={
          activeTab === 'merge'
            ? 'Arrastra los PDFs que deseas unir'
            : 'Arrastra un archivo PDF aquí'
        }
        subtitle="Operación en memoria local sin subir documentos"
        buttonLabel={activeTab === 'merge' ? 'Añadir PDFs' : 'Seleccionar PDF'}
        onFilesSelected={handleFilesSelected}
      />

      {errorMessage && (
        <div className="notice-banner" style={{ marginTop: 16 }}>
          <p>
            <strong>Aviso:</strong> {errorMessage}
          </p>
        </div>
      )}

      {statusMessage && (
        <div className="notice-banner" style={{ marginTop: 16 }}>
          <p>
            <strong>Completado:</strong> {statusMessage}
          </p>
        </div>
      )}

      {files.length > 0 && (
        <section className="surface-card">
          <div className="surface-card-header">
            <p className="surface-card-title">
              {activeTab === 'merge'
                ? `Orden de unión (${files.length} archivos)`
                : 'Documento seleccionado'}
            </p>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => {
                setFiles([]);
                setExtractedText('');
                setStatusMessage(null);
                setErrorMessage(null);
              }}
            >
              <Trash2 size={13} />
              <span>Limpiar</span>
            </button>
          </div>

          {busy && (
            <div className="progress-track">
              <div className="progress-bar-indeterminate" />
            </div>
          )}

          {files.map((file, idx) => (
            <div key={file.id} className="file-row">
              <div className="file-info">
                <div className="file-icon-box">
                  <FileText size={16} strokeWidth={1.8} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <p className="file-name">{file.name}</p>
                  <p className="file-meta">
                    {formatBytes(file.size)}
                    {file.metadata ? ` · ${file.metadata.pageCount} páginas` : ''}
                  </p>
                </div>
              </div>

              <div className="file-actions">
                {activeTab === 'merge' && (
                  <>
                    <button
                      type="button"
                      className="btn-icon"
                      disabled={idx === 0 || busy}
                      onClick={() => moveFile(idx, -1)}
                      title="Subir"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      disabled={idx === files.length - 1 || busy}
                      onClick={() => moveFile(idx, 1)}
                      title="Bajar"
                    >
                      <ArrowDown size={14} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn-icon"
                  disabled={busy}
                  onClick={() => setFiles((prev) => prev.filter((f) => f.id !== file.id))}
                  title="Quitar"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          ))}

          <div className="panel-body" style={{ borderTop: '1px solid var(--border-color)' }}>
            {activeTab === 'merge' && (
              <div className="row-between">
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Se combinarán en el orden mostrado arriba.
                </span>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={files.length < 2 || busy}
                  onClick={handleMerge}
                >
                  {busy ? <Loader2 size={14} className="spin" /> : <Eye size={14} />}
                  <span>Unir y ver PDF</span>
                </button>
              </div>
            )}

            {activeTab === 'split' && (
              <div className="stack-sm">
                <label style={{ fontSize: 13, fontWeight: 500 }} htmlFor="page-range-input">
                  Páginas a conservar (ej. 1-3, 5)
                </label>
                <div style={{ display: 'flex', gap: 10 }}>
                  <input
                    id="page-range-input"
                    className="text-input"
                    value={pageRange}
                    onChange={(e) => setPageRange(e.target.value)}
                    placeholder="1-3, 5"
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={handleSplit}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {busy ? <Loader2 size={14} className="spin" /> : <Scissors size={14} />}
                    <span>Dividir y ver</span>
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'extract' && (
              <div className="stack-md">
                <div className="row-between">
                  <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    Extrae el contenido textual completo localmente.
                  </span>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={handleExtract}
                  >
                    {busy ? <Loader2 size={14} className="spin" /> : <FileText size={14} />}
                    <span>Extraer texto</span>
                  </button>
                </div>

                {extractedText && (
                  <div className="stack-sm">
                    <textarea
                      className="extracted-preview"
                      value={extractedText}
                      readOnly
                      aria-label="Texto extraído del PDF"
                    />
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn-secondary" onClick={handleCopyText}>
                        <Copy size={13} />
                        <span>{copied ? 'Copiado' : 'Copiar texto'}</span>
                      </button>
                      <button type="button" className="btn-primary" onClick={handleDownloadTxt}>
                        <Download size={13} />
                        <span>Descargar .txt</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {preview && (
        <PdfPreviewDialog
          key={preview.id}
          preview={preview.document}
          onClose={() => setPreview(null)}
          onSaved={(message) => {
            setPreview(null);
            setStatusMessage(message);
          }}
        />
      )}
    </div>
  );
}
