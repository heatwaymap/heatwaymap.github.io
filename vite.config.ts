import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// One self-contained HTML file, so the prototype opens with a double-click.
export default defineConfig({ plugins: [viteSingleFile()], assetsInclude: ['**/*.bin'], worker: { format: 'iife' } /* module workers cannot start from a file:// page */, build: { target: 'es2022', chunkSizeWarningLimit: 5000 } });
