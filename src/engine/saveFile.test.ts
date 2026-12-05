import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import capabilities from '../../src-tauri/capabilities/default.json?raw';
import { saveBytesAsFile, saveWithStatus } from './documentEngine';

// El diálogo y el disco solo existen dentro de Tauri, así que aquí se sustituyen.
const dialog = vi.hoisted(() => ({ save: vi.fn() }));
const fs = vi.hoisted(() => ({ writeFile: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => dialog);
vi.mock('@tauri-apps/plugin-fs', () => fs);

const bytes = new Uint8Array([1, 2, 3]);

describe('guardar archivos en la app de escritorio', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    dialog.save.mockReset().mockResolvedValue('C:/salida.pdf');
    fs.writeFile.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('tiene permiso para escribir el archivo elegido', () => {
    expect(JSON.parse(capabilities).permissions).toContain('fs:allow-write-file');
  });

  it('informa del error si el archivo no se puede escribir', async () => {
    fs.writeFile.mockRejectedValue('fs.write_file not allowed');

    await expect(saveBytesAsFile(bytes, 'salida.pdf', 'application/pdf')).rejects.toThrow(
      'No se pudo guardar el archivo: fs.write_file not allowed'
    );
  });

  it('no anuncia éxito si se cancela el diálogo', async () => {
    dialog.save.mockResolvedValue(null);

    const message = await saveWithStatus(bytes, 'salida.pdf', 'application/pdf', 'Guardado.');

    expect(message).toBe('Guardado cancelado: no se escribió ningún archivo.');
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('anuncia éxito cuando el archivo se escribe', async () => {
    const message = await saveWithStatus(bytes, 'salida.pdf', 'application/pdf', 'Guardado.');

    expect(message).toBe('Guardado.');
    expect(fs.writeFile).toHaveBeenCalledWith('C:/salida.pdf', bytes);
  });
});
