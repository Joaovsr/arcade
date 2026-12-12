import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { createOpenAiProxyPlugin } from './server/openaiProxy';

export default defineConfig({
  plugins: [react(), createOpenAiProxyPlugin()],
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.worktrees/**'],
  },
});
