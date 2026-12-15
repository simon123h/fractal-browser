import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

declare const process: { env: Record<string, string | undefined> } // set by the Pages workflow

// https://vite.dev/config/
export default defineConfig({
  // the Pages workflow serves the site below /<repository>/
  base: process.env.BASE_PATH ?? '/',
  plugins: [vue()],
  test: { include: ['tests/**/*.test.ts'] },
})
