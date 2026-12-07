/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/kbpp-analysis/',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
