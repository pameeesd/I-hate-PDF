import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatBytes } from '../utils/format';
import { PdfPreviewDialog, afterDialogClosed } from './PdfPreviewDialog';

describe('cierre del diálogo por el navegador', () => {
  it('si se cierra sin estar guardando, avisa al panel para quitarlo', () => {
    expect(afterDialogClosed({ locked: false, open: false })).toBe('close');
  });

  it('si se cierra mientras guarda, lo vuelve a abrir', () => {
    expect(afterDialogClosed({ locked: true, open: false })).toBe('reopen');
  });

  it('si el diálogo sigue abierto, no hace nada', () => {
    expect(afterDialogClosed({ locked: false, open: true })).toBe('ignore');
    expect(afterDialogClosed({ locked: true, open: true })).toBe('ignore');
  });
});

describe('panel de vista previa', () => {
  it('muestra nombre, tamaño y las dos acciones', () => {
    const html = renderToStaticMarkup(
      <PdfPreviewDialog
        preview={{ fileName: 'a.pdf', bytes: new Uint8Array(2048), savedMessage: 'ok' }}
        onClose={() => {}}
        onSaved={() => {}}
      />
    );
    expect(html).toContain('a.pdf');
    expect(html).toContain(formatBytes(2048));
    expect(html).toContain('Preparando vista previa');
    expect(html).toContain('Cerrar');
    expect(html).toContain('Guardar PDF');
  });
});
