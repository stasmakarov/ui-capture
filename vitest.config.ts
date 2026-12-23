import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      'shared/**/*.test.ts',
      'tools/**/*.test.ts',
      'lesson-schema/**/*.test.ts',
      'desktop/**/*.test.ts',
      'player/**/*.test.ts',
      'studio/**/*.test.ts',
      'studio/**/*.test.tsx',
      'extension/**/*.test.ts',
      'student-portal/**/*.test.ts',
      'student-portal/**/*.test.tsx',
    ],
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
})
