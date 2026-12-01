# I Hate PDF — Document workspace

Espacio de trabajo documental **100% Local-First y Zero-Upload** para convertir entre Word (`.docx`) y PDF, además de unir, dividir y extraer texto de documentos PDF directamente en tu dispositivo.

```text
 [ Código Base: React + TypeScript + Rust ]
                               │
         ┌─────────────────────┴─────────────────────┐
         ▼                                           ▼
[ Target Web (Wasm) ]                      [ Target Desktop (Tauri 2) ]
- Desplegado en Vercel / Cloudflare        - Compilado vía GitHub Actions
- Demo en vivo sin instalación             - Instalador .exe/.msi/.dmg en Releases
- Procesamiento 100% en navegador          - Acceso nativo al sistema de archivos
```

## Arquitectura

- **`crates/ihatepdf-core`**: Motor puro en Rust (`lopdf`, `zip`, `quick-xml`) sin dependencias externas (no requiere LibreOffice, Word ni Python en la máquina del usuario).
- **`crates/ihatepdf-wasm`**: Bindings `wasm-bindgen` para compilar el motor Rust a WebAssembly (`wasm-pack`) y ejecutarlo directamente en el navegador.
- **`src-tauri`**: Shell de escritorio **Tauri 2** que comparte directamente `ihatepdf-core` y usa diálogos nativos de guardado.
- **`src/`**: Interfaz minimalista en React + TypeScript (`#FFFFFF` / `#F7F7F7` / `#171717`, tipografía Inter, iconos Lucide).

## Privacidad por diseño

- **Cero subida de documentos**: ningún archivo abandona el dispositivo.
- **Actividad reciente solo con metadatos**: registra nombre de archivo, operación, tamaño y duración sin guardar copias ni contenido.

## Comandos locales

```bash
# Instalar dependencias frontend
npm install

# Ejecutar aplicación web en desarrollo
npm run dev

# Ejecutar tests unitarios frontend y verificación de tipos
npm run typecheck
npm test

# Compilar núcleo Rust a WebAssembly (requiere rustup + wasm-pack)
npm run build:wasm

# Ejecutar tests del motor Rust
cargo test -p ihatepdf-core

# Ejecutar app de escritorio Tauri 2 (requiere Rust)
npm run tauri dev
```
