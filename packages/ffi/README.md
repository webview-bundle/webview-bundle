# wvb-ffi

UniFFI bindings for `wvb`, projected into Kotlin (Android) and Swift (Apple).

The SDKs in [`packages/android`](../android) and [`packages/ios`](../ios) use the build output in
`dist/` in place, so rebuild it after changing the Rust code:

```sh
yarn workspace wvb-ffi run build-android
yarn workspace wvb-ffi run build-apple
```
