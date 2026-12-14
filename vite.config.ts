import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { createOpenAiProxyPlugin } from './server/openaiProxy';
import { createRemoteRelayPlugin } from './server/remoteRelay';

export default defineConfig({
  plugins: [react(), createOpenAiProxyPlugin(), createRemoteRelayPlugin()],
  server: {
    host: true,
  },
  preview: {
    host: true,
  },
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.worktrees/**'],
  },
});
