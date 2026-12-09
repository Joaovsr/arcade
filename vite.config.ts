import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createOpenAiProxyPlugin } from './server/openaiProxy';

export default defineConfig({
  plugins: [react(), createOpenAiProxyPlugin()],
});
