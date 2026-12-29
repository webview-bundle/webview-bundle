import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/api/index.ts', './src/server/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22.12',
  dts: true,
  clean: true,
});

export { config as default };
