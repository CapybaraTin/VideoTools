import { FFmpeg } from "./vendor/index.js";
import {
  layoutPlan,
  cropRegions,
  buildStackCommand,
  buildCropCommand,
  isImage,
  relativeName,
  naturalFileCompare,
} from "./processing.js";
const $ = (id) => document.getElementById(id);
const icons = {
  images:
    '<rect x="3" y="5" width="16" height="15" rx="2"/><path d="m5 16 4-5 4 4 2-2 4 4M7 2h13a2 2 0 0 1 2 2v12"/><circle cx="14" cy="9" r="1"/>',
  merge:
    '<rect x="2" y="6" width="8" height="12" rx="2"/><rect x="14" y="6" width="8" height="12" rx="2"/><path d="M10 12h4M6 3v3M18 18v3"/>',
  split:
    '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8.5 7.5 12 12m-12-3 12-12M13 12l-2 2"/>',
  play: '<rect x="2" y="4" width="8" height="7" rx="1"/><rect x="14" y="4" width="8" height="7" rx="1"/><rect x="2" y="15" width="8" height="7" rx="1"/><rect x="14" y="15" width="8" height="7" rx="1"/>',
};
const svg = (k) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]}</svg>`;
const modes = {
  images: {
    title: "图片序列转视频",
    en: "IMAGE TO VIDEO",
    description: "把连续画面，变成流畅影像。",
    accept: "image/jpeg,image/png,image/webp,image/bmp,image/gif",
    types: "JPG、PNG、WebP、BMP、GIF（首帧）",
    noun: "图片",
    action: "生成视频",
    note: "支持选择文件夹并递归读取图片；按相对路径自然排序。无文件大小或图片数量的人为上限。",
  },
  merge: {
    title: "视频画面拼接",
    en: "STACK VIDEOS",
    description: "上下、左右，让多个视频同屏呈现。",
    accept: "video/*,.mkv,.avi,.mov",
    types: "MP4、MOV、WebM 等常见视频",
    noun: "视频",
    action: "拼接并导出",
    note: "列表顺序对应画面位置：从左到右、从上到下。所有视频从各自开头同时播放。",
  },
  split: {
    title: "视频画面拆分",
    en: "CROP REGIONS",
    description: "按画面区域裁出独立视频，保留完整时长。",
    accept: "video/*,.mkv,.avi,.mov",
    types: "MP4、MOV、WebM 等常见视频",
    noun: "视频",
    action: "拆分并导出",
    note: "按空间区域裁切，不截取时间。已混合的音轨无法按画面位置分离。",
  },
  play: {
    title: "多视频同步播放",
    en: "PLAY TOGETHER",
    description: "同一时间轴，多个视角。",
    accept: "video/*",
    types: "浏览器可播放的 MP4、WebM 等视频",
    noun: "视频",
    action: "开始同步播放",
    note: "无需合成导出，添加素材后即可在下方同时播放。",
  },
};
const state = {
  mode: "images",
  busy: false,
  importing: false,
  visibleCount: 100,
  mounted: false,
  cancelled: false,
  engine: null,
  loading: null,
  results: [],
  files: { images: [], merge: [], split: [], play: [] },
  settings: {
    images: {
      fps: 24,
      res: "1280x720",
      fit: "contain",
      quality: "23",
      name: "图片序列",
    },
    merge: {
      layout: "vertical",
      columns: 2,
      cellWidth: 640,
      cellHeight: 360,
      fps: 30,
      fit: "contain",
      duration: "shortest",
      quality: "23",
      audio: "0",
      name: "同屏拼接",
    },
    split: {
      layout: "vertical",
      count: 2,
      columns: 2,
      rows: 2,
      boundaryUnit: "percent",
      ratio: 50,
      boundary: 360,
      regions: "0, 0, 640, 360\n0, 360, 640, 360",
      quality: "23",
      audio: true,
      name: "画面区域",
    },
    play: {},
  },
  playing: false,
  jobFiles: new Set(),
  logs: [],
  progressBase: 0,
  progressSpan: 1,
};
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const fmt = (t) => {
  if (!Number.isFinite(t)) return "—";
  return `${Math.floor(t / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(t % 60)
    .toString()
    .padStart(2, "0")}`;
};
const bytes = (b) =>
  b > 1048576
    ? `${(b / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => ($("toast").hidden = true), 5000);
}
function currentFiles() {
  return state.files[state.mode];
}
function selectMode(mode) {
  if (state.busy || state.importing) {
    toast("请等待当前处理或素材读取完成");
    return;
  }
  pauseAll();
  state.mode = mode;
  render();
}
function render() {
  const m = modes[state.mode];
  $("navigation").innerHTML = Object.entries(modes)
    .map(
      ([k, v]) =>
        `<button class="nav-item ${k === state.mode ? "active" : ""}" data-mode="${k}">${svg(k)}<span>${v.title}</span></button>`,
    )
    .join("");
  $("tool-grid").innerHTML = Object.entries(modes)
    .map(
      ([k, v]) =>
        `<button class="tool-card ${k === state.mode ? "active" : ""}" data-mode="${k}" aria-pressed="${k === state.mode}"><span class="tool-icon">${svg(k)}</span><span><strong>${v.title}</strong><small>${v.en}</small></span></button>`,
    )
    .join("");
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) => (b.onclick = () => selectMode(b.dataset.mode)));
  $("crumb").textContent = m.title;
  $("workspace-title").textContent = m.title;
  $("workspace-description").textContent = m.description;
  $("upload-icon").innerHTML = svg(state.mode);
  $("drop-title").textContent = `将${m.noun}拖到这里`;
  $("drop-desc").textContent =
    `支持 ${m.types}${state.mode === "split" ? "，每次处理一个视频" : ""}`;
  $("pick").textContent = `＋ 选择${m.noun}`;
  $("file-input").accept = m.accept;
  $("file-input").multiple = state.mode !== "split";
  $("drop-foot").textContent =
    state.mode === "images"
      ? "支持文件夹 · 包含子文件夹 · 自然排序"
      : state.mode === "split"
        ? "上下裁切 · 左右裁切 · 自定义区域"
        : "支持多选 · 支持拖动调整顺序";
  $("material-note").textContent = m.note;
  $("export").textContent = m.action;
  $("settings-title").textContent =
    state.mode === "play" ? "播放说明" : "输出设置";
  $("export-note").textContent =
    state.mode === "play"
      ? "原始文件播放 · 不会合成新视频"
      : "导出为 MP4 · 兼容常用播放器";
  $("folder-pick").hidden = state.mode !== "images";
  renderSettings();
  renderFiles();
}
function field(label, id, control, hint = "") {
  return `<div class="field"><label for="${id}">${label}</label>${control}${hint ? `<small>${hint}</small>` : ""}</div>`;
}
function input(id, type, value, attrs = "") {
  return `<input id="${id}" type="${type}" value="${esc(value)}" ${attrs}>`;
}
function select(id, options, value) {
  return `<select id="${id}">${options.map(([v, l]) => `<option value="${v}" ${String(value) === String(v) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
}
function renderSettings() {
  const s = state.settings[state.mode];
  let html = "";
  if (state.mode === "merge") {
    html += field(
      "画面布局",
      "layout",
      select(
        "layout",
        [
          ["vertical", "上下排列"],
          ["horizontal", "左右排列"],
          ["grid", "网格排列"],
        ],
        s.layout,
      ),
    );
    if (s.layout === "grid")
      html += field(
        "网格列数",
        "columns",
        input("columns", "number", s.columns, 'min="1" step="1"'),
      );
    html += field(
      "每个画面的宽度（像素）",
      "cellWidth",
      input("cellWidth", "number", s.cellWidth, 'min="2" step="2"'),
    );
    html += field(
      "每个画面的高度（像素）",
      "cellHeight",
      input("cellHeight", "number", s.cellHeight, 'min="2" step="2"'),
      "上下 2 个 640 × 360 画面，输出为 640 × 720",
    );
    html += field(
      "输出时长",
      "duration",
      select(
        "duration",
        [
          ["shortest", "与最短视频一致"],
          ["longest", "与最长视频一致 · 短视频定格"],
        ],
        s.duration,
      ),
    );
    html += field(
      "声音来源",
      "audio",
      select(
        "audio",
        [
          ["none", "静音"],
          ["mix", "混合所有视频声音"],
          ...Array.from(
            { length: Math.max(2, currentFiles().length) },
            (_, i) => [String(i), `视频 ${i + 1} 的声音`],
          ),
        ],
        s.audio,
      ),
      "指定视频无音轨时输出静音，混合音轨会自动平均音量",
    );
  }
  if (state.mode === "images" || state.mode === "merge") {
    html += field(
      "帧率（fps）",
      "fps",
      input("fps", "number", s.fps, 'min="1" max="120" step="1"'),
    );
    if (state.mode === "images")
      html += field(
        "输出分辨率",
        "res",
        select(
          "res",
          [
            ["1280x720", "1280 × 720"],
            ["1920x1080", "1920 × 1080"],
            ["854x480", "854 × 480"],
            ["720x1280", "720 × 1280"],
            ["1080x1080", "1080 × 1080"],
          ],
          s.res,
        ),
      );
    html += field(
      "画面适配",
      "fit",
      `<div class="segmented"><button data-fit="contain" class="${s.fit === "contain" ? "active" : ""}">完整显示</button><button data-fit="cover" class="${s.fit === "cover" ? "active" : ""}">裁切铺满</button></div>`,
      "完整显示补黑边；铺满会裁去超出单格的部分",
    );
  }
  if (state.mode === "split") {
    html += field(
      "原视频画面布局",
      "layout",
      select(
        "layout",
        [
          ["vertical", "上下排列 · 沿水平线拆分"],
          ["horizontal", "左右排列 · 沿垂直线拆分"],
          ["grid", "规则网格"],
          ["custom", "自定义矩形区域"],
        ],
        s.layout,
      ),
    );
    if (s.layout === "grid") {
      html += field(
        "行数",
        "rows",
        input("rows", "number", s.rows, 'min="1" step="1"'),
      );
      html += field(
        "列数",
        "columns",
        input("columns", "number", s.columns, 'min="1" step="1"'),
      );
    } else if (s.layout === "custom") {
      html += field(
        "裁切区域（每行一个）",
        "regions",
        `<textarea id="regions" rows="5" spellcheck="false">${esc(s.regions)}</textarea>`,
        "每行填写 x, y, 宽, 高（像素，偶数）；左上角为原点。支持不规则布局。",
      );
    } else {
      html += field(
        "拆出的区域数量",
        "count",
        input("count", "number", s.count, 'min="2" step="1"'),
      );
      if (Number(s.count) === 2) {
        html += field(
          "分界线单位",
          "boundaryUnit",
          select(
            "boundaryUnit",
            [
              ["percent", "百分比"],
              ["px", "像素坐标"],
            ],
            s.boundaryUnit,
          ),
        );
        html +=
          s.boundaryUnit === "px"
            ? field(
                s.layout === "vertical" ? "距顶部（像素）" : "距左边（像素）",
                "boundary",
                input("boundary", "number", s.boundary, 'min="2" step="2"'),
              )
            : field(
                s.layout === "vertical"
                  ? "上方画面占比（%）"
                  : "左侧画面占比（%）",
                "ratio",
                input(
                  "ratio",
                  "number",
                  s.ratio,
                  'min="0.1" max="99.9" step="0.1"',
                ),
                "50 表示等分；可调整到原视频的实际拼接边界",
              );
      }
    }
    html +=
      '<div class="field full-field"><div id="split-preview" class="split-preview">添加视频后显示裁切区域</div></div>';
    html += `<div class="field full-field"><label class="check-label"><input type="checkbox" id="audio" ${s.audio ? "checked" : ""}>各区域保留原视频的完整声音</label><small>裁切画面不能还原已经混合的独立音轨。</small></div>`;
  }
  if (state.mode !== "play") {
    html += field(
      "输出质量",
      "quality",
      select(
        "quality",
        [
          ["18", "高画质"],
          ["23", "标准 · 推荐"],
          ["28", "较小文件"],
        ],
        s.quality,
      ),
    );
    html += field(
      "文件名称",
      "name",
      input("name", "text", s.name, 'maxlength="80"'),
    );
  } else
    html =
      '<div class="field full-field"><label>统一播放控制</label><small>在下方同步预览区域统一播放、暂停、倍速或拖动进度。默认静音，可在各视频上单独开启声音。</small></div><div class="field full-field"><label>独立文件播放</label><small>不会输出合成视频。浏览器同步存在少量误差。</small></div>';
  $("settings").innerHTML = html;
  [
    "layout",
    "columns",
    "rows",
    "cellWidth",
    "cellHeight",
    "fps",
    "res",
    "quality",
    "name",
    "audio",
    "count",
    "boundaryUnit",
    "boundary",
    "ratio",
    "regions",
    "duration",
  ].forEach((id) => {
    const e = $(id);
    if (!e) return;
    e.addEventListener(
      ["layout", "boundaryUnit", "count"].includes(id) ? "change" : "input",
      () => {
        s[id] = e.type === "checkbox" ? e.checked : e.value;
        if (["layout", "boundaryUnit", "count"].includes(id)) renderSettings();
        updateEstimate();
      },
    );
  });
  document.querySelectorAll("[data-fit]").forEach(
    (b) =>
      (b.onclick = () => {
        s.fit = b.dataset.fit;
        renderSettings();
        updateEstimate();
      }),
  );
}
function updateEstimate() {
  let text = "—";
  const fs = currentFiles(),
    s = state.settings[state.mode];
  let valid = fs.length > 0;
  let regions = [];
  try {
    if (state.mode === "images") {
      const fps = Number(s.fps);
      valid = valid && Number.isInteger(fps) && fps >= 1 && fps <= 120;
      if (valid) text = `${(fs.length / fps).toFixed(2)} 秒 · ${fs.length} 帧`;
    }
    if (state.mode === "merge") {
      valid = fs.length >= 2;
      if (valid) {
        const p = layoutPlan(fs.length, s);
        if (!Number.isInteger(Number(s.fps)) || s.fps < 1 || s.fps > 120)
          throw Error("帧率应为 1–120 的整数");
        const ds = fs.map((f) => f.duration || 0);
        const d = (s.duration === "longest" ? Math.max : Math.min)(...ds);
        text = `${p.width} × ${p.height} · ${d ? d.toFixed(2) + " 秒" : "读取后确定时长"}`;
        renderLayout(p);
      } else $("source-preview").innerHTML = "";
    }
    if (state.mode === "split" && fs.length) {
      regions = cropRegions(fs[0].width, fs[0].height, s);
      text = `${regions.length} 个区域 · 完整时长`;
      $("split-preview").textContent = regions
        .map((r, i) => `${i + 1}. (${r.x}, ${r.y}) ${r.width} × ${r.height}`)
        .join("； ");
      $("split-preview").classList.remove("invalid");
    }
    if (state.mode === "play") text = `${fs.length} 个视频`;
  } catch (e) {
    valid = false;
    text = e.message;
    if ($("split-preview")) {
      $("split-preview").textContent = e.message;
      $("split-preview").classList.add("invalid");
    }
    if (state.mode === "merge") $("source-preview").innerHTML = "";
  }
  if (state.mode === "split") renderCropOverlay(regions);
  $("estimate").innerHTML =
    `<span>${state.mode === "split" ? "裁切结果" : state.mode === "merge" ? "最终画面" : "预计结果"}</span><strong>${esc(text)}</strong>`;
  $("export").disabled = !valid || state.busy || state.importing;
}
function renderLayout(plan) {
  $("source-preview").innerHTML =
    `<div class="layout-preview"><div class="preview-label">合成画面布局 · ${plan.width} × ${plan.height}</div><div class="layout-map" style="aspect-ratio:${plan.width}/${plan.height};grid-template-columns:repeat(${plan.cols},1fr);grid-template-rows:repeat(${plan.rows},1fr)">${currentFiles()
      .map(
        (f, i) =>
          `<div><b>${String(i + 1).padStart(2, "0")}</b><span>${esc(f.file.name)}</span></div>`,
      )
      .join(
        "",
      )}</div><small>每个视频同时开始。空余网格填充黑色。</small></div>`;
}
function renderCropOverlay(regions) {
  const fs = currentFiles();
  const host = $("crop-overlay");
  if (!host || !fs.length) return;
  const f = fs[0];
  host.innerHTML = regions
    .map(
      (r, i) =>
        `<div class="crop-region" style="left:${(r.x / f.width) * 100}%;top:${(r.y / f.height) * 100}%;width:${(r.width / f.width) * 100}%;height:${(r.height / f.height) * 100}%"><span>${i + 1} · ${r.width} × ${r.height}</span></div>`,
    )
    .join("");
}

function renderFiles() {
  const fs = currentFiles();
  $("file-count").textContent = fs.length;
  $("dropzone").classList.toggle("compact", fs.length > 0);
  $("file-toolbar").hidden = !fs.length || state.mode === "split";
  $("summary").textContent =
    `${fs.length} 个文件 · ${bytes(fs.reduce((a, f) => a + f.file.size, 0))}`;
  $("file-list").innerHTML = fs
    .slice(0, state.visibleCount)
    .map(
      (f, i) =>
        `<div class="file-row" draggable="true" data-index="${i}"><span class="order">${String(i + 1).padStart(2, "0")}</span>${state.mode === "images" ? `<img src="${f.url}" alt="" loading="lazy">` : `<span class="video-thumb">${svg("merge")}</span>`}<div class="file-info"><strong title="${esc(relativeName(f.file))}">${esc(relativeName(f.file))}</strong><small>${bytes(f.file.size)}${f.duration ? ` · ${fmt(f.duration)}` : ""}${f.width ? ` · ${f.width} × ${f.height}` : ""}</small></div><div class="file-actions"><button class="mini move" data-move="${i},-1" aria-label="上移 ${esc(f.file.name)}" ${i === 0 ? "disabled" : ""}>↑</button><button class="mini move" data-move="${i},1" aria-label="下移 ${esc(f.file.name)}" ${i === fs.length - 1 ? "disabled" : ""}>↓</button><button class="mini" data-remove="${i}" aria-label="移除 ${esc(f.file.name)}">×</button></div></div>`,
    )
    .join("");
  document.querySelectorAll("[data-remove]").forEach(
    (b) =>
      (b.onclick = () => {
        if (state.busy) return;
        pauseAll();
        URL.revokeObjectURL(fs.splice(Number(b.dataset.remove), 1)[0].url);
        renderFiles();
      }),
  );
  document.querySelectorAll("[data-move]").forEach(
    (b) =>
      (b.onclick = () => {
        if (state.busy) return;
        const [i, d] = b.dataset.move.split(",").map(Number);
        moveFile(i, i + d);
      }),
  );
  document.querySelectorAll(".file-row").forEach((row) => {
    row.ondragstart = (e) => {
      if (state.busy) {
        e.preventDefault();
        return;
      }
      state.dragIndex = +row.dataset.index;
      e.dataTransfer.setData("text/plain", row.dataset.index);
      row.classList.add("dragging");
    };
    row.ondragend = () => row.classList.remove("dragging");
    row.ondragover = (e) => e.preventDefault();
    row.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Number.isInteger(state.dragIndex)) {
        moveFile(state.dragIndex, +row.dataset.index);
        state.dragIndex = null;
      }
    };
  });
  $("more-files").hidden = fs.length <= state.visibleCount;
  $("more-files").textContent =
    `显示更多（${Math.min(state.visibleCount, fs.length)} / ${fs.length}）`;
  $("source-preview").innerHTML =
    state.mode === "split" && fs.length
      ? `<div class="crop-preview"><div class="preview-label">原画面 ${fs[0].width || "?"} × ${fs[0].height || "?"} · ${fmt(fs[0].duration)} · 区域边界预览</div><div class="crop-stage" style="aspect-ratio:${fs[0].width || 16}/${fs[0].height || 9};max-width:${(470 * (fs[0].width || 16)) / (fs[0].height || 9)}px"><video src="${fs[0].url}" muted playsinline preload="metadata"></video><div id="crop-overlay"></div></div><button class="text-button" id="crop-play">播放 / 暂停原视频</button></div>`
      : "";
  if ($("crop-play"))
    $("crop-play").onclick = () => {
      const v = $("source-preview").querySelector("video");
      v.paused
        ? v.play().catch(() => toast("浏览器无法预览此视频"))
        : v.pause();
    };
  $("playback-panel").hidden = state.mode !== "play" || !fs.length;
  if (state.mode === "play") renderPlayers();
  updateEstimate();
}
function moveFile(from, to) {
  const fs = currentFiles();
  if (to < 0 || to >= fs.length) return;
  fs.splice(to, 0, fs.splice(from, 1)[0]);
  $("sort").value = "custom";
  pauseAll();
  renderFiles();
}
async function getMetadata(file, url) {
  if (isImage(file)) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }
  return await new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(v);
    };
    const timer = setTimeout(() => finish({}), 7000);
    video.onloadedmetadata = () =>
      finish({
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    video.onerror = () => finish({});
    video.src = url;
  });
}
async function addFiles(list) {
  if (state.busy || state.importing) return;
  const mode = state.mode;
  let chosen = Array.from(list);
  chosen = chosen.filter((f) =>
    mode === "images"
      ? isImage(f)
      : f.type.startsWith("video/") ||
        /\.(mp4|mov|mkv|avi|webm|m4v|mpeg|mpg)$/i.test(f.name),
  );
  if (!chosen.length) {
    toast("没有找到支持的素材格式");
    return;
  }
  if (mode === "split") chosen = chosen.slice(0, 1);
  state.importing = true;
  updateEstimate();
  $("import-status").hidden = false;
  let added = 0,
    failed = 0;
  try {
    if (mode === "split") {
      state.files.split.forEach((f) => URL.revokeObjectURL(f.url));
      state.files.split = [];
    }
    for (let i = 0; i < chosen.length; i++) {
      const file = chosen[i],
        url = URL.createObjectURL(file);
      $("import-status").textContent =
        `正在读取 ${i + 1} / ${chosen.length} · ${relativeName(file)}`;
      try {
        const meta =
          mode === "images" && i >= 100 ? {} : await getMetadata(file, url);
        state.files[mode].push({ file, url, ...meta });
        added++;
      } catch {
        URL.revokeObjectURL(url);
        failed++;
      }
      if (i % 100 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (mode === "images") state.files.images.sort(naturalFileCompare);
  } finally {
    state.importing = false;
    $("import-status").hidden = true;
    state.visibleCount = 100;
    pauseAll();
    renderSettings();
    renderFiles();
  }
  toast(`已添加 ${added} 个素材${failed ? `，${failed} 个无法读取` : ""}`);
}

function renderPlayers() {
  pauseAll();
  $("players").innerHTML = state.files.play
    .map(
      (f, i) =>
        `<div class="player"><video src="${f.url}" controls muted playsinline preload="metadata" data-player="${i}"></video><div class="player-title">${String(i + 1).padStart(2, "0")}　${esc(f.file.name)}</div></div>`,
    )
    .join("");
  $("seek-all").max = Math.max(
    1,
    ...state.files.play.map((f) => f.duration || 0),
  );
  $("seek-all").value = 0;
  updatePlayTime(0);
  document.querySelectorAll("[data-player]").forEach((v) => {
    v.muted = true;
    v.onseeking = () => {
      if (state.playing && v.seeking) {
      }
    };
    v.onerror = () =>
      toast("某个视频无法在浏览器预览，请使用 H.264 MP4 或 WebM");
  });
}
function players() {
  return [...document.querySelectorAll("[data-player]")];
}
function updatePlayTime(t) {
  $("play-time").textContent =
    `${fmt(t)} / ${fmt(Math.max(0, ...state.files.play.map((f) => f.duration || 0)))}`;
}
function pauseAll() {
  state.playing = false;
  players().forEach((v) => v.pause());
  $("play-all").textContent = "全部播放";
  cancelAnimationFrame(state.playTick);
}
async function playAll() {
  const vs = players();
  if (!vs.length) return;
  if (state.playing) {
    pauseAll();
    return;
  }
  let t = +$("seek-all").value;
  const duration = Math.max(0, ...state.files.play.map((f) => f.duration || 0));
  if (t >= duration - 0.08) t = 0;
  vs.forEach((v) => {
    v.currentTime = Math.min(
      t,
      Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.001) : t,
    );
    v.playbackRate = +$("play-rate").value;
  });
  const settled = await Promise.allSettled(
    vs
      .filter((v) => !Number.isFinite(v.duration) || t < v.duration - 0.02)
      .map((v) => v.play()),
  );
  if (settled.some((r) => r.status === "rejected"))
    toast("部分视频无法播放，请检查视频格式");
  state.playing = settled.some((r) => r.status === "fulfilled");
  $("play-all").textContent = state.playing ? "全部暂停" : "全部播放";
  const master = vs.reduce(
    (a, b) => ((b.duration || 0) > (a.duration || 0) ? b : a),
    vs[0],
  );
  let correction = 0;
  function tick(now) {
    if (!state.playing) return;
    const time = master.currentTime;
    $("seek-all").value = time;
    updatePlayTime(time);
    if (now - correction > 700) {
      correction = now;
      vs.forEach((v) => {
        if (
          v !== master &&
          !v.ended &&
          time < v.duration &&
          Math.abs(v.currentTime - time) > 0.18
        )
          v.currentTime = time;
      });
    }
    if (master.ended) {
      pauseAll();
      return;
    }
    state.playTick = requestAnimationFrame(tick);
  }
  state.playTick = requestAnimationFrame(tick);
}
$("play-all").onclick = playAll;
$("reset-play").onclick = () => {
  pauseAll();
  players().forEach((v) => (v.currentTime = 0));
  $("seek-all").value = 0;
  updatePlayTime(0);
};
$("seek-all").oninput = () => {
  const t = +$("seek-all").value;
  players().forEach((v) => {
    v.currentTime = Math.min(
      t,
      Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.001) : t,
    );
    if (state.playing && t < v.duration) v.play().catch(() => {});
  });
  updatePlayTime(t);
};
$("play-rate").onchange = () =>
  players().forEach((v) => (v.playbackRate = +$("play-rate").value));
$("grid-columns").onchange = () => {
  $("players").style.gridTemplateColumns =
    `repeat(${$("grid-columns").value},minmax(0,1fr))`;
};
function setProgress(label, percent, detail = "") {
  if (state.cancelled) return;
  $("job-label").textContent = label;
  $("progress").style.width = `${Math.min(100, Math.max(0, percent))}%`;
  $("job-detail").textContent = detail || "处理在本地进行，请保持页面打开。";
}
async function getEngine() {
  if (state.engine?.loaded) return state.engine;
  setProgress(
    "首次使用，正在加载处理引擎",
    1,
    "约 32 MB，仅加载程序，不上传素材。",
  );
  const engine = new FFmpeg();
  state.engine = engine;
  engine.on("log", ({ message }) => {
    state.logs.push(message);
    if (state.logs.length > 80) state.logs.shift();
  });
  engine.on("progress", ({ progress }) => {
    if (state.busy && !state.cancelled)
      $("progress").style.width =
        `${Math.min(98, state.progressBase + Math.min(0.99, Math.max(0, progress)) * state.progressSpan)}%`;
  });
  let loaded = 0;
  const chunks = await Promise.all(
    [0, 1, 2, 3].map(async (n) => {
      const res = await fetch(
        new URL(`./vendor/core-${n}.bin`, import.meta.url),
      );
      if (!res.ok) throw Error("处理引擎下载失败，请检查网络后重试");
      const blob = await res.blob();
      loaded++;
      setProgress(
        "正在加载处理引擎",
        loaded * 3,
        `已加载 ${loaded} / 4 个资源包`,
      );
      return blob;
    }),
  );
  if (state.cancelled) throw Error("已取消");
  const wasmURL = URL.createObjectURL(
    new Blob(chunks, { type: "application/wasm" }),
  );
  try {
    await engine.load({
      coreURL: new URL("./vendor/ffmpeg-core.js", import.meta.url).href,
      wasmURL,
    });
  } finally {
    URL.revokeObjectURL(wasmURL);
  }
  if (state.cancelled) {
    engine.terminate();
    throw Error("已取消");
  }
  return engine;
}
async function write(name, data) {
  state.jobFiles.add(name);
  await state.engine.writeFile(name, data);
}
async function exec(args) {
  if (state.cancelled) throw Error("已取消");
  const code = await state.engine.exec(["-hide_banner", "-y", ...args]);
  if (code !== 0)
    throw Error(
      "转码失败：素材编码可能不受支持，或可用内存不足。请减少素材或降低分辨率后重试。",
    );
}
async function remove(name) {
  try {
    await state.engine.deleteFile(name);
  } catch {}
  state.jobFiles.delete(name);
}
async function probe(name) {
  state.logs = [];
  await state.engine.exec(["-hide_banner", "-i", name]);
  if (state.cancelled) throw Error("已取消");
  const log = state.logs.join("\n");
  if (!/Video:/.test(log)) {
    console.error("Video inspection failed", log);
    throw Error("无法读取视频信息，请检查素材编码");
  }
  const duration = log.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return {
    audio: /Stream[^\n]*Audio:/.test(log),
    duration: duration
      ? Number(duration[1]) * 3600 +
        Number(duration[2]) * 60 +
        Number(duration[3])
      : 0,
  };
}
const encode = (s) => [
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-crf",
  s.quality,
  "-pix_fmt",
  "yuv420p",
  "-threads",
  "1",
];
function filename(s, suffix = "") {
  return (
    (s.name.trim() || "FrameFlow").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_") +
    suffix +
    ".mp4"
  );
}
async function saveOutput(path, name, label) {
  const data = await state.engine.readFile(path);
  if (!data.byteLength) throw Error("未生成有效视频");
  const blob = new Blob([data], { type: "video/mp4" });
  state.results.push({
    name,
    blob,
    url: URL.createObjectURL(blob),
    label,
    time: new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    }),
  });
  await remove(path);
  renderResults();
}
// Encode image batches to bound decoded PNG memory while preserving one frame per image.
async function imageVideo(fs, s) {
  const [w, h] = s.res.split("x").map(Number);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false }),
    batchSize = 48,
    clips = [];
  for (let start = 0; start < fs.length; start += batchSize) {
    const group = fs.slice(start, start + batchSize),
      names = [];
    for (let j = 0; j < group.length; j++) {
      if (state.cancelled) throw Error("已取消");
      setProgress(
        `正在准备画面 ${start + j + 1} / ${fs.length}`,
        15 + ((start + j) / fs.length) * 70,
      );
      const img = await createImageBitmap(group[j].file);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      const scale =
        s.fit === "cover"
          ? Math.max(w / img.width, h / img.height)
          : Math.min(w / img.width, h / img.height);
      ctx.drawImage(
        img,
        (w - img.width * scale) / 2,
        (h - img.height * scale) / 2,
        img.width * scale,
        img.height * scale,
      );
      img.close();
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw Error("画面转换失败，可能内存不足");
      const name = `frame${String(j).padStart(5, "0")}.png`;
      names.push(name);
      await write(name, new Uint8Array(await blob.arrayBuffer()));
    }
    const out = `batch${clips.length}.mp4`;
    state.jobFiles.add(out);
    state.progressBase = 15 + (start / fs.length) * 70;
    state.progressSpan = (group.length / fs.length) * 70;
    setProgress(
      `正在编码画面 ${start + 1}–${start + group.length}`,
      state.progressBase,
      `${s.fps} fps · 分批释放图片内存`,
    );
    await exec([
      "-framerate",
      String(s.fps),
      "-i",
      "frame%05d.png",
      "-frames:v",
      String(group.length),
      ...encode(s),
      out,
    ]);
    clips.push(out);
    for (const name of names) await remove(name);
  }
  await write("image-batches.txt", clips.map((n) => `file '${n}'`).join("\n"));
  state.jobFiles.add("output.mp4");
  state.progressBase = 88;
  state.progressSpan = 9;
  setProgress("正在封装图片序列视频", 88);
  await exec([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    "image-batches.txt",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "output.mp4",
  ]);
  await saveOutput("output.mp4", filename(s), "图片序列转视频");
}
// WORKERFS reads browser File objects directly instead of copying every video to WASM memory.
async function mountVideos(fs) {
  const names = fs.map(
    (f, i) => new File([f.file], `source${i}.media`, { type: f.file.type }),
  );
  await state.engine.createDir("/inputs");
  await state.engine.mount("WORKERFS", { files: names }, "/inputs");
  state.mounted = true;
  return names.map((f) => `/inputs/${f.name}`);
}
async function mergeVideos(fs, s) {
  const paths = await mountVideos(fs);
  const infos = [];
  for (let i = 0; i < paths.length; i++) {
    setProgress(`读取视频 ${i + 1} / ${paths.length}`, 15);
    const info = await probe(paths[i]);
    infos.push({ ...info, duration: fs[i].duration || info.duration });
  }
  const { args, plan, duration } = buildStackCommand(paths, infos, s);
  state.progressBase = 18;
  state.progressSpan = 78;
  state.jobFiles.add("output.mp4");
  setProgress(
    "正在合成同屏画面",
    18,
    `${plan.width} × ${plan.height} · ${duration.toFixed(2)} 秒 · ${s.layout === "vertical" ? "上下排列" : s.layout === "horizontal" ? "左右排列" : "网格排列"}`,
  );
  await exec(args);
  await saveOutput(
    "output.mp4",
    filename(s),
    `同屏拼接 · ${plan.width} × ${plan.height}`,
  );
}
async function splitVideo(fs, s) {
  const [path] = await mountVideos(fs);
  const regions = cropRegions(fs[0].width, fs[0].height, s);
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i],
      out = `region${i}.mp4`;
    state.jobFiles.add(out);
    state.progressBase = 15 + (i / regions.length) * 80;
    state.progressSpan = 80 / regions.length;
    setProgress(
      `正在裁出区域 ${i + 1} / ${regions.length}`,
      state.progressBase,
      `${region.width} × ${region.height} · 保留完整时间长度`,
    );
    await exec(buildCropCommand(path, region, s, out));
    await saveOutput(
      out,
      filename(s, `_${String(i + 1).padStart(2, "0")}`),
      `区域 ${i + 1} · ${region.width} × ${region.height} · 完整时长`,
    );
  }
}

async function run() {
  if (state.busy || state.importing) return;
  if (state.mode === "play") {
    $("playback-panel").scrollIntoView({ behavior: "smooth", block: "center" });
    await playAll();
    return;
  }
  const mode = state.mode;
  const fs = [...currentFiles()];
  const s = { ...state.settings[mode] };
  if (!fs.length) return;
  state.busy = true;
  state.cancelled = false;
  state.logs = [];
  document.body.classList.add("busy");
  $("job").hidden = false;
  document
    .querySelectorAll(
      "#settings input,#settings select,#settings button,#settings textarea",
    )
    .forEach((e) => (e.disabled = true));
  updateEstimate();
  try {
    await getEngine();
    setProgress("准备处理素材", 15);
    if (mode === "images") await imageVideo(fs, s);
    if (mode === "merge") await mergeVideos(fs, s);
    if (mode === "split") await splitVideo(fs, s);
    setProgress("处理完成", 100, "视频已就绪，可在下方预览或下载。");
    toast("处理完成，视频已生成");
  } catch (e) {
    if (state.cancelled) {
      $("job-label").textContent = "任务已取消";
      $("job-detail").textContent = "已完成的片段仍可下载，素材可以继续使用。";
      toast("任务已取消");
    } else {
      $("job-label").textContent = "处理未完成";
      $("job-detail").textContent =
        e.message || "请减少素材或降低分辨率后重试。";
      toast(e.message || "处理失败，请重试");
      console.error(e);
    }
  } finally {
    if (state.engine?.loaded) {
      if (state.mounted) {
        try {
          await state.engine.unmount("/inputs");
          await state.engine.deleteDir("/inputs");
        } catch {}
      }
      for (const name of [...state.jobFiles]) await remove(name);
    }
    state.mounted = false;
    state.jobFiles.clear();
    state.busy = false;
    document.body.classList.remove("busy");
    $("cancel").hidden = true;
    renderSettings();
    updateEstimate();
  }
}
$("export").onclick = () => {
  $("cancel").hidden = false;
  run();
};
$("cancel").onclick = () => {
  state.cancelled = true;
  state.engine?.terminate();
  state.engine = null;
};
function download(r) {
  const a = document.createElement("a");
  a.href = r.url;
  a.download = r.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function renderResults() {
  $("result-count").textContent = state.results.length;
  $("download-all").hidden = state.results.length < 2;
  $("results").innerHTML = state.results
    .map(
      (r, i) =>
        `<div class="result-row"><span>✓</span><div class="result-info"><strong>${esc(r.name)}</strong><small>${esc(r.label)} · ${bytes(r.blob.size)} · ${r.time}</small></div><button class="button secondary" data-preview="${i}">预览</button><button class="button secondary" data-download="${i}">下载</button></div><div id="result-preview-${i}"></div>`,
    )
    .join("");
  document
    .querySelectorAll("[data-download]")
    .forEach(
      (b) => (b.onclick = () => download(state.results[+b.dataset.download])),
    );
  document.querySelectorAll("[data-preview]").forEach(
    (b) =>
      (b.onclick = () => {
        const i = +b.dataset.preview;
        const box = $(`result-preview-${i}`);
        const open = !!box.firstChild;
        document
          .querySelectorAll("[id^=result-preview-]")
          .forEach((e) => (e.innerHTML = ""));
        document
          .querySelectorAll("[data-preview]")
          .forEach((e) => (e.textContent = "预览"));
        if (!open) {
          box.innerHTML = `<video controls playsinline class="result-video" src="${state.results[i].url}"></video>`;
          b.textContent = "收起";
        }
      }),
  );
}
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(buf) {
  let crc = 0xffffffff;
  for (const b of buf) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
async function zipDownload() {
  const button = $("download-all");
  button.disabled = true;
  button.textContent = "正在打包…";
  try {
    if (
      state.results.length > 65535 ||
      state.results.reduce((sum, r) => sum + r.blob.size + 512, 0) >= 0xffffffff
    ) {
      toast("结果超过标准 ZIP 容量，请逐个下载视频");
      return;
    }
    let offset = 0,
      centralSize = 0;
    const parts = [],
      central = [];
    for (let i = 0; i < state.results.length; i++) {
      const r = state.results[i];
      const name = new TextEncoder().encode(
        `${String(i + 1).padStart(2, "0")}_${r.name}`,
      );
      const data = new Uint8Array(await r.blob.arrayBuffer());
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length);
      const l = new DataView(local.buffer);
      l.setUint32(0, 0x04034b50, true);
      l.setUint16(4, 20, true);
      l.setUint16(6, 0x800, true);
      l.setUint32(14, crc, true);
      l.setUint32(18, data.length, true);
      l.setUint32(22, data.length, true);
      l.setUint16(26, name.length, true);
      local.set(name, 30);
      parts.push(local, data);
      const cent = new Uint8Array(46 + name.length);
      const c = new DataView(cent.buffer);
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x800, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true);
      c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      cent.set(name, 46);
      central.push(cent);
      centralSize += cent.length;
      offset += local.length + data.length;
    }
    const end = new Uint8Array(22);
    const e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, state.results.length, true);
    e.setUint16(10, state.results.length, true);
    e.setUint32(12, centralSize, true);
    e.setUint32(16, offset, true);
    const url = URL.createObjectURL(
      new Blob([...parts, ...central, end], { type: "application/zip" }),
    );
    download({ url, name: "FrameFlow_处理结果.zip" });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch {
    toast("打包失败，请逐个下载视频");
  } finally {
    button.disabled = false;
    button.textContent = "打包下载 ZIP";
  }
}
$("download-all").onclick = zipDownload;
$("dropzone").onclick = () => {
  if (!state.busy && !state.importing) $("file-input").click();
};
$("dropzone").onkeydown = (e) => {
  if (e.target !== $("dropzone")) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (!state.busy && !state.importing) $("file-input").click();
  }
};
$("file-input").onchange = async (e) => {
  await addFiles(e.target.files);
  e.target.value = "";
};
$("dropzone").ondragover = (e) => {
  e.preventDefault();
  $("dropzone").classList.add("drag-over");
};
$("dropzone").ondragleave = () => $("dropzone").classList.remove("drag-over");
$("dropzone").ondrop = (e) => {
  e.preventDefault();
  $("dropzone").classList.remove("drag-over");
  addFiles(e.dataTransfer.files);
};
$("clear").onclick = () => {
  if (state.busy || state.importing) return;
  pauseAll();
  currentFiles().forEach((f) => URL.revokeObjectURL(f.url));
  state.files[state.mode] = [];
  renderFiles();
};
$("sort").onchange = (e) => {
  if (state.busy) return;
  if (e.target.value === "name") currentFiles().sort(naturalFileCompare);
  if (e.target.value === "reverse") currentFiles().reverse();
  pauseAll();
  renderFiles();
};
["help", "help-side"].forEach(
  (id) => ($(id).onclick = () => $("help-dialog").showModal()),
);
["close-help", "help-done"].forEach(
  (id) => ($(id).onclick = () => $("help-dialog").close()),
);
$("help-dialog").onclick = (e) => {
  if (e.target === $("help-dialog")) {
    const r = $("help-dialog").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      $("help-dialog").close();
  }
};
$("demo").onclick = async () => {
  if (state.busy || state.importing) return;
  $("demo").disabled = true;
  try {
    if (state.mode === "images") {
      const fs = [];
      for (let i = 0; i < 48; i++) {
        const c = document.createElement("canvas");
        c.width = 640;
        c.height = 360;
        const x = c.getContext("2d");
        x.fillStyle = "#e5f0e8";
        x.fillRect(0, 0, 640, 360);
        x.fillStyle = "#bfd8c7";
        x.beginPath();
        x.arc(
          320 + Math.cos((i / 48) * Math.PI * 2) * 110,
          180 + Math.sin((i / 48) * Math.PI * 2) * 55,
          100,
          0,
          Math.PI * 2,
        );
        x.fill();
        x.fillStyle = "#167d65";
        x.font = "bold 44px sans-serif";
        x.fillText("FrameFlow", 60, 145);
        x.font = "18px sans-serif";
        x.fillText("MAKE EVERY FRAME COUNT", 63, 183);
        x.fillStyle = "#6d9279";
        x.fillText(`FRAME ${String(i + 1).padStart(2, "0")} / 48`, 64, 290);
        const blob = await new Promise((resolve) =>
          c.toBlob(resolve, "image/png"),
        );
        fs.push(
          new File([blob], `frame_${String(i + 1).padStart(3, "0")}.png`, {
            type: "image/png",
          }),
        );
      }
      await addFiles(fs);
    } else {
      const count = state.mode === "split" ? 1 : 2;
      const fs = [];
      for (let i = 0; i < count; i++) {
        const r = await fetch(
          new URL(
            state.mode === "split" ? "./demo-stack.mp4" : `./demo${i + 1}.mp4`,
            import.meta.url,
          ),
        );
        if (!r.ok) throw Error("示例素材加载失败");
        fs.push(
          new File([await r.blob()], `示例片段_${i + 1}.mp4`, {
            type: "video/mp4",
          }),
        );
      }
      await addFiles(fs);
    }
  } catch (e) {
    toast(e.message);
  } finally {
    $("demo").disabled = false;
  }
};
$("folder-pick").onclick = (e) => {
  e.stopPropagation();
  if (!state.busy && !state.importing) $("folder-input").click();
};
$("folder-input").onchange = async (e) => {
  await addFiles(e.target.files);
  e.target.value = "";
};
$("more-files").onclick = () => {
  state.visibleCount += 100;
  renderFiles();
};
window.addEventListener("beforeunload", (e) => {
  if (state.busy) {
    e.preventDefault();
    e.returnValue = "";
  }
});
render();
