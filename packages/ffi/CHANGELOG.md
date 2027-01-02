# Changelog

## v0.4.0

Changes

- chore(deps): bump the npm_and_yarn group across 1 directory with 4 updates (#329) (a3f1e7f)
- feat: support signature algorithm `ml-dsa-*` (PQC) (#333) (640e15a)
- feat!: compression mode, respond http body with streaming (#327) (2b9b2ce)
- chore(deps): bump pacote from 21.3.1 to 21.5.3 in the npm_and_yarn group across 1 directory (#311) (1476ba5)
- chore(deps): bump the npm_and_yarn group across 2 directories with 15 updates (#308) (60c5340)
- ci(ffi): pin appium drivers to versions compatible with appium 3 (#301) (0d8fc94)
- chore(deps): upgrade vitest to v5 (#286) (dd66b7e)
- update dependencies: wvb@0.4.0

## ffi v0.3.0

This release includes packages: 

- chore: set msrv (#269) (d7a77cc)
- fix(core): returns `None` when update returns 204 no contents (#268) (cf8b48f)
- feat(ffi): rustls platform verifier for android (#263) (f62e1f4)
- feat(remote): update remote new model (#252) (6ad819d)
- chore(ffi): update testapp min target to 15.0 (#246) (d3f64c0)
- refactor: update comments for reference documents (#239) (df5bd70)
- feat(all): renew all update model (#236) (2cdde63)
- fix: remove `hickory_dns` field in `HttpOptions` (#224) (76b4cbf)
- feat(ffi): Unify into a single BundleSourceConfig (#220) (b62b91c)
- feat: verify data checksums on read and bundles on load (#215) (76508f8)
- feat: add protocol resolver options (#214) (5d93c7f)
- feat: unify error codes across bindings (#212) (a4754f8)
- refactor(ffi): improve android e2e tests (#211) (ef225a5)
- refactor(xtask): move package config to root xtask.config.ts (#207) (1b3f0ab)
- fix(ffi): align e2e testTimeout with in-test waits (#208) (e7c4d74)
- feat(bridge,electron,tauri): remove legacy invokes to unify in `@wvb/bridge` and add `BridgeError` (#178) (f3735bb)
- feat: update node.js, ffi, tauri api (#155) (a1bf387)
- feat: safe bundle update with separating download/install step and remove unused remote bundles after install (#152) (39020e6)
- fix(ffi): fix missing xcframework asset (#147) (9a8f99e)
- feat: update xtask release commands which supports ffi (#141) (e0bfd59)
- feat(ffi): add ffi package for Android/iOS bindings (#139) (c41b723)
- update dependencies: wvb@0.3.0
