# Playground

Runs the webviews, remotes and native apps of this repository together, and tests them with
[e2e](https://e2e.com).

| Directory   | Contents                                                                       |
|-------------|--------------------------------------------------------------------------------|
| `webview`   | Webviews. `<name>/versions/<version>` becomes version `<version>` of `<name>`. |
| `remote`    | Remotes, which can be provisioned and cleaned up.                              |
| `native`    | Native apps, which ship the deployed webviews as builtin bundles.              |
| `e2e-tests` | Test scenarios, shared by every native app.                                    |
| `tools`     | Code shared by the packages above.                                             |

## Usage

```sh
# Every combination of the remotes and native apps
just playground run

# Only the given ones. Both options can be repeated.
just playground run --remote local
just playground run --remote local --native electron --native ios

# Keep the remote, to run single steps afterwards.
just playground run --remote local --native ios --keep
just playground test --native ios
just playground cleanup
```

`--remote` and `--native` are directory names in `remote` and `native`. Without them:

- `run` and `provision` use every remote, **including the cloud ones, which create real resources**.
  In CI they only use `local`.
- The steps after `provision` use the remotes that are provisioned. `builtin`, `build-native` and
  `test` need `--remote` if there are several, as an app is built for one remote.
- Every native app is used, except `ios` outside macOS.

A failed combination does not stop the others, and a remote is cleaned up even if a step fails.
Test reports are written to `e2e-tests/.e2e/<remote>-<native>`.

| Step           | Package script            | Packages                     |
|----------------|---------------------------|------------------------------|
| `build`        | `build`                   | remote (if defined), webview |
| `provision`    | `provision`               | remote                       |
| `pack`         | `wvb:pack`                | webview                      |
| `upload`       | `wvb:upload`              | webview                      |
| `deploy`       | `wvb:deploy`              | webview, the first version   |
| `builtin`      | `wvb:builtin`             | native                       |
| `build-native` | `build`                   | native                       |
| `test`         | `test`                    | e2e-tests                    |
| `cleanup`      | `cleanup`                 | remote                       |

`provision` writes `.outputs.json` into the remote package, which the later steps read.

## Requirements

- `electron`: `just build`
- `tauri`: `just build`, and the
  [Tauri system dependencies](https://v2.tauri.app/start/prerequisites/)
- `android`: `just build`, `yarn workspace wvb-ffi run build-android`, and an emulator
- `ios`: `just build`, `yarn workspace wvb-ffi run build-apple`, and a simulator

## Tauri

`e2e` has no engine for Tauri, so `e2e-tests/engines/tauri.ts` drives the app over WebDriver. The app
always embeds the server, [`tauri-plugin-wdio-webdriver`](https://crates.io/crates/tauri-plugin-wdio-webdriver),
so never distribute it. The engine supports what the tests use: reading the page, tapping, restarting
and screenshots.

On Linux, the video playback tests are skipped for Tauri, as WebKitGTK needs a GStreamer H.264 decoder.

## CI

`.github/workflows/playground.yaml` runs the tests with the `local` remote on every push to `main`. It
does not run on pull requests: start it by hand for a branch, or run the tests locally.

```sh
gh workflow run playground.yaml --ref <branch>
```

## Cloud remotes

These create real resources, which may cost money. CI only uses `local`.

| Remote                     | Requirements                                                     |
|----------------------------|------------------------------------------------------------------|
| `aws-with-cdk`             | AWS credentials, and `cdk bootstrap` in `us-east-1`              |
| `aws-with-pulumi`          | AWS credentials, and the Pulumi CLI logged in                    |
| `cloudflare-with-wrangler` | Cloudflare variables in `.env`                                   |
| `cloudflare-with-pulumi`   | Cloudflare variables in `.env`, and the Pulumi CLI logged in     |

Copy `.env.example` to `.env` and fill it in. `just playground` loads it:

```sh
just playground run --remote cloudflare-with-wrangler
```

Resource names end with a random suffix kept in `playground/.stage`. Set `PLAYGROUND_STAGE` to
choose it. Lambda@Edge replicas can only be deleted some hours after their distribution, so
`cleanup` of an AWS remote may have to be run again later.
