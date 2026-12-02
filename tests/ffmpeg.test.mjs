import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildStackCommand,
  buildCropCommand,
  cropRegions,
} from "../dist/processing.js";
const dir = mkdtempSync(path.join(tmpdir(), "frameflow-test-"));
const ff = (args) =>
  execFileSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", ...args],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
const info = (file) =>
  JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
      { encoding: "utf8" },
    ),
  );
const pixel = (file, x, y, time = 0.5) => [
  ...ff([
    "-ss",
    String(time),
    "-i",
    file,
    "-vf",
    `crop=2:2:${x}:${y},scale=1:1`,
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "-",
  ]),
];
const red = path.join(dir, "red.mp4"),
  blue = path.join(dir, "blue.mp4");
ff([
  "-f",
  "lavfi",
  "-i",
  "color=red:size=320x180:rate=24:duration=2",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-c:v",
  "libx264",
  "-c:a",
  "aac",
  "-shortest",
  red,
]);
ff([
  "-f",
  "lavfi",
  "-i",
  "color=blue:size=160x120:rate=30:duration=1",
  "-c:v",
  "libx264",
  blue,
]);
const infos = [
    { duration: 2, audio: true },
    { duration: 1, audio: false },
  ],
  base = {
    cellWidth: 320,
    cellHeight: 180,
    fps: 24,
    fit: "contain",
    duration: "shortest",
    quality: 18,
    audio: "0",
  };
test("spatial stacking + inverse cropping produce correct geometry, colors, duration and audio", () => {
  for (const layout of ["vertical", "horizontal", "grid"]) {
    const out = path.join(dir, layout + ".mp4");
    const grid = layout === "grid";
    const command = buildStackCommand(
      grid ? [red, blue, red] : [red, blue],
      grid ? [...infos, infos[0]] : infos,
      { ...base, layout, columns: 2 },
      out,
    );
    ff(command.args);
    const p = info(out),
      v = p.streams.find((s) => s.codec_type === "video");
    assert.deepEqual(
      [v.width, v.height],
      [command.plan.width, command.plan.height],
    );
    assert.ok(Math.abs(Number(p.format.duration) - 1) < 0.15);
    assert.ok(p.streams.some((s) => s.codec_type === "audio"));
    const a = pixel(out, 160, 90),
      b = pixel(
        out,
        layout === "vertical" ? 160 : 480,
        layout === "vertical" ? 270 : 90,
      );
    assert.ok(a[0] > 180 && a[2] < 50);
    assert.ok(b[2] > 180 && b[0] < 50);
    if (!grid) {
      const regions = cropRegions(v.width, v.height, {
        layout,
        count: 2,
        boundaryUnit: "percent",
        ratio: 50,
      });
      for (let i = 0; i < 2; i++) {
        const dst = path.join(dir, layout + i + ".mp4");
        ff(
          buildCropCommand(out, regions[i], { quality: 18, audio: true }, dst),
        );
        const c = info(dst);
        const cv = c.streams.find((s) => s.codec_type === "video");
        assert.deepEqual([cv.width, cv.height], [320, 180]);
        assert.ok(Math.abs(Number(c.format.duration) - 1) < 0.15);
      }
    }
  }
});
test("longest mode freezes the short video through the final second", () => {
  const out = path.join(dir, "longest.mp4");
  ff(
    buildStackCommand(
      [red, blue],
      infos,
      { ...base, layout: "vertical", duration: "longest", audio: "mix" },
      out,
    ).args,
  );
  assert.ok(Math.abs(Number(info(out).format.duration) - 2) < 0.15);
  const last = pixel(out, 160, 270, 1.8);
  assert.ok(last[2] > 180 && last[0] < 50);
});
test.after(() => rmSync(dir, { recursive: true, force: true }));
