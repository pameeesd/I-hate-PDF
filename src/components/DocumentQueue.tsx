import {
  Check,
  Download,
  Eye,
  FileOutput,
  FileText,
  Loader2,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { QueuedDocument } from '../types/document';
import { formatBytes } from '../utils/format';

interface DocumentQueueProps {
  title: string;
  items: QueuedDocument[];
  onConvert: (id: string) => void;
  onConvertAll: () => void;
  onDownload: (id: string) => void;
  onPreview: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

export function DocumentQueue({
  title,
  items,
  onConvert,
  onConvertAll,
  onDownload,
  onPreview,
  onRemove,
  onClear,
}: DocumentQueueProps) {
  if (items.length === 0) return null;

  const hasReady = items.some((i) => i.status === 'ready' && i.extension !== 'other');
  const isAnyProcessing = items.some((i) => i.status === 'processing');

  return (
    <section className="surface-card" aria-label={title}>
      <div className="surface-card-header">
        <p className="surface-card-title">
          {title} ({items.length})
        </p>
        <div className="file-actions">
          {hasReady && (
            <button
              type="button"
              className="btn-primary"
              disabled={isAnyProcessing}
              onClick={onConvertAll}
            >
              <Play size={13} />
              <span>Convertir todo</span>
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={isAnyProcessing}
            onClick={onClear}
          >
            <Trash2 size={13} />
            <span>Limpiar lista</span>
          </button>
        </div>
      </div>

      {isAnyProcessing && (
        <div className="progress-track" aria-label="Procesando documentos">
          <div className="progress-bar-indeterminate" />
        </div>
      )}

      <div>
        {items.map((item) => {
          const actionText =
            item.extension === 'docx'
              ? 'Convertir a PDF'
              : item.extension === 'pdf'
                ? 'Convertir a Word'
                : 'Formato no compatible';

          return (
            <div key={item.id} className="file-row">
              <div className="file-info">
                <div className="file-icon-box">
                  {item.extension === 'docx' ? (
                    <FileOutput size={16} strokeWidth={1.8} />
                  ) : (
                    <FileText size={16} strokeWidth={1.8} />
                  )}
                </div>
                <div style={{ minWidth: 0 }}>
                  <p className="file-name" title={item.name}>
                    {item.name}
                  </p>
                  <p className="file-meta">
                    {formatBytes(item.size)}
                    {item.metadata ? ` · ${item.metadata.pageCount} pág.` : ''}
                    {item.durationMs !== undefined ? ` · ${item.durationMs} ms` : ''}
                    {item.error ? ` · ${item.error}` : ''}
                  </p>
                </div>
              </div>

              <div className="file-actions">
                {item.status === 'ready' && (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={item.extension === 'other'}
                    onClick={() => onConvert(item.id)}
                  >
                    <span>{actionText}</span>
                  </button>
                )}

                {item.status === 'processing' && (
                  <span className="status-tag">
                    <Loader2 size={13} className="spin" />
                    <span>Procesando</span>
                  </span>
                )}

                {item.status === 'done' && (
                  <>
                    <span className="status-tag">
                      <Check size={13} />
                      <span>Listo</span>
                    </span>
                    {item.outputMime === 'application/pdf' && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => onPreview(item.id)}
                      >
                        <Eye size={14} />
                        <span>Ver</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => onDownload(item.id)}
                    >
                      <Download size={14} />
                      <span>Guardar</span>
                    </button>
                  </>
                )}

                {item.status === 'error' && (
                  <>
                    <span className="status-tag error">Error</span>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => onConvert(item.id)}
                    >
                      Reintentar
                    </button>
                  </>
                )}

                <button
                  type="button"
                  className="btn-icon"
                  title="Quitar de la lista"
                  aria-label={`Quitar ${item.name}`}
                  disabled={item.status === 'processing'}
                  onClick={() => onRemove(item.id)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
