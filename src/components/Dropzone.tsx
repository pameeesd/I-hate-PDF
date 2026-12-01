import { useRef, useState } from 'react';
import { FolderOpen, Upload } from 'lucide-react';

interface DropzoneProps {
  accept: string;
  multiple?: boolean;
  title?: string;
  subtitle?: string;
  buttonLabel?: string;
  onFilesSelected: (files: File[]) => void;
}

export function Dropzone({
  accept,
  multiple = true,
  title = 'Arrastra tus documentos aquí',
  subtitle = 'O selecciona archivos desde tu computador',
  buttonLabel = 'Seleccionar archivos',
  onFilesSelected,
}: DropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFilesSelected(Array.from(fileList));
  };

  return (
    <div
      className={`dropzone ${isDragging ? 'dragging' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="dropzone-icon" aria-hidden="true">
        <Upload size={20} strokeWidth={1.8} />
      </div>
      <p className="dropzone-title">{title}</p>
      <p className="dropzone-subtitle">{subtitle}</p>
      <button
        type="button"
        className="btn-primary"
        onClick={(e) => {
          e.stopPropagation();
          inputRef.current?.click();
        }}
      >
        <FolderOpen size={15} strokeWidth={1.8} />
        <span>{buttonLabel}</span>
      </button>
    </div>
  );
}
