import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => {
  const nodeEnv = (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.NODE_ENV;
  // Evita que NODE_ENV=development/test faça um bundle adquirir o bypass de
  // autenticação destinado somente ao servidor Vite local.
  if (command === 'build' && nodeEnv && nodeEnv !== 'production') {
    throw new Error('Build da Cactos IDE exige NODE_ENV=production ou variável não definida.');
  }

  return {
    plugins: [react()],
    define: {
      // Bundles exigem conta independentemente de --mode e VITE_REQUIRE_*.
      __CACTOS_BUILD__: JSON.stringify(command === 'build'),
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
    },
  };
});
