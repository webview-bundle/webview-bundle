import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: ['./src/index.ts', './src/worker/index.ts', './src/pulumi/index.ts'],
    format: ['esm'],
    platform: 'node',
    target: 'node22.12',
    dts: true,
    attw: { enabled: 'ci-only', profile: 'esm-only', level: 'error' },
    clean: true,
    fixedExtension: true,
  },
  {
    entry: './assets/worker.ts',
    outDir: './dist/assets/',
    format: ['esm'],
    platform: 'neutral',
    target: 'es2022',
    minify: false,
    dts: false,
    fixedExtension: true,
    inputOptions: {
      experimental: {
        attachDebugInfo: 'none',
      },
    },
    deps: {
      alwaysBundle: [/.*/],
      neverBundle: [/^node:/],
      onlyBundle: false,
    },
  },
]);
