import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['shared/**/*.test.ts', 'tools/**/*.test.ts', 'lesson-schema/**/*.test.ts', 'desktop/**/*.test.ts', 'player/**/*.test.ts', 'studio/**/*.test.ts', 'studio/**/*.test.tsx'],
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
})
