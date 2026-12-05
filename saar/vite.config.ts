import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';

const sdkDistEntry = path.resolve(__dirname, 'node_modules/@project-yantra/yantra-sdk/dist/index.js');
const sdkSrcEntry = path.resolve(__dirname, 'node_modules/@project-yantra/yantra-sdk/src/index.ts');
const resolvedSdkEntry = fs.existsSync(sdkDistEntry) ? sdkDistEntry : sdkSrcEntry;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@project-yantra/yantra-sdk': resolvedSdkEntry,
    },
  },
  server: {
    port: 5173
  },
  build: {
    outDir: 'dist'
  }
});
