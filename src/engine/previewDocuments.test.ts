import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatBytes } from '../utils/format';
import {
  buildConvertedPreview,
  buildMergePreview,
  buildSplitPreview,
  createPreviewSaver,
  type PreviewDocument,
} from './previewDocuments';

// El diálogo y el disco solo existen dentro de Tauri, así que aquí se sustituyen.
const dialog = vi.hoisted(() => ({ save: vi.fn() }));
const fs = vi.hoisted(() => ({ writeFile: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => dialog);
vi.mock('@tauri-apps/plugin-fs', () => fs);

const sample: PreviewDocument = {
  fileName: 'salida.pdf',
  bytes: new Uint8Array([1, 2, 3]),
  savedMessage: 'Guardado.',
};

async function pdfWithPages(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage();
  return doc.save();
}

beforeEach(() => {
  dialog.save.mockReset().mockResolvedValue('C:/salida.pdf');
  fs.writeFile.mockReset().mockResolvedValue(undefined);
});

// Sin __TAURI_INTERNALS__ se genera con el motor del navegador.
describe('generar la vista previa sin guardar', () => {
  it('unir genera el documento sin escribir ningún archivo', async () => {
    const { preview } = await buildMergePreview([await pdfWithPages(1), await pdfWithPages(2)]);

    expect(preview.fileName).toBe('2_documentos_unidos.pdf');
    expect((await PDFDocument.load(preview.bytes)).getPageCount()).toBe(3);
    expect(preview.savedMessage).toBe(
      `PDF unido guardado correctamente (${formatBytes(preview.bytes.byteLength)}).`
    );
    expect(dialog.save).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('dividir conserva solo las páginas pedidas sin guardar', async () => {
    const { preview } = await buildSplitPreview('informe.pdf', await pdfWithPages(4), '2-3');

    expect(preview.fileName).toBe('informe_paginas.pdf');
    expect((await PDFDocument.load(preview.bytes)).getPageCount()).toBe(2);
    expect(preview.savedMessage).toBe(
      `Archivo dividido guardado correctamente (${formatBytes(preview.bytes.byteLength)}).`
    );
    expect(dialog.save).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});

describe('vista previa de un documento convertido', () => {
  it('conserva el resultado y anuncia el tamaño al guardarlo', () => {
    const bytes = new Uint8Array(2048);

    expect(buildConvertedPreview('carta.pdf', bytes)).toEqual({
      fileName: 'carta.pdf',
      bytes,
      savedMessage: `PDF guardado correctamente (${formatBytes(2048)}).`,
    });
  });
});

describe('guardar la vista previa en la app de escritorio', () => {
  beforeEach(() => vi.stubGlobal('window', { __TAURI_INTERNALS__: {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('un doble clic guarda una sola vez', async () => {
    const save = createPreviewSaver(sample);

    await Promise.all([save(), save()]);

    expect(dialog.save).toHaveBeenCalledTimes(1);
    expect(fs.writeFile).toHaveBeenCalledTimes(1);
    expect(fs.writeFile).toHaveBeenCalledWith('C:/salida.pdf', sample.bytes);
  });

  it('al cancelar el diálogo permite reintentar', async () => {
    dialog.save.mockResolvedValueOnce(null);
    const save = createPreviewSaver(sample);

    expect(await save()).toEqual({
      saved: false,
      message: 'Guardado cancelado: no se escribió ningún archivo.',
    });
    expect(await save()).toEqual({ saved: true, message: sample.savedMessage });
  });

  it('devuelve el motivo si no se puede escribir', async () => {
    fs.writeFile.mockRejectedValueOnce('disco lleno');

    expect(await createPreviewSaver(sample)()).toEqual({
      saved: false,
      message: 'No se pudo guardar el archivo: disco lleno',
    });
  });
});
