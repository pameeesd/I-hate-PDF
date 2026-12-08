import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';

const host = process.env.TAURI_DEV_HOST;

/** Incluye en la app las fuentes estándar de pdf.js (y sus licencias) para no pedirlas a internet. */
function pdfjsStandardFonts(): Plugin {
  const dir = new URL('./node_modules/pdfjs-dist/standard_fonts/', import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, dir));

  return {
    name: 'pdfjs-standard-fonts',
    configureServer(server) {
      server.middlewares.use('/standard_fonts', (req, res, next) => {
        // Solo se sirven nombres que existen en la carpeta, nunca rutas arbitrarias.
        const name = readdirSync(dir).find((file) => `/${file}` === req.url?.split('?')[0]);
        if (!name) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(read(name));
      });
    },
    generateBundle() {
      for (const name of readdirSync(dir)) {
        this.emitFile({ type: 'asset', fileName: `standard_fonts/${name}`, source: read(name) });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), wasm(), pdfjsStandardFonts()],
  clearScreen: false,
  build: {
    target: 'esnext',
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**', '**/crates/**', '**/target/**'],
    },
  },
  optimizeDeps: {
    exclude: ['ihatepdf-wasm'],
  },
  test: {
    environment: 'node',
    globals: true,
  },
});
