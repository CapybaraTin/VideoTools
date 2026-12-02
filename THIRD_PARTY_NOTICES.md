# Third-party components

- `@ffmpeg/ffmpeg` **0.12.15**: MIT-licensed wrapper. Upstream: https://github.com/ffmpegwasm/ffmpeg.wasm . Package: https://www.npmjs.com/package/@ffmpeg/ffmpeg/v/0.12.15 . The files in `dist/vendor/` (other than ffmpeg-core and core chunks) are the ESM distribution.
- `@ffmpeg/core` **0.12.10**: FFmpeg WebAssembly build, including GPL components such as libx264. Package: https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10 . FFmpeg sources: https://github.com/FFmpeg/FFmpeg . Build scripts and dependency versions: https://github.com/ffmpegwasm/ffmpeg.wasm/tree/main/build . Upstream copyright and license conditions apply.

`dist/vendor/core-0.bin` through `core-3.bin` are consecutive 8 MiB chunks (last chunk may be smaller) of the package's `dist/esm/ffmpeg-core.wasm`. Concatenating them in numeric order reproduces the original WASM file. `dist/vendor/ffmpeg-core.js` is from that same package. No runtime CDN download or npm installation is needed.

The self-generated `demo*.mp4` clips contain FFmpeg test patterns, not user media.

The MIT license in the repository root applies to the original FrameFlow HTML/CSS/JavaScript, local server and tests, not to third-party dependencies. Third-party GPL license text is included in `dist/vendor/GPL-2.0.txt`; retain notices when redistributing dependencies.
