// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

//! The shaders are ImmersiveMapCore's (crates/map-shaders), the one copy the
//! web and the native renderer read. This writes them into
//! packages/immersive-map/src at the paths the TypeScript imports them by,
//! where git ignores them, the way `npm run build:wasm` writes src/wasm:
//!   cargo run -p shader-sync              (npm run shaders)
//!   cargo run -p shader-sync -- --force   (the same, discarding edits made here)
//!   cargo run -p shader-sync -- --check   (part of npm run check:shaders)
//!
//! The core comes at the commit Cargo.toml pins, or from a local checkout
//! where a `[patch]` names one, so a shader is changed in the core and
//! brought here by running this again.
//!
//! Git does not keep the copies, so an edit made to one here would be lost
//! for good if it were written over. The sync notes what it wrote
//! (`.shaders-synced` at the repository's root, a hash of each file), and
//! replaces or removes only a copy that is still what it wrote. A copy
//! changed here, or a `.wgsl` it never wrote, stops it before it writes
//! anything: the change goes to the core, or `--force` discards it.
//!
//! `--check` changes nothing: it fails on a copy that is missing, differs
//! from the core's or has no source there.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

fn walk(dir: &Path, files: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            walk(&path, files)?;
        } else if path.extension().is_some_and(|extension| extension == "wgsl") {
            files.push(path);
        }
    }
    Ok(())
}

/// A shader file's path under `root`, with `/` between its parts.
fn shader_path(root: &Path, file: &Path) -> String {
    file.strip_prefix(root).expect("under the root").components().map(|part| part.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

/// A file's 64-bit FNV-1a hash, the same on every machine and Rust version.
fn hash(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, byte| (hash ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3))
}

/// The hash of each copy the last sync wrote, by its path; none before the first.
fn read_synced(file: &Path) -> BTreeMap<String, u64> {
    let Ok(text) = fs::read_to_string(file) else { return BTreeMap::new() };
    text.lines().filter_map(|line| line.split_once(' ')).filter_map(|(hash, path)| Some((path.to_owned(), u64::from_str_radix(hash, 16).ok()?))).collect()
}

#[derive(PartialEq)]
enum Mode {
    Write,
    Force,
    Check,
}

fn main() -> ExitCode {
    let mode = match std::env::args().nth(1).as_deref() {
        None => Mode::Write,
        Some("--force") => Mode::Force,
        Some("--check") => Mode::Check,
        Some(other) => {
            eprintln!("unknown argument {other}: give --check, --force, or nothing to write the shaders");
            return ExitCode::FAILURE;
        }
    };
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let root = repository.join("packages/immersive-map/src");
    let synced_file = repository.join(".shaders-synced");
    let mut present = Vec::new();
    if let Err(error) = walk(&root, &mut present) {
        eprintln!("{}: {error}", root.display());
        return ExitCode::FAILURE;
    }
    // The copies no shader of the core has any more.
    let extra: Vec<PathBuf> = present.into_iter().filter(|file| map_shaders::source(&shader_path(&root, file)).is_none()).collect();
    let mut changed = Vec::new();
    for shader in map_shaders::SHADERS {
        let file = root.join(shader.path);
        if fs::read(&file).ok().as_deref() != Some(shader.source.as_bytes()) {
            changed.push(shader.path);
        }
    }

    if mode == Mode::Check {
        if changed.is_empty() && extra.is_empty() {
            println!("the {} shaders match ImmersiveMapCore's", map_shaders::SHADERS.len());
            return ExitCode::SUCCESS;
        }
        for path in &changed {
            eprintln!("differs or is missing: {path}");
        }
        for file in &extra {
            eprintln!("not a shader of the core: {}", shader_path(&root, file));
        }
        eprintln!("The shaders come from ImmersiveMapCore (crates/map-shaders). Change a shader there, with a [patch] in Cargo.toml naming your checkout, then run `npm run shaders`.");
        return ExitCode::FAILURE;
    }

    // A copy that is not what the last sync wrote was changed here: it is
    // neither replaced nor removed unless asked, and then nothing is written.
    let synced = read_synced(&synced_file);
    let edited_here = |path: &str| fs::read(root.join(path)).is_ok_and(|bytes| synced.get(path) != Some(&hash(&bytes)));
    let mut kept: Vec<String> = changed.iter().filter(|path| edited_here(path)).map(|path| (*path).to_owned()).collect();
    kept.extend(extra.iter().map(|file| shader_path(&root, file)).filter(|path| edited_here(path)));
    if mode == Mode::Write && !kept.is_empty() {
        for path in &kept {
            eprintln!("changed here, not in the core: {path}");
        }
        eprintln!("Nothing was written: these copies are not what the last sync wrote, and git does not keep them. Make the change in ImmersiveMapCore (crates/map-shaders), with a [patch] in Cargo.toml naming your checkout, or run `npm run shaders -- --force` to discard it.");
        return ExitCode::FAILURE;
    }

    for path in &changed {
        let file = root.join(path);
        let written = fs::create_dir_all(file.parent().expect("a file has a directory")).and_then(|()| fs::write(&file, map_shaders::source(path).expect("a shader of the core")));
        if let Err(error) = written {
            eprintln!("{}: {error}", file.display());
            return ExitCode::FAILURE;
        }
    }
    for file in &extra {
        if let Err(error) = fs::remove_file(file) {
            eprintln!("{}: {error}", file.display());
            return ExitCode::FAILURE;
        }
    }
    let mut record = String::from("# The shaders crates/shader-sync wrote, a hash of each: it replaces only a copy that is still what it wrote.\n");
    for shader in map_shaders::SHADERS {
        record.push_str(&format!("{:016x} {}\n", hash(shader.source.as_bytes()), shader.path));
    }
    if let Err(error) = fs::write(&synced_file, record) {
        eprintln!("{}: {error}", synced_file.display());
        return ExitCode::FAILURE;
    }
    println!("{} shaders from ImmersiveMapCore: {} written, {} removed", map_shaders::SHADERS.len(), changed.len(), extra.len());
    if mode == Mode::Force && !kept.is_empty() {
        println!("discarded the changes made here to: {}", kept.join(", "));
    }
    ExitCode::SUCCESS
}
