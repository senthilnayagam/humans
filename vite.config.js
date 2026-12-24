import { defineConfig } from 'vite';
import characters from './tools/characters/serve.js';
// relative base so the build works at https://<user>.github.io/humans/
export default defineConfig({ base: './', plugins: [characters()], worker: { format: 'es' }, build: { chunkSizeWarningLimit: 1500 } });
