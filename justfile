_default:
    just --list -u

alias t := test
alias f := format
alias l := lint
alias b := build
alias x := xtask
alias tsc := typecheck

# Setup development environment
setup:
    # Setup Node.js environment
    corepack enable
    corepack prepare --activate
    yarn
    yarn lefthook install

    # Run build
    just build

# Setup ffi development environment
setup-ffi:
    # Add rust toolchain for android
    rustup target add \
        aarch64-linux-android \
        armv7-linux-androideabi \
        x86_64-linux-android \
        i686-linux-android

    # Add rust toolchain for apple
    rustup target add \
        aarch64-apple-ios \
        aarch64-apple-ios-sim \
        x86_64-apple-ios \
        aarch64-apple-darwin \
        x86_64-apple-darwin

    # Install cargo ndk from cargo-binstall
    # You may install carg-binstall first:
    # https://github.com/cargo-bins/cargo-binstall
    cargo binstall cargo-ndk -y

# Test all files
test: test-rs test-js test-mobile test-deno

# Test Rust files
test-rs:
    cargo test --workspace --no-fail-fast --all-features

# Test JS files
test-js: build-napi build-js
    yarn vitest run --config vitest.workspace.ts

# Test Android and iOS SDKs
test-mobile: build-ffi
    yarn workspace wvb-android run test
    yarn workspace wvb-ios run test

# Test deno files
[working-directory: 'packages/deno']
test-deno: build-deno
    deno task test

# Format all files
format: format-rs format-js format-toml

# Format Rust files
format-rs:
    cargo fmt --all

# Format JS files via biome
format-js:
    yarn biome format --write

# Format TOML files via taplo
format-toml:
    yarn taplo format $(git ls-files '**/Cargo.toml' 'Cargo.toml' '**/uniffi*.toml' '.cargo/*.toml')

# Lint all files
lint: lint-rs lint-js

# Lint JS files via biome
lint-js:
    yarn biome check

# Lint Rust files via Clippy
lint-rs:
    cargo clippy --workspace

typecheck: typecheck-js typecheck-deno

# Typecheck
typecheck-js:
    yarn workspaces foreach -Apt run typecheck

# Typecheck deno files
[working-directory: 'packages/deno']
typecheck-deno:
    deno task check

# Build as release mode
build: build-rs build-napi build-js build-ffi build-deno

# Build NAPI modules
build-napi:
    yarn workspaces foreach -Apt --include='@wvb/*' run build-napi

# Build Rust workspaces
build-rs:
    cargo build --workspace --release --exclude=wvb-ffi --exclude=wvb-deno

# Build JS packages
build-js:
    yarn workspaces foreach -Ap --topological-dev --include='@wvb/*' run build

# Build FFI packages
build-ffi:
    yarn workspace wvb-ffi run build

# Build Deno crate
build-deno:
    cargo build -p wvb-deno --release

# Run xtask
xtask *ARGS:
    node ./xtask/cli.ts {{ ARGS }}

# Run playground
playground *ARGS:
    node --env-file-if-exists=playground/.env ./xtask/cli.ts playground {{ ARGS }}
