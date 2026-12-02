import test from "node:test";
import assert from "node:assert/strict";
import {
  layoutPlan,
  cropRegions,
  buildStackCommand,
  isImage,
  naturalFileCompare,
} from "../dist/processing.js";
const split = {
  layout: "vertical",
  count: 2,
  ratio: 50,
  boundaryUnit: "percent",
};
test("two video spatial canvas dimensions", () => {
  assert.equal(
    layoutPlan(2, { layout: "vertical", cellWidth: 640, cellHeight: 360 })
      .height,
    720,
  );
  assert.equal(
    layoutPlan(2, { layout: "horizontal", cellWidth: 640, cellHeight: 360 })
      .width,
    1280,
  );
  const p = layoutPlan(3, {
    layout: "grid",
    columns: 2,
    cellWidth: 640,
    cellHeight: 360,
  });
  assert.deepEqual(
    [p.width, p.height, p.cells[2].x, p.cells[2].y],
    [1280, 720, 0, 360],
  );
});
test("up/down and left/right crops cover the source once", () => {
  const rs = cropRegions(1280, 720, split);
  assert.deepEqual(
    rs.map((r) => [r.x, r.y, r.width, r.height]),
    [
      [0, 0, 1280, 360],
      [0, 360, 1280, 360],
    ],
  );
  const sides = cropRegions(1280, 720, { ...split, layout: "horizontal" });
  assert.equal(sides[1].x, 640);
  assert.equal(sides[1].width, 640);
});
test("unequal boundary, pixel boundary and odd frame edges", () => {
  assert.equal(cropRegions(1280, 720, { ...split, ratio: 25 })[1].y, 180);
  assert.equal(
    cropRegions(1280, 720, { ...split, boundaryUnit: "px", boundary: 200 })[1]
      .height,
    520,
  );
  const r = cropRegions(1299, 1061, split);
  assert.equal(r[1].y + r[1].height, 1060);
  assert.equal(r[0].width, 1298);
});
test("grid and custom rectangles", () => {
  const r = cropRegions(640, 720, { layout: "grid", rows: 2, columns: 2 });
  assert.equal(r.length, 4);
  assert.deepEqual([r[3].x, r[3].y], [320, 360]);
  assert.equal(
    cropRegions(640, 720, {
      layout: "custom",
      regions: "0, 0, 640, 360\n0, 360, 640, 360",
    }).length,
    2,
  );
  assert.throws(() =>
    cropRegions(640, 720, { layout: "custom", regions: "0, 0, 642, 360" }),
  );
  assert.throws(() =>
    cropRegions(640, 720, { layout: "custom", regions: "1, 0, 100, 100" }),
  );
  assert.throws(() => cropRegions(640, 720, { ...split, ratio: 100 }));
});
test("folder names naturally sorted including empty MIME and large files", () => {
  const files = [
    {
      name: "frame10.PNG",
      type: "",
      webkitRelativePath: "frames/frame10.PNG",
      size: 500 * 1024 * 1024,
    },
    {
      name: "frame2.png",
      type: "image/png",
      webkitRelativePath: "frames/frame2.png",
    },
    { name: "note.txt", type: "text/plain" },
  ];
  const images = files.filter(isImage).sort(naturalFileCompare);
  assert.equal(images.length, 2);
  assert.equal(images[0].name, "frame2.png");
  assert.equal(images[1].size, 500 * 1024 * 1024);
});
test("stack duration is min/max, never sum; silent source gives no audio map", () => {
  const s = {
    layout: "vertical",
    cellWidth: 640,
    cellHeight: 360,
    fps: 24,
    duration: "shortest",
    audio: "1",
    quality: 23,
  };
  const infos = [
    { duration: 6, audio: true },
    { duration: 4, audio: false },
  ];
  const a = buildStackCommand(["a", "b"], infos, s);
  assert.equal(a.duration, 4);
  assert.ok(a.args.includes("-an"));
  assert.equal(
    buildStackCommand(["a", "b"], infos, { ...s, duration: "longest" })
      .duration,
    6,
  );
});
