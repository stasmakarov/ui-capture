import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
<<<<<<< HEAD
    include: ['shared/**/*.test.ts', 'tools/**/*.test.ts', 'lesson-schema/**/*.test.ts', 'desktop/**/*.test.ts', 'player/**/*.test.ts'],
=======
    include: ['shared/**/*.test.ts', 'tools/**/*.test.ts', 'lesson-schema/**/*.test.ts', 'desktop/**/*.test.ts', 'player/**/*.test.ts'],
>>>>>>> origin/main
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
})
