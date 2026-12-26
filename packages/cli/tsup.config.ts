import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/cli.ts'],
  format: ['esm'],
  target: 'node22',
  clean: true,
  noExternal: ['@requestbin/shared'],
  banner: { js: '#!/usr/bin/env node' },
});
