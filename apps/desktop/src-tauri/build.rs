fn main() {
    // ONNX Runtime's CoreML provider, in ort's prebuilt archive, uses `@available`,
    // which needs `__isPlatformVersionAtLeast` from clang's runtime library. ort-sys
    // stopped linking it after rc.13, counting on the copy in Rust's std, but thin
    // LTO drops that copy, so a release build fails where `cargo check` and a debug
    // build pass. See specs/2026-11-03-ort-rc15-migration.md.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();
    if target_os == "macos" {
        println!("cargo:rustc-link-arg=-fapple-link-rtlib");
    }

    // `kaya_webgpu`: this build links ONNX Runtime's WebGPU distribution (the
    // `webgpu` ort feature in Cargo.toml, Linux x86_64 only). Its Dawn library
    // is not static: the binary needs `libwebgpu_dawn.so` at startup. ort-sys
    // links it into target/<profile>/, and the .deb/.rpm install it into
    // /usr/lib/kaya (tauri.linux.conf.json), so look in both places.
    // See specs/2026-12-05-linux-native-gpu.md.
    println!("cargo::rustc-check-cfg=cfg(kaya_webgpu)");
    if target_os == "linux" && target_arch == "x86_64" {
        println!("cargo:rustc-cfg=kaya_webgpu");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN:$ORIGIN/../lib/kaya");
    }
    tauri_build::build()
}
