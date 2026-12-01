import { Clock, Trash2 } from 'lucide-react';
import type { ActivityEntry } from '../types/document';
import { formatBytes, formatTimestamp, operationLabel, runtimeLabel } from '../utils/format';

interface ActivityViewProps {
  entries: ActivityEntry[];
  onClear: () => void;
}

export function ActivityView({ entries, onClear }: ActivityViewProps) {
  return (
    <div className="stack-md">
      <div className="notice-banner">
        <Clock size={16} strokeWidth={1.8} style={{ flexShrink: 0, marginTop: 2 }} />
        <p>
          <strong>Privacidad por diseño:</strong> esta lista registra únicamente metadatos
          (nombre, tipo de operación, tamaño y duración). Nunca se almacenan copias ni contenido
          de tus documentos.
        </p>
      </div>

      <section className="surface-card">
        <div className="surface-card-header">
          <p className="surface-card-title">Historial de conversiones ({entries.length})</p>
          {entries.length > 0 && (
            <button type="button" className="btn-secondary" onClick={onClear}>
              <Trash2 size={13} />
              <span>Borrar historial</span>
            </button>
          )}
        </div>

        {entries.length === 0 ? (
          <div className="panel-body" style={{ textAlign: 'center', padding: '42px 18px' }}>
            <p style={{ margin: 0, fontWeight: 500 }}>Sin actividad reciente</p>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
              Las conversiones que ejecutes aparecerán aquí solo como registro de metadatos.
            </p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th>Operación</th>
                  <th>Tamaño</th>
                  <th>Motor</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{entry.fileName}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        → {entry.outputName}
                      </div>
                    </td>
                    <td>{operationLabel(entry.operation)}</td>
                    <td>
                      {formatBytes(entry.inputBytes)}
                      {entry.outputBytes > 0 ? ` → ${formatBytes(entry.outputBytes)}` : ''}
                    </td>
                    <td>
                      <div>{runtimeLabel(entry.runtime)}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {entry.durationMs} ms
                      </div>
                    </td>
                    <td>{formatTimestamp(entry.timestampIso)}</td>
                    <td>
                      <span className="status-tag">
                        {entry.status === 'completed' ? 'Completado' : 'Error'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
