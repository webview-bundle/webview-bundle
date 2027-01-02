# Changelog

## v0.4.0

This release includes packages: [`@wvb/deno`](https://jsr.io/@wvb/deno@0.4.0)

Changes

- feat: support signature algorithm `ml-dsa-*` (PQC) (#333) (640e15a)
- feat!: compression mode, respond http body with streaming (#327) (2b9b2ce)
- ci: release with prp instead of xtask (#297) (db00919)
- ci: track native binary size against the latest release (#298) (68fb196)
- update dependencies: wvb@0.4.0

## deno v0.3.0

This release includes packages: [`@wvb/deno`](https://jsr.io/@wvb/deno@0.3.0)

- feat(deno): extract builtin bundles cache at bootstrap (#266) (87a4604)
- feat(remote): update remote new model (#252) (6ad819d)
- feat(deno): merge single deno package `@wvb/deno-desktop` -> `@wvb/deno/desktop` (#250) (69809f5)
- refactor: update comments for reference documents (#239) (df5bd70)
- feat(all): renew all update model (#236) (2cdde63)
- feat(deno,deno-desktop): renaming interfaces, auto typegen with specta (#227) (d0ed365)
- fix: remove `hickory_dns` field in `HttpOptions` (#224) (76b4cbf)
- feat: verify data checksums on read and bundles on load (#215) (76508f8)
- feat: add protocol resolver options (#214) (5d93c7f)
- feat: unify error codes across bindings (#212) (a4754f8)
- refactor(xtask): move package config to root xtask.config.ts (#207) (1b3f0ab)
- chore: update justfile (#205) (262b4d9)
- feat(deno): add @wvb/deno and @wvb/deno-desktop (#187) (3c38d6c)
- update dependencies: wvb@0.3.0
