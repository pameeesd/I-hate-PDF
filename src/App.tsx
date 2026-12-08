import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { ActivityView } from './components/ActivityView';
import { DocumentQueue } from './components/DocumentQueue';
import { Dropzone } from './components/Dropzone';
import { PdfPreviewDialog } from './components/PdfPreviewDialog';
import { PdfToolsView } from './components/PdfToolsView';
import { PrivacyView } from './components/PrivacyView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { ToolCards } from './components/ToolCards';
import {
  convertPdfToWord,
  convertWordToPdf,
  detectActiveRuntime,
  inspectPdfDocument,
  saveBytesAsFile,
} from './engine/documentEngine';
import { buildConvertedPreview, type PreviewDocument } from './engine/previewDocuments';
import type {
  ActivityEntry,
  AppSettings,
  ConversionKind,
  NavSection,
  QueuedDocument,
  RuntimeKind,
} from './types/document';
import { replaceExtension, runtimeLabel, stripExtension } from './utils/format';

const ACTIVITY_STORAGE_KEY = 'ihatepdf.activity.metadata.v1';
const SETTINGS_STORAGE_KEY = 'ihatepdf.settings.v1';

const DEFAULT_SETTINGS: AppSettings = {
  recordActivityMetadata: true,
  autoDownloadResults: false,
  usePdfJsTextAssist: true,
};

function loadInitialActivity(): ActivityEntry[] {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ActivityEntry[]) : [];
  } catch {
    return [];
  }
}

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function classifyExtension(name: string): 'docx' | 'pdf' | 'other' {
  const lower = name.toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'other';
}

export function App() {
  const [section, setSection] = useState<NavSection>('inicio');
  const [runtime, setRuntime] = useState<RuntimeKind>('browser-local');
  const [queue, setQueue] = useState<QueuedDocument[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>(loadInitialActivity);
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  // `id` es propio de cada vista previa abierta: el panel nunca reutiliza estado ni guardador.
  const [preview, setPreview] = useState<{
    id: string;
    itemId: string;
    document: PreviewDocument;
  } | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    detectActiveRuntime().then(setRuntime).catch(() => setRuntime('browser-local'));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(activity));
    } catch {
      // Ignore storage quota errors
    }
  }, [activity]);

  const recordActivity = (entry: Omit<ActivityEntry, 'id' | 'timestampIso'>) => {
    if (!settings.recordActivityMetadata) return;
    setActivity((prev) => [
      {
        ...entry,
        id: crypto.randomUUID(),
        timestampIso: new Date().toISOString(),
      },
      ...prev.slice(0, 99),
    ]);
  };

  const handleFilesAdded = async (files: File[]) => {
    const added: QueuedDocument[] = [];
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const ext = classifyExtension(file.name);
      let metadata;
      if (ext === 'pdf') {
        try {
          metadata = await inspectPdfDocument(bytes);
        } catch {
          metadata = undefined;
        }
      }
      added.push({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        extension: ext,
        bytes,
        status: ext === 'other' ? 'error' : 'ready',
        targetOperation:
          ext === 'docx' ? 'word-to-pdf' : ext === 'pdf' ? 'pdf-to-word' : undefined,
        metadata,
        error: ext === 'other' ? 'Solo se admiten archivos .docx y .pdf' : undefined,
      });
    }
    setQueue((prev) => [...prev, ...added]);
  };

  // Un fallo al guardar no invalida la conversión: se muestra en la fila y se puede reintentar.
  const saveOutput = async (id: string, bytes: Uint8Array, name: string, mime: string) => {
    let error: string | undefined;
    try {
      await saveBytesAsFile(bytes, name, mime);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, error } : item)));
  };

  const processDocument = async (id: string) => {
    const doc = queue.find((item) => item.id === id);
    if (!doc || doc.extension === 'other') return;

    setQueue((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, status: 'processing', error: undefined } : item
      )
    );

    const start = performance.now();
    const operation: ConversionKind =
      doc.extension === 'docx' ? 'word-to-pdf' : 'pdf-to-word';
    const outputName =
      doc.extension === 'docx'
        ? replaceExtension(doc.name, 'pdf')
        : replaceExtension(doc.name, 'docx');
    const outputMime =
      doc.extension === 'docx'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    try {
      const res =
        doc.extension === 'docx'
          ? await convertWordToPdf(doc.bytes)
          : await convertPdfToWord(
              doc.bytes,
              stripExtension(doc.name),
              settings.usePdfJsTextAssist
            );

      const durationMs = Math.round(performance.now() - start);
      setRuntime(res.runtime);

      setQueue((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status: 'done',
                outputBytes: res.bytes,
                outputName,
                outputMime,
                durationMs,
              }
            : item
        )
      );

      recordActivity({
        fileName: doc.name,
        outputName,
        operation,
        inputBytes: doc.size,
        outputBytes: res.bytes.byteLength,
        durationMs,
        runtime: res.runtime,
        status: 'completed',
      });

      if (settings.autoDownloadResults) {
        await saveOutput(id, res.bytes, outputName, outputMime);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const durationMs = Math.round(performance.now() - start);
      setQueue((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: 'error', error: msg } : item
        )
      );
      recordActivity({
        fileName: doc.name,
        outputName,
        operation,
        inputBytes: doc.size,
        outputBytes: 0,
        durationMs,
        runtime,
        status: 'error',
        errorMessage: msg,
      });
    }
  };

  const processAll = async () => {
    const readyIds = visibleQueue
      .filter((item) => item.status === 'ready' && item.extension !== 'other')
      .map((item) => item.id);
    for (const id of readyIds) {
      await processDocument(id);
    }
  };

  const handleDownload = async (id: string) => {
    const doc = queue.find((item) => item.id === id);
    if (!doc?.outputBytes || !doc.outputName || !doc.outputMime) return;
    await saveOutput(id, doc.outputBytes, doc.outputName, doc.outputMime);
  };

  const handlePreview = (id: string) => {
    const doc = queue.find((item) => item.id === id);
    if (!doc?.outputBytes || !doc.outputName) return;
    setSavedMessage(null);
    setPreview({
      id: crypto.randomUUID(),
      itemId: id,
      document: buildConvertedPreview(doc.outputName, doc.outputBytes),
    });
  };

  const handlePreviewSaved = (itemId: string, message: string) => {
    setPreview(null);
    // Si antes falló el guardado automático, el aviso de la fila ya no aplica.
    setQueue((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, error: undefined } : item))
    );
    setSavedMessage(message);
  };

  const changeSection = (next: NavSection) => {
    if (next !== section) setSavedMessage(null);
    setSection(next);
  };

  const savedNotice = savedMessage && (
    <div className="notice-banner" role="status" style={{ marginTop: 16 }}>
      <p>
        <strong>Completado:</strong> {savedMessage}
      </p>
    </div>
  );

  const visibleQueue = queue.filter((item) => {
    if (section === 'word-to-pdf') return item.extension === 'docx';
    if (section === 'pdf-to-word') return item.extension === 'pdf';
    return true;
  });

  const headerMeta: Record<NavSection, { title: string; subtitle: string }> = {
    inicio: {
      title: 'Documentos',
      subtitle: 'Gestiona y convierte tus archivos de forma privada.',
    },
    'word-to-pdf': {
      title: 'Word a PDF',
      subtitle: 'Convierte documentos .docx a PDF directamente en tu dispositivo.',
    },
    'pdf-to-word': {
      title: 'PDF a Word',
      subtitle: 'Transforma archivos PDF a documentos Word (.docx) editables.',
    },
    'pdf-tools': {
      title: 'Herramientas PDF',
      subtitle: 'Une, divide y extrae texto de archivos PDF en memoria local.',
    },
    activity: {
      title: 'Actividad reciente',
      subtitle: 'Historial de metadatos sin almacenar copias ni contenido.',
    },
    privacy: {
      title: 'Privacidad y seguridad',
      subtitle: 'Procesamiento local-first mediante Rust, WebAssembly y Tauri 2.',
    },
    settings: {
      title: 'Configuración',
      subtitle: 'Ajusta el comportamiento del espacio de trabajo local.',
    },
  };

  const { title, subtitle } = headerMeta[section];

  return (
    <div className="workspace-shell">
      <Sidebar
        active={section}
        onSelect={changeSection}
        activityCount={activity.length}
        runtime={runtime}
      />

      <main className="main-panel">
        <header className="page-header">
          <div>
            <h1 className="page-title">{title}</h1>
            <p className="page-subtitle">{subtitle}</p>
          </div>
          <div className="header-chip" title="Tus documentos permanecen en tu dispositivo">
            <Lock size={13} strokeWidth={1.9} />
            <span>{runtimeLabel(runtime)}</span>
          </div>
        </header>

        {section === 'inicio' && (
          <>
            <Dropzone
              accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              title="Arrastra tus documentos aquí"
              subtitle="O selecciona archivos Word (.docx) o PDF desde tu computador"
              buttonLabel="Seleccionar archivos"
              onFilesSelected={handleFilesAdded}
            />
            <ToolCards onNavigate={changeSection} />
            {savedNotice}
            <DocumentQueue
              title="Cola de documentos"
              items={visibleQueue}
              onConvert={processDocument}
              onConvertAll={processAll}
              onDownload={handleDownload}
              onPreview={handlePreview}
              onRemove={(id) => setQueue((prev) => prev.filter((item) => item.id !== id))}
              onClear={() => setQueue([])}
            />
          </>
        )}

        {section === 'word-to-pdf' && (
          <>
            <Dropzone
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              title="Arrastra tus archivos Word (.docx) aquí"
              subtitle="Conversión local a formato PDF con paginación automática"
              buttonLabel="Seleccionar archivos .docx"
              onFilesSelected={handleFilesAdded}
            />
            {savedNotice}
            <DocumentQueue
              title="Documentos Word"
              items={visibleQueue}
              onConvert={processDocument}
              onConvertAll={processAll}
              onDownload={handleDownload}
              onPreview={handlePreview}
              onRemove={(id) => setQueue((prev) => prev.filter((item) => item.id !== id))}
              onClear={() => setQueue((prev) => prev.filter((item) => item.extension !== 'docx'))}
            />
          </>
        )}

        {section === 'pdf-to-word' && (
          <>
            <Dropzone
              accept=".pdf,application/pdf"
              title="Arrastra tus archivos PDF aquí"
              subtitle="Genera un documento Word (.docx) editable sin subir el archivo"
              buttonLabel="Seleccionar archivos .pdf"
              onFilesSelected={handleFilesAdded}
            />
            {savedNotice}
            <DocumentQueue
              title="Documentos PDF"
              items={visibleQueue}
              onConvert={processDocument}
              onConvertAll={processAll}
              onDownload={handleDownload}
              onPreview={handlePreview}
              onRemove={(id) => setQueue((prev) => prev.filter((item) => item.id !== id))}
              onClear={() => setQueue((prev) => prev.filter((item) => item.extension !== 'pdf'))}
            />
          </>
        )}

        {section === 'pdf-tools' && (
          <PdfToolsView
            usePdfJsAssist={settings.usePdfJsTextAssist}
            onRecordActivity={recordActivity}
          />
        )}

        {section === 'activity' && (
          <ActivityView entries={activity} onClear={() => setActivity([])} />
        )}

        {section === 'privacy' && <PrivacyView runtime={runtime} />}

        {section === 'settings' && (
          <SettingsView
            settings={settings}
            onChange={setSettings}
            onClearActivity={() => setActivity([])}
          />
        )}

        {preview && (
          <PdfPreviewDialog
            key={preview.id}
            preview={preview.document}
            onClose={() => setPreview(null)}
            onSaved={(message) => handlePreviewSaved(preview.itemId, message)}
          />
        )}
      </main>
    </div>
  );
}

export default App;
