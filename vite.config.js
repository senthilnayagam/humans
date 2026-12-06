import { defineConfig } from 'vite';
// relative base so the build works at https://<user>.github.io/humans/
export default defineConfig({ base: './', worker: { format: 'es' }, build: { chunkSizeWarningLimit: 1500 } });
