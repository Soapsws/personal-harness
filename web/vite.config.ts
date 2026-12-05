import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ root: 'web', plugins: [react()], build: { outDir: 'dist', emptyOutDir: true },
  server: { host: '127.0.0.1', proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true,
    changeOrigin: true, configure(proxy) { proxy.on('proxyReq', req => req.setHeader('origin', 'http://127.0.0.1:8787'));
      proxy.on('proxyReqWs', req => req.setHeader('origin', 'http://127.0.0.1:8787')); } } } } });
