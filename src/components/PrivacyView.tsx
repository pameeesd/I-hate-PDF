import { Cpu, HardDrive, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import type { RuntimeKind } from '../types/document';
import { runtimeLabel } from '../utils/format';

interface PrivacyViewProps {
  runtime: RuntimeKind;
}

export function PrivacyView({ runtime }: PrivacyViewProps) {
  const pillars = [
    {
      icon: Lock,
      title: 'Cero subida a servidores (Zero-Upload)',
      desc: 'Ningún archivo, párrafo o metadato sale de tu dispositivo. No existen endpoints de backend ni colas remotas para procesar documentos.',
    },
    {
      icon: Cpu,
      title: `Motor activo: ${runtimeLabel(runtime)}`,
      desc: 'El código base compartido en Rust compila tanto a WebAssembly (para ejecución instantánea en el navegador) como a binario nativo en Tauri 2.',
    },
    {
      icon: HardDrive,
      title: 'Sin dependencias externas ni copias ocultas',
      desc: 'No requiere LibreOffice, Microsoft Word ni Python instalados. El historial de actividad guarda solo metadatos no sensibles.',
    },
    {
      icon: Sparkles,
      title: 'Fase 2 planificada: Edge AI / OCR Local',
      desc: 'Arquitectura preparada para incorporar resumen y búsqueda semántica 100% offline mediante WebLLM o ONNX Runtime en Rust, sin enviar datos a la nube.',
    },
  ];

  return (
    <div className="stack-md">
      <div className="notice-banner">
        <ShieldCheck size={17} strokeWidth={1.8} style={{ flexShrink: 0, marginTop: 2 }} />
        <p>
          <strong>Garantía Local-First:</strong> puedes desconectarte de internet después de cargar
          la aplicación y todas las conversiones seguirán funcionando normalmente en memoria.
        </p>
      </div>

      <section className="surface-card">
        <div className="surface-card-header">
          <p className="surface-card-title">Arquitectura de privacidad y seguridad</p>
        </div>
        <div>
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="file-row" style={{ alignItems: 'flex-start' }}>
                <div className="file-info" style={{ alignItems: 'flex-start' }}>
                  <div className="file-icon-box">
                    <Icon size={16} strokeWidth={1.8} />
                  </div>
                  <div>
                    <p className="file-name" style={{ whiteSpace: 'normal' }}>
                      {item.title}
                    </p>
                    <p className="file-meta" style={{ fontSize: 13, marginTop: 4 }}>
                      {item.desc}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
