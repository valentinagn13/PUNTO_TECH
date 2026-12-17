import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
    // Una sola BD en memoria compartida: los archivos de prueba corren en serie.
    fileParallelism: false,
  },
});
