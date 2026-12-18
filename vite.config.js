import { defineConfig } from 'vite';

// Relative base so the build works under https://<user>.github.io/<repo>/ without naming the repo.
export default defineConfig({
  base: './',
  // Comunica is most of the 2.5 MB bundle (620 kB gzipped).
  build: { target: 'es2022', chunkSizeWarningLimit: 3000 },
  define: { global: 'globalThis' },
});
