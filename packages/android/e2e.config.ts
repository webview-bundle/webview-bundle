import path from 'node:path';
import { mobile } from '@e2e-dev/mobile';
import type { E2EConfig } from 'e2e';

export default {
  tests: ['e2e-tests/**/*.e2e.ts'],
  targets: [
    {
      name: 'android',
      engine: mobile({ platform: 'android' }),
      app: {
        bundleId: 'dev.wvb.android.testapp',
        appPath: path.join(
          import.meta.dirname,
          'testapp',
          'build',
          'outputs',
          'apk',
          'debug',
          'testapp-debug.apk'
        ),
      },
    },
  ],
} satisfies E2EConfig;
