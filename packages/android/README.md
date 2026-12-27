# wvb-android

Android Kotlin package for WebviewBundle.

## Install

```kotlin
dependencies {
    implementation("dev.wvb:webview-bundle-android:0.3.0")
}
```

Snapshots are in the Maven Central snapshot repository, which removes them after a while. Pin the
exact version, which names the commit it was built from:

```kotlin
repositories {
    maven("https://central.sonatype.com/repository/maven-snapshots/") {
        content { includeGroup("dev.wvb") }
    }
}
dependencies {
    implementation("dev.wvb:webview-bundle-android:0.3.0-<sha>-<yyyymmdd>-SNAPSHOT")
}
```

## FFI

The native FFI module is built in [`packages/ffi`](https://github.com/webview-bundle/webview-bundle/tree/main/packages/ffi), and `lib/build.gradle.kts` uses its
output in `packages/ffi/dist/android` in place: the Kotlin bindings in `kotlin/` and the JNI
libraries in `jniLibs/`.

Build it first, and again whenever the Rust code changes:

```sh
yarn workspace wvb-ffi run build-android
yarn workspace wvb-android run test
```

## License

MIT License
