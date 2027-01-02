import fs from 'node:fs/promises';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    {
      // The same video again, for `wvb.config.ts` to store it with another compression.
      name: 'copy-video',
      async writeBundle({ dir }) {
        await fs.copyFile(path.join(dir!, 'video.mp4'), path.join(dir!, 'video.lz4.mp4'));
      },
    },
  ],
});
