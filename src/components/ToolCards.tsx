import { ArrowRight, FileOutput, FileText, Layers } from 'lucide-react';
import type { NavSection } from '../types/document';

interface ToolCardsProps {
  onNavigate: (section: NavSection) => void;
}

export function ToolCards({ onNavigate }: ToolCardsProps) {
  const cards: {
    id: NavSection;
    title: string;
    desc: string;
    icon: typeof FileOutput;
  }[] = [
    {
      id: 'word-to-pdf',
      title: 'Word a PDF',
      desc: 'Convertir documentos',
      icon: FileOutput,
    },
    {
      id: 'pdf-to-word',
      title: 'PDF a Word',
      desc: 'Editar documentos',
      icon: FileText,
    },
    {
      id: 'pdf-tools',
      title: 'Herramientas PDF',
      desc: 'Unir, dividir y extraer texto',
      icon: Layers,
    },
  ];

  return (
    <div className="cards-grid">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <button
            key={card.id}
            type="button"
            className="tool-card"
            onClick={() => onNavigate(card.id)}
          >
            <div className="tool-card-left">
              <div className="tool-card-icon">
                <Icon size={17} strokeWidth={1.8} />
              </div>
              <div>
                <p className="tool-card-title">{card.title}</p>
                <p className="tool-card-desc">{card.desc}</p>
              </div>
            </div>
            <ArrowRight size={15} color="#777777" />
          </button>
        );
      })}
    </div>
  );
}
