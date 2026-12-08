import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { QueuedDocument } from '../types/document';
import { DocumentQueue } from './DocumentQueue';

const PDF = 'application/pdf';
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function done(outputMime: string): QueuedDocument {
  return {
    id: '1',
    name: 'informe',
    size: 3,
    extension: outputMime === PDF ? 'docx' : 'pdf',
    bytes: new Uint8Array([1, 2, 3]),
    status: 'done',
    outputBytes: new Uint8Array([4, 5, 6]),
    outputName: 'salida',
    outputMime,
  };
}

function render(item: QueuedDocument): string {
  return renderToStaticMarkup(
    <DocumentQueue
      title="Cola"
      items={[item]}
      onConvert={() => {}}
      onConvertAll={() => {}}
      onDownload={() => {}}
      onPreview={() => {}}
      onRemove={() => {}}
      onClear={() => {}}
    />
  );
}

describe('cola de documentos', () => {
  it('ofrece Ver cuando el resultado es un PDF', () => {
    expect(render(done(PDF))).toContain('>Ver<');
  });

  it('no ofrece Ver cuando el resultado es un Word', () => {
    expect(render(done(WORD))).not.toContain('>Ver<');
  });

  it('no ofrece Ver mientras no haya resultado', () => {
    expect(render({ ...done(PDF), status: 'ready' })).not.toContain('>Ver<');
  });

  it('coloca Ver como acción secundaria antes de Guardar', () => {
    const html = render(done(PDF));

    expect(html).toMatch(/class="btn-secondary"><svg[^>]*lucide-eye[\s\S]*?<span>Ver<\/span>/);
    expect(html.indexOf('>Ver<')).toBeLessThan(html.indexOf('>Guardar<'));
  });
});
