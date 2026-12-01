import { Trash2 } from 'lucide-react';
import type { AppSettings } from '../types/document';

interface SettingsViewProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClearActivity: () => void;
}

export function SettingsView({ settings, onChange, onClearActivity }: SettingsViewProps) {
  const toggle = (key: keyof AppSettings) => {
    onChange({ ...settings, [key]: !settings[key] });
  };

  return (
    <div className="stack-md">
      <section className="surface-card">
        <div className="surface-card-header">
          <p className="surface-card-title">Preferencias del espacio de trabajo</p>
        </div>

        <div className="file-row">
          <div>
            <p className="file-name">Registrar metadatos en Actividad reciente</p>
            <p className="file-meta">
              Guarda localmente nombre, tamaño y fecha de cada operación (nunca el contenido).
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.recordActivityMetadata}
            className={`toggle-switch ${settings.recordActivityMetadata ? 'checked' : ''}`}
            onClick={() => toggle('recordActivityMetadata')}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="file-row">
          <div>
            <p className="file-name">Descargar automáticamente al finalizar</p>
            <p className="file-meta">
              Abre el diálogo de guardado o descarga apenas termine la conversión.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoDownloadResults}
            className={`toggle-switch ${settings.autoDownloadResults ? 'checked' : ''}`}
            onClick={() => toggle('autoDownloadResults')}
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="file-row">
          <div>
            <p className="file-name">Asistencia de decodificación tipográfica PDF (PDF.js)</p>
            <p className="file-meta">
              Mejora la precisión de PDF a Word en documentos con fuentes incrustadas complejas.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.usePdfJsTextAssist}
            className={`toggle-switch ${settings.usePdfJsTextAssist ? 'checked' : ''}`}
            onClick={() => toggle('usePdfJsTextAssist')}
          >
            <span className="toggle-knob" />
          </button>
        </div>
      </section>

      <section className="surface-card">
        <div className="panel-body row-between">
          <div>
            <p className="file-name">Limpiar datos locales</p>
            <p className="file-meta">
              Elimina todos los registros de metadatos almacenados en este navegador/dispositivo.
            </p>
          </div>
          <button type="button" className="btn-secondary" onClick={onClearActivity}>
            <Trash2 size={14} />
            <span>Borrar metadatos</span>
          </button>
        </div>
      </section>
    </div>
  );
}
