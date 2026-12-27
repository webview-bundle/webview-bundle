# Release process

Releases are made with [prp](https://github.com/seokju-na/prp) and the
[`release` workflow](../.github/workflows/release.yaml). Packages are configured in
[`.prp/config.toml`](../.prp/config.toml).

```mermaid
stateDiagram-v2
    state "Changes on main" as Main
    state "Release pull request" as ReleasePR
    state "Published" as Published
    state "Snapshot published" as SnapshotPublished

    state "release workflow (push)" as Release {
        state "build native targets" as ReleaseBuild
        state "yarn prp release" as PrpRelease
        state "publish-android" as ReleaseAndroid
        state "mirror-ios" as ReleaseIos
        state ReleaseFork <<fork>>
        state ReleaseJoin <<join>>

        [*] --> ReleaseBuild
        ReleaseBuild --> PrpRelease
        PrpRelease --> ReleaseFork
        ReleaseFork --> ReleaseAndroid
        ReleaseFork --> ReleaseIos
        ReleaseAndroid --> ReleaseJoin
        ReleaseIos --> ReleaseJoin
        ReleaseJoin --> [*]
    }

    state "release workflow (manual)" as Snapshot {
        state "build native targets" as SnapshotBuild
        state "yarn prp snapshot" as PrpSnapshot
        state "publish-android" as SnapshotAndroid
        state "mirror-ios" as SnapshotIos
        state SnapshotFork <<fork>>
        state SnapshotJoin <<join>>

        [*] --> SnapshotBuild
        SnapshotBuild --> PrpSnapshot
        PrpSnapshot --> SnapshotFork
        SnapshotFork --> SnapshotAndroid
        SnapshotFork --> SnapshotIos
        SnapshotAndroid --> SnapshotJoin
        SnapshotIos --> SnapshotJoin
        SnapshotJoin --> [*]
    }

    [*] --> Main
    Main --> ReleasePR: yarn prp prepare
    ReleasePR --> Release: merge
    Release --> Published
    Main --> Snapshot: run workflow
    Snapshot --> SnapshotPublished
```

## Release

1. On an up-to-date `main`, run `GITHUB_TOKEN=$(gh auth token) yarn prp prepare` and choose the
   versions. It opens a pull request with the version bumps, the changelogs and a release file.
2. Merge the pull request. The workflow finds the added release file, builds the native targets and
   runs `yarn prp release`, which publishes the packages and creates the tags and GitHub releases.
3. Approve the staged npm packages on [npmjs.com](https://www.npmjs.com).

If a job fails, re-run it. Whatever is already published is skipped.

## Snapshot

Run the `release` workflow manually to try out changes before a release. `yarn prp snapshot`
publishes every package as `<version>-snapshot-<sha>-<yyyymmdd>`, without a commit or a pull request.

## Mobile SDKs

`ffi`, `android` and `ios` always share one version. Once `prp` has published the native libraries to
a GitHub release, the workflow publishes the SDKs built on them:

| | Published to | Release | Snapshot |
|---|---|---|---|
| `publish-android` | Maven Central | `<version>` | `<version>-<sha>-<yyyymmdd>-SNAPSHOT` |
| `mirror-ios` | Tag on [webview-bundle-ios](https://github.com/webview-bundle/webview-bundle-ios) | `v<version>` | `v<version>-snapshot-<sha>-<yyyymmdd>` |

`webview-bundle-ios` is generated from `packages/ios`. Do not commit to it by hand.
