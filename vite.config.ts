import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5103,
    strictPort: true,
    host: true,
    allowedHosts: true,
    proxy: { '/token': 'http://localhost:5113', '/api': 'http://localhost:5113' },
  },
});
