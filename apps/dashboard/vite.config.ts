import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { outDir: '../shopdesk/public', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': process.env.SHOPDESK_URL ?? 'http://localhost:3030' } },
});
