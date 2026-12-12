import type { HeadersConfig } from '@wvb/config';
import type { Compression } from '@wvb/node';
import { Command, Option } from 'clipanion';
import { isNotNil } from 'es-toolkit';
import { isBoolean, makeValidator } from 'typanion';
import { pack } from '../api/pack.js';
import { resolveConfig, resolveOutFile } from '../config.js';
import { BaseCommand } from './base.js';

export class PackCommand extends BaseCommand {
  readonly name = 'pack';
  static paths = [['pack']];
  static usage = Command.Usage({
    description: 'Pack webview bundle archive.',
    examples: [
      ['A basic usage', '$0 pack ./dist'],
      ['Specify outfile path', '$0 pack ./dist --outfile ./out/app.wvb'],
      ['Ignore files with patterns', `$0 pack ./dist --ignore='*.txt' --ignore='node_modules/**'`],
      ['Set headers for files', `$0 pack ./dist --header '*.html' 'cache-control' 'max-age=3600'`],
      ['Set compression options', `$0 pack ./dist --compression '*.mp4' 'no'`],
    ],
  });

  readonly srcDir = Option.String({ name: 'SRC_DIR', required: false });
  readonly outFile = Option.String('--outfile,--out-file,-O', {
    description: `Output path for the Webview Bundle archive (relative to cwd, or absolute).
If not provided, defaults to ".wvb/<name>" where <name> comes from the "name" field in "package.json".
If extension is not set, will automatically append ".wvb" extension.`,
  });
  readonly ignores = Option.Array('--ignore', {
    description: 'Ignore patterns. Glob supported.',
  });
  readonly headers = Option.Array('--header,-H', {
    description: `Headers to set for each file.
For example, \`--header '*.html' 'cache-control' 'max-age=3600'\` will set \`cache-control: max-age=3600\` for all files with extension \`.html\`.`,
    arity: 3,
  });
  readonly compression = Option.Array('--compression', {
    description: `Compression options for each file.
By default, every file is compressed with lz4. Use this option to override the default.
For example \`--compression '*.mp4' 'no'\` will pack '*.mp4' file with no compression.
[Default: lz4]`,
    arity: 2,
    validator: validateCompressionConfig,
  });
  readonly write = Option.String('--write', true, {
    tolerateBoolean: true,
    validator: isBoolean(),
    description: `Writing files on disk.
Set this to \`false\` (or pass "--no-write") just for simulating operation.
[Default: true]`,
  });
  readonly overwrite = Option.String('--overwrite', {
    validator: isBoolean(),
    tolerateBoolean: true,
    description: 'Overwrite outfile if file is already exists. [Default: true]',
  });
  readonly configFile = Option.String('--config,-C', {
    description: 'Path to the config file.',
  });
  readonly cwd = Option.String('--cwd', {
    description: 'Set the working directory for resolving paths. [Default: process.cwd()]',
  });

  async run() {
    const config = await resolveConfig({
      root: this.cwd,
      configFile: this.configFile,
    });
    const srcDir = this.srcDir ?? config.pack?.srcDir ?? './dist';
    const outFile = this.outFile ?? resolveOutFile(config);
    if (outFile == null) {
      this.logger.error(
        'Out file is not specified. Set "pack.outFile" in the config file or pass "--outfile,--out-file,-O" as a CLI argument.'
      );
      return 1;
    }
    const overwrite = this.overwrite ?? config.pack?.overwrite ?? true;
    await pack({
      srcDir,
      outFile,
      ignores: [this.ignores, config.pack?.ignore].filter(isNotNil),
      headers: [
        config.pack?.headers,
        this.headers != null ? this.#intoHeaderConfig(this.headers) : undefined,
      ].filter(isNotNil),
      compression: [config.pack?.compression, this.compression].filter(isNotNil),
      write: this.write,
      overwrite,
      cwd: config.root,
      logLevel: this.logLevel,
      logger: this.logger,
    });
  }

  #intoHeaderConfig(headers: [string, string, string][]): HeadersConfig {
    const config: Record<string, [string, string][]> = {};
    for (const [pattern, key, value] of headers) {
      if (config[pattern] == null) {
        config[pattern] = [[key, value]];
      } else {
        config[pattern]!.push([key, value]);
      }
    }
    return config;
  }
}

const validateCompressionConfig = makeValidator<unknown, Array<[string, Compression]>>({
  test: (value, state): value is Array<[string, Compression]> => {
    for (const entry of value as [string, string][]) {
      if (!isCompression(entry[1])) {
        const prefix = state?.p ?? '.';
        state?.errors?.push(`${prefix}: Expected a valid compression (got ${entry[1]})`);
        return false;
      }
    }
    return true;
  },
});

const COMPRESSIONS = {
  no: true,
  lz4: true,
} as const satisfies Record<Compression, true>;

function isCompression(val: unknown): val is Compression {
  return typeof val === 'string' && Object.hasOwn(COMPRESSIONS, val);
}
