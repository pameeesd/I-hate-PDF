import {
  Clock,
  FileOutput,
  FileText,
  Files,
  Home,
  Layers,
  Lock,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type { NavSection, RuntimeKind } from '../types/document';
import { runtimeLabel } from '../utils/format';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  activityCount: number;
  runtime: RuntimeKind;
}

const PRIMARY_ITEMS: { id: NavSection; label: string; icon: typeof Home }[] = [
  { id: 'inicio', label: 'Inicio', icon: Home },
  { id: 'word-to-pdf', label: 'Word a PDF', icon: FileOutput },
  { id: 'pdf-to-word', label: 'PDF a Word', icon: FileText },
  { id: 'pdf-tools', label: 'Herramientas PDF', icon: Layers },
  { id: 'activity', label: 'Actividad reciente', icon: Clock },
];

const SECONDARY_ITEMS: { id: NavSection; label: string; icon: typeof ShieldCheck }[] = [
  { id: 'privacy', label: 'Privacidad y seguridad', icon: ShieldCheck },
  { id: 'settings', label: 'Configuración', icon: Settings },
];

export function Sidebar({ active, onSelect, activityCount, runtime }: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="Navegación principal">
      <div>
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Files size={17} strokeWidth={1.9} />
          </div>
          <div>
            <p className="brand-title">I Hate PDF</p>
            <p className="brand-subtitle">Document workspace</p>
          </div>
        </div>

        <nav className="nav-group">
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                <Icon size={16} strokeWidth={1.8} />
                <span>{item.label}</span>
                {item.id === 'activity' && activityCount > 0 && (
                  <span className="nav-badge">{activityCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="nav-divider" />

        <nav className="nav-group">
          {SECONDARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                <Icon size={16} strokeWidth={1.8} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="sidebar-footer">
        <div className="privacy-pill">
          <Lock size={14} strokeWidth={1.9} />
          <span>100% en tu dispositivo</span>
        </div>
        <div className="runtime-pill">{runtimeLabel(runtime)}</div>
      </div>
    </aside>
  );
}
