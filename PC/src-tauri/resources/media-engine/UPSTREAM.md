# Included Windows x86_64 runtime binaries

libmpv: shinchiro/mpv-winbuild-cmake release 20261021, mpv commit e471496c56, baseline x86_64 build (not x86_64-v3).
Build recipes and dependency sources: https://github.com/shinchiro/mpv-winbuild-cmake/tree/20261021
mpv source: https://github.com/mpv-player/mpv/tree/e471496c56

FFmpeg: BtbN/FFmpeg-Builds latest win64 GPL shared archive fetched 2026-10-29. Only ffmpeg.exe and its colocated shared libraries are included. No ffplay/ffprobe or unrelated executables.
Build recipes, package patches and dependency source definitions: https://github.com/BtbN/FFmpeg-Builds
FFmpeg source: https://git.ffmpeg.org/ffmpeg.git

Archive SHA-256 digests, exact asset IDs and per-file hashes are in manifest.json. Binaries are unchanged upstream builds. Their licenses and copyright notices are in licenses/. They are third-party GPL components, not authored by Archive. Keep notices and corresponding-source information with redistributed packages. The upstream projects provide build recipes and source locations; these binaries are separate from application code.

On Windows the Tauri resource mapping installs this directory as media-engine beside application resources. No network download or global codec installation occurs at runtime.
