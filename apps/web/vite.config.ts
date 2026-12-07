import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

const apiProxyTarget = process.env.VITE_CACTOS_API_PROXY_TARGET?.trim();
const apiProxyOrigin = process.env.VITE_CACTOS_API_PROXY_ORIGIN?.trim();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: apiProxyTarget
    ? {
        proxy: {
          '/api': {
            target: apiProxyTarget,
            changeOrigin: true,
            secure: true,
            configure: (proxy) => {
              // O proxy é usado apenas no desenvolvimento local. O backend de staging
              // aceita mutações autenticadas somente da origem oficial da landing.
              proxy.on('proxyReq', (proxyRequest, request) => {
                if (
                  apiProxyOrigin &&
                  /^https?:\/\/localhost(?::\d+)?$/.test(request.headers.origin ?? '')
                ) {
                  proxyRequest.setHeader('origin', apiProxyOrigin);
                }
              });
            },
          },
        },
      }
    : undefined,
});
