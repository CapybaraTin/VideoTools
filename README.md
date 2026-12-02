# 帧序 FrameFlow 2.0

纯前端视频工作台。视频与图片只在浏览器本地处理，不上传至服务器。

## 这次的功能定义

| 工具 | 实际行为 |
| --- | --- |
| 图片序列转视频 | 选择多张图片或一个文件夹；递归读取子文件夹，过滤非图片，按相对路径自然排序；设置帧率、尺寸、画质后导出 MP4 |
| 视频画面拼接 | 多视频**同时**在一张画面上上下、左右或网格排列；不是按时间前后剪辑 |
| 视频画面拆分 | 按空间区域裁出独立视频；每个输出保留原视频完整时间长度；不是时间分段 |
| 多视频同步播放 | 独立视频播放器共用播放、暂停、进度、倍速与布局控制，不导出合成视频 |

### 图片序列

- 支持 JPG/JPEG、PNG、WebP、BMP、GIF（首帧）。文件夹包括其全部子文件夹。
- 文件夹选择使用浏览器 `webkitdirectory` 能力，推荐桌面 Chrome 或 Edge。
- 按完整相对路径自然排序，同一个目录内 `frame_2` 在 `frame_10` 前面。目录顺序也参与排序。可手动拖动或上下移动。
- 无 300 MB 上限，无人为文件数量上限。列表每次显示 100 项，“显示更多”不影响全部素材参与导出。
- 每 48 张图片编码一批并释放图片缓存，最后无损封装编码批次，保持每张图对应一帧。

### 同屏拼接

- 默认上下排列；支持左右、网格。视频顺序决定画面位置，网格按行排列。
- 每格尺寸独立设置；上下两个 640 × 360 输出 640 × 720，左右排列输出 1280 × 360。
- “完整显示”保留画面并补黑边；“裁切铺满”会裁去超出单格部分。
- 时长可选最短视频或最长视频。最长模式在短视频结束后定格其最后一帧。
- 音频可静音、选一个视频、混合全部音轨。选择的素材没有音轨时输出静音。

### 画面拆分

- 支持上下/左右等分、网格和自定义多个矩形区域。
- 两个区域时可设置百分比分界线或像素坐标，处理上下/左右不等大的画面。
- 自定义区域每行：`x, y, width, height`，原点位于画面左上角，单位为像素。
- 预览显示实际裁切框与输出尺寸。每个输出保留完整时长。
- H.264 的坐标/尺寸采用偶数。等分边界向下对齐至偶数；奇数宽高的最外侧可能舍弃 1 像素。
- 声音可保留或静音；**无法通过裁切画面分离已经混合的音轨**。

## 本地运行（无需安装项目依赖）

安装 Node.js 20 或更新版本，打开项目根目录，执行：

```bash
npm start
```

浏览器访问 `http://localhost:4173/`。Windows 用户也可直接双击 `start-windows.bat`（需先安装 Node.js）。

不应双击 `index.html` 以 `file://` 打开，因为 ES modules 和 Web Worker 需要 HTTP/HTTPS。也可以使用 Python：

```bash
python -m http.server 8080 --directory dist
```

随后打开 `http://localhost:8080/`。应用没有 Java 后端，也不依赖 API key、数据库或登录服务。

## 上传到 GitHub

把压缩包中 `FrameFlow/` **里面的文件**作为仓库根目录，不要只上传某个 HTML 文件，也不要上传整个 ZIP。保留 `dist/vendor/` 中的四个 `.bin` 文件、JavaScript 模块和 `.github/` 目录。

```bash
git init
git add .
git commit -m "Initial FrameFlow video workspace"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
git push -u origin main
```

这里的用户名/仓库名是占位符，需替换成你创建的仓库。

### 启用 GitHub Pages

1. 在仓库的 Settings → Pages 中，将 Source 设为 **GitHub Actions**。
2. 推送到 `main`，或在 Actions 中手动运行 `Deploy FrameFlow to GitHub Pages`。
3. 工作流会检查 JavaScript、运行几何计算测试，然后发布 `dist/`。
4. 成功后从 Actions 或 Pages 页面打开实际生成的网址。

已使用相对资源路径，支持 `https://用户名.github.io/仓库名/` 这样的子目录部署。其他静态托管平台也只需把 `dist/` 作为发布目录。

## 源码目录

| 路径 | 用途 |
| --- | --- |
| `dist/index.html` | 中文界面及使用说明 |
| `dist/style.css` | 响应式样式、拼接布局图和裁切框 |
| `dist/app.js` | 文件/文件夹导入、页面交互、FFmpeg 调度、播放控制、结果和 ZIP 下载 |
| `dist/processing.js` | 独立的空间布局、裁切区域计算、FFmpeg 命令构建和文件排序函数 |
| `dist/vendor/` | 完整可运行的 FFmpeg JS/WASM 依赖，WASM 分为四块并在运行时组合 |
| `dist/demo*.mp4` | 自生成测试素材，包括上下拼接示例 |
| `scripts/serve.mjs` | 无依赖 Node.js 静态服务器，支持视频 Range 请求 |
| `tests/geometry.test.mjs` | 布局、分界线、越界校验、自然排序测试 |
| `tests/ffmpeg.test.mjs` | 真正执行 FFmpeg，检查输出尺寸、颜色位置、时长和音轨 |
| `.github/workflows/pages.yml` | GitHub Pages 发布工作流 |
| `start-windows.bat` | Windows 本地启动入口 |
| `package.json` | 启动、语法检查和测试命令 |

所有自编 HTML、CSS 和 JavaScript 均为可读源文件，无需构建。`dist` 在本项目中同时是源文件和静态发布目录。第三方引擎为其上游编译产物，来源见 `THIRD_PARTY_NOTICES.md`。

## 验证

```bash
npm run check
npm test
```

以下测试需系统安装 `ffmpeg` 与 `ffprobe` 并加入 PATH：

```bash
npm run test:ffmpeg
```

测试不会改动用户素材，会创建并清理临时红蓝视频，验证空间位置、最短/最长时长、冻结帧、音轨和反向裁切。

## 内存和兼容性

移除人为大小限制不等于无限内存。采用 WORKERFS 按需读取视频文件，避免把整个输入再次复制进 WASM；图片分批编码。但解码帧、输出视频和打包仍占用设备内存。很长的高分辨率视频可能处理缓慢或内存不足。建议保持页面打开，逐个下载较大的输出；刷新页面会清空素材与结果。

普通 ZIP 容器有约 4 GB/65535 项的格式限制，超过时请逐个下载，而非生成损坏压缩包。浏览器自身对单个 Blob、WASM 内存和编解码格式也有限制。首次导出加载约 32 MB 本站引擎，无第三方 CDN 依赖。素材不会发送给网站服务器。

多视频播放依赖浏览器可解码的视频，属于近似同步，不保证逐帧精确。区域拆分预览也依赖浏览器读取视频宽高。推荐 H.264 MP4 或 WebM。
