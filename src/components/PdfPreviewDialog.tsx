import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { openPdfForPreview, pageRenderSize } from '../engine/pdfPreview';
import { createPreviewSaver, type PreviewDocument } from '../engine/previewDocuments';
import { formatBytes } from '../utils/format';

const PREVIEW_ERROR = 'No se pudo mostrar la vista previa. Puedes guardar el archivo igualmente.';
/** Distancia a la que una página empieza a dibujarse antes de entrar en pantalla. */
const RENDER_MARGIN = '800px';

interface PdfPreviewDialogProps {
  preview: PreviewDocument;
  onClose: () => void;
  onSaved: (message: string) => void;
}

interface PageSize {
  width: number;
  height: number;
}

interface LoadedPreview {
  doc: PDFDocumentProxy;
  pages: PageSize[];
  availableWidth: number;
}

/**
 * Qué hacer cuando el navegador cierra el diálogo por su cuenta (p. ej. un segundo Esc
 * que Chromium no deja anular): reabrirlo si se está guardando, o avisar al panel padre
 * para que deje de mostrarlo y no quede un panel invisible montado.
 */
export function afterDialogClosed(state: {
  locked: boolean;
  open: boolean;
}): 'ignore' | 'reopen' | 'close' {
  if (state.open) return 'ignore';
  return state.locked ? 'reopen' : 'close';
}

export function PdfPreviewDialog({ preview, onClose, onSaved }: PdfPreviewDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<LoadedPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [visiblePages, setVisiblePages] = useState<ReadonlySet<number>>(() => new Set());
  // Cada documento tiene su propio guardador: nunca se guarda un documento anterior.
  const save = useMemo(() => createPreviewSaver(preview), [preview]);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  // Bloquea guardar y cerrar desde el primer clic. Tras guardar con éxito no se libera:
  // en el navegador la descarga termina al instante y un doble clic descargaría dos veces.
  const lockedRef = useRef(false);
  // El panel padre puede pasar una función nueva en cada render; se lee la última sin
  // volver a montar el diálogo (cerrarlo y reabrirlo movería el foco).
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const handlePageError = useCallback(() => setFailed(true), []);

  // Diálogo modal: Esc llega como «cancel» y se decide aquí si se cierra.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();

    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!lockedRef.current) onCloseRef.current();
    };
    const handleClose = () => {
      const action = afterDialogClosed({ locked: lockedRef.current, open: dialog.open });
      if (action === 'reopen') dialog.showModal();
      else if (action === 'close') onCloseRef.current();
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      if (dialog.open) dialog.close();
    };
  }, []);

  // Abre el PDF y lee el tamaño de cada página para reservar su hueco antes de dibujarla.
  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;

    (async () => {
      const doc = await openPdfForPreview(preview.bytes);
      if (cancelled) {
        void doc.destroy();
        return;
      }
      opened = doc;
      const pages: PageSize[] = [];
      for (let number = 1; number <= doc.numPages; number++) {
        const viewport = (await doc.getPage(number)).getViewport({ scale: 1 });
        if (cancelled) return;
        pages.push({ width: viewport.width, height: viewport.height });
      }
      const body = bodyRef.current;
      if (!body) return;
      const style = getComputedStyle(body);
      const availableWidth =
        body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setLoaded({ doc, pages, availableWidth });
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      void opened?.destroy();
    };
  }, [preview.bytes]);

  // Avisa a cada página cuando se acerca a la zona visible o se aleja de ella.
  useEffect(() => {
    const body = bodyRef.current;
    if (!loaded || !body) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((current) => {
          const next = new Set(current);
          for (const entry of entries) {
            const number = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting) next.add(number);
            else next.delete(number);
          }
          return next;
        });
      },
      { root: body, rootMargin: RENDER_MARGIN }
    );
    body.querySelectorAll('[data-page]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [loaded]);

  const handleSave = async () => {
    if (lockedRef.current) return;
    lockedRef.current = true;
    setSaving(true);
    setSaveMessage(null);
    const outcome = await save();
    if (outcome.saved) {
      onSaved(outcome.message);
      return;
    }
    lockedRef.current = false;
    setSaving(false);
    setSaveMessage(outcome.message);
  };

  const handleClose = () => {
    if (!lockedRef.current) onClose();
  };

  const size = formatBytes(preview.bytes.byteLength);
  const pageCount = loaded?.pages.length;
  const meta =
    pageCount === undefined
      ? size
      : `${pageCount} ${pageCount === 1 ? 'página' : 'páginas'} · ${size}`;

  return (
    <dialog ref={dialogRef} className="pdf-preview-dialog" aria-labelledby={titleId}>
      <header className="pdf-preview-header">
        <p id={titleId} className="pdf-preview-title">
          {preview.fileName}
        </p>
        <p className="pdf-preview-meta">{meta}</p>
      </header>

      <div ref={bodyRef} className="pdf-preview-body">
        {failed && (
          <div className="notice-banner pdf-preview-notice">
            <p>{PREVIEW_ERROR}</p>
          </div>
        )}
        {!loaded && !failed && (
          <p className="pdf-preview-loading">
            <Loader2 size={14} className="spin" />
            <span>Preparando vista previa…</span>
          </p>
        )}
        {loaded &&
          loaded.pages.map((page, index) => (
            <PreviewPage
              key={index + 1}
              doc={loaded.doc}
              pageNumber={index + 1}
              size={page}
              availableWidth={loaded.availableWidth}
              visible={visiblePages.has(index + 1)}
              onError={handlePageError}
            />
          ))}
      </div>

      <footer className="pdf-preview-footer">
        <p className="pdf-preview-status" role="status">
          {saveMessage}
        </p>
        <div className="pdf-preview-actions">
          <button type="button" className="btn-secondary" disabled={saving} onClick={handleClose}>
            Cerrar
          </button>
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
            <span>Guardar PDF</span>
          </button>
        </div>
      </footer>
    </dialog>
  );
}

interface PreviewPageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  size: PageSize;
  availableWidth: number;
  visible: boolean;
  onError: () => void;
}

function PreviewPage({ doc, pageNumber, size, availableWidth, visible, onError }: PreviewPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { cssWidth } = pageRenderSize(size.width, size.height, availableWidth, 1);

  // Dibuja la página solo mientras está cerca; al alejarse se cancela y se libera el lienzo.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !canvas) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    (async () => {
      const page = await doc.getPage(pageNumber);
      const context = canvas.getContext('2d');
      if (cancelled || !context) return;
      const { scale, pixelRatio } = pageRenderSize(
        size.width,
        size.height,
        availableWidth,
        window.devicePixelRatio || 1
      );
      const viewport = page.getViewport({ scale: scale * pixelRatio });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvasContext: context, viewport });
      await task.promise;
    })().catch(() => {
      // Cancelar un dibujo también rechaza su promesa; eso no es un error.
      if (!cancelled) onError();
    });

    return () => {
      cancelled = true;
      task?.cancel();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [doc, pageNumber, size, availableWidth, visible, onError]);

  return (
    <div
      className="pdf-preview-page"
      data-page={pageNumber}
      style={{ width: cssWidth, aspectRatio: `${size.width} / ${size.height}` }}
    >
      <canvas ref={canvasRef} aria-label={`Página ${pageNumber}`} />
    </div>
  );
}
