# Slop Remover

A native Rust desktop app for finding 3D-printing files, marking the ones you want to keep, and moving the rest to the system Trash. It uses egui/eframe for the interface; it does not use Electron or a browser.

## Run on macOS

Install the Rust toolchain from [rustup](https://rustup.rs/), then:

```sh
cargo run --release
```

The first run downloads and compiles dependencies. To build an executable without launching it, run `cargo build --release`; the binary is `target/release/slop-remover`. This project does not yet produce a signed or notarized macOS app bundle or DMG.

## Use

1. Add one or more folders and click **Scan folders**. Subfolders are scanned without following symlinks; hidden and some system directories are skipped. macOS may ask for permission to access protected folders.
2. Review the thumbnails and check **Keep this file** on the files you want to retain. Search narrows the display, but does not change which files are selected for Trash.
3. Click **Move unkept files to Trash**, review the complete list of paths, and confirm. Files go to the system Trash, not permanent deletion. Restore them in Finder if needed. Failures are reported and remain in the list.

Rescanning clears keep marks. Review the confirmation carefully: **every unkept scan result is included, even if hidden by search**. The app skips files replaced by symlinks or directories after scanning; as with any file operation, avoid modifying the scanned folders while reviewing.

## Supported files and limitations

Scans STL, 3MF, OBJ, PLY, AMF, G-code, BGCode, STEP and other common 3D design extensions. Wireframe thumbnails are available for binary and ASCII STL, OBJ, 3MF mesh geometry, and basic text G-code extrusion moves. 3MF object/component transforms are not applied; complex assemblies may appear inaccurate. Other formats are listed but do **not** currently have previews. G-code support covers common linear moves, not every slicer dialect; previews are illustrative, not a toolpath verification tool. Previews are limited to 32 MB per file and 30,000 line segments; a message appears when a preview cannot be loaded. The scan runs in the background, but thumbnails are retained in memory and very large collections may be slow.

The app operates locally. It uses the `trash` crate for system Trash operations and never permanently deletes files.

## Development status

This Rust rewrite has not yet been built or tested on macOS. There is no browser preview, app bundle, keyboard-driven review mode, or interactive 3D viewer in this version. Test on copies of files before using it on important data.
