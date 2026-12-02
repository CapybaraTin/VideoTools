/** Pure geometry and FFmpeg command builders shared by the UI and tests. */
export function even(value) {
  return Math.floor(Number(value) / 2) * 2;
}
function integer(value, min, label) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min)
    throw new Error(`${label}必须是至少 ${min} 的整数`);
  return n;
}
export function layoutPlan(count, settings) {
  integer(count, 2, "视频数量");
  const width = integer(settings.cellWidth, 2, "单格宽度");
  const height = integer(settings.cellHeight, 2, "单格高度");
  if (width % 2 || height % 2) throw new Error("单格宽度和高度必须是偶数");
  const cols =
    settings.layout === "vertical"
      ? 1
      : settings.layout === "horizontal"
        ? count
        : integer(settings.columns, 1, "网格列数");
  if (cols > count) throw new Error("网格列数不能超过视频数量");
  const rows = Math.ceil(count / cols);
  return {
    cols,
    rows,
    width: cols * width,
    height: rows * height,
    cells: Array.from({ length: count }, (_, i) => ({
      x: (i % cols) * width,
      y: Math.floor(i / cols) * height,
      width,
      height,
    })),
  };
}
export function cropRegions(width, height, settings) {
  width = integer(width, 2, "原视频宽度");
  height = integer(height, 2, "原视频高度");
  let regions;
  if (settings.layout === "custom") {
    if (!settings.regions.trim()) throw new Error("请输入至少一个裁切区域");
    regions = settings.regions
      .trim()
      .split(/\n/)
      .filter((x) => x.trim())
      .map((line, i) => {
        const nums = line
          .trim()
          .split(/[,，\s]+/)
          .map(Number);
        if (nums.length !== 4 || nums.some((n) => !Number.isSafeInteger(n)))
          throw new Error(`第 ${i + 1} 行应为四个整数：x, y, 宽, 高`);
        return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
      });
  } else {
    const grid = settings.layout === "grid";
    const cols = grid
      ? integer(settings.columns, 1, "列数")
      : settings.layout === "horizontal"
        ? integer(settings.count, 2, "区域数量")
        : 1;
    const rows = grid
      ? integer(settings.rows, 1, "行数")
      : settings.layout === "vertical"
        ? integer(settings.count, 2, "区域数量")
        : 1;
    if (cols * rows < 2) throw new Error("请至少划分两个区域");
    if (cols > Math.floor(width / 2) || rows > Math.floor(height / 2))
      throw new Error("区域过多，每个区域至少需要 2 × 2 像素");
    // Every boundary shares the same even coordinate, preventing gaps or overlap.
    const xs = Array.from({ length: cols + 1 }, (_, i) =>
      even((width * i) / cols),
    );
    const ys = Array.from({ length: rows + 1 }, (_, i) =>
      even((height * i) / rows),
    );
    if (!grid && Number(settings.count) === 2) {
      const axis = settings.layout === "vertical" ? height : width;
      const boundary =
        settings.boundaryUnit === "px"
          ? Number(settings.boundary)
          : (axis * Number(settings.ratio)) / 100;
      if (!Number.isFinite(boundary) || boundary < 2 || boundary > axis - 2)
        throw new Error("分界线必须位于画面内部，每侧至少保留 2 像素");
      if (settings.layout === "vertical") ys[1] = even(boundary);
      else xs[1] = even(boundary);
    }
    regions = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        regions.push({
          x: xs[c],
          y: ys[r],
          width: xs[c + 1] - xs[c],
          height: ys[r + 1] - ys[r],
        });
  }
  return regions.map((r, i) => {
    if (
      r.x < 0 ||
      r.y < 0 ||
      r.width < 2 ||
      r.height < 2 ||
      r.x + r.width > width ||
      r.y + r.height > height
    )
      throw new Error(`区域 ${i + 1} 超出画面范围，或尺寸小于 2 像素`);
    if ([r.x, r.y, r.width, r.height].some((n) => n % 2))
      throw new Error(`区域 ${i + 1} 的坐标和尺寸请使用偶数，以兼容 H.264`);
    return { ...r, index: i + 1 };
  });
}
export const videoEncoder = (quality) => [
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-crf",
  String(quality),
  "-pix_fmt",
  "yuv420p",
  "-threads",
  "1",
];
export function buildStackCommand(
  paths,
  infos,
  settings,
  output = "output.mp4",
) {
  const plan = layoutPlan(paths.length, settings);
  const fps = integer(settings.fps, 1, "帧率");
  if (fps > 120) throw new Error("帧率不能超过 120");
  const durations = infos.map((i) => i.duration);
  if (durations.some((d) => !Number.isFinite(d) || d <= 0))
    throw new Error("无法读取某个视频的有效时长");
  const duration = (settings.duration === "longest" ? Math.max : Math.min)(
    ...durations,
  );
  const args = paths.flatMap((path) => ["-i", path]);
  const filters = [];
  paths.forEach((_, i) => {
    const cell = plan.cells[i];
    const w = cell.width,
      h = cell.height;
    const fit =
      settings.fit === "cover"
        ? `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
        : `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
    const padding =
      settings.duration === "longest"
        ? `,tpad=stop_mode=clone:stop_duration=${Math.max(0, duration - infos[i].duration) + 1}`
        : "";
    filters.push(
      `[${i}:v:0]setpts=PTS-STARTPTS,${fit},setsar=1,fps=${fps}${padding},trim=duration=${duration}[v${i}]`,
    );
  });
  const positions = plan.cells.map((c) => `${c.x}_${c.y}`).join("|");
  filters.push(
    paths.map((_, i) => `[v${i}]`).join("") +
      `xstack=inputs=${paths.length}:layout=${positions}:fill=black:shortest=1[vout]`,
  );
  const audio = [];
  if (settings.audio === "mix")
    infos.forEach((info, i) => {
      if (info.audio) audio.push(i);
    });
  else if (settings.audio !== "none") {
    const i = Number(settings.audio);
    if (Number.isInteger(i) && infos[i]?.audio) audio.push(i);
  }
  audio.forEach((i) =>
    filters.push(
      `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,apad,atrim=duration=${duration}[a${i}]`,
    ),
  );
  if (audio.length > 1)
    filters.push(
      audio.map((i) => `[a${i}]`).join("") +
        `amix=inputs=${audio.length}:duration=longest:normalize=1[aout]`,
    );
  args.push(
    "-filter_complex_threads",
    "1",
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[vout]",
  );
  if (audio.length)
    args.push(
      "-map",
      audio.length > 1 ? "[aout]" : `[a${audio[0]}]`,
      "-c:a",
      "aac",
      "-b:a",
      "128k",
    );
  else args.push("-an");
  args.push(
    "-t",
    String(duration),
    ...videoEncoder(settings.quality),
    "-movflags",
    "+faststart",
    output,
  );
  return { args, plan, duration };
}
export function buildCropCommand(path, region, settings, output) {
  return [
    "-i",
    path,
    "-map",
    "0:v:0",
    ...(settings.audio
      ? ["-map", "0:a?", "-c:a", "aac", "-b:a", "128k"]
      : ["-an"]),
    "-vf",
    `crop=${region.width}:${region.height}:${region.x}:${region.y},setsar=1`,
    ...videoEncoder(settings.quality),
    "-movflags",
    "+faststart",
    output,
  ];
}
/** File names may have an empty MIME type when selected via a directory picker. */
export function isImage(file) {
  return (
    /^image\/(jpeg|png|webp|bmp|gif)$/.test(file.type) ||
    /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name)
  );
}
export function relativeName(file) {
  return file.webkitRelativePath || file.relativePath || file.name;
}
export function naturalFileCompare(a, b) {
  return relativeName(a.file || a).localeCompare(
    relativeName(b.file || b),
    undefined,
    { numeric: true },
  );
}
