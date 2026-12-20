import assert from "node:assert/strict";
import {runTool} from "../plugins/write-skills/skills/write/scripts/lib/services.mjs";
import test from "node:test";

import {assertEquivalentGif, assertGifDecodable} from "../plugins/write-skills/skills/write/scripts/lib/gif-equivalence.mjs";

function hasDecoder() {
  try { return ["ffprobe", "ffmpeg"].every(tool => runTool(tool, ["-version"]).status === 0); }
  catch { return false; }
}
const mediaTools = {skip: !hasDecoder() && "ffmpeg and ffprobe are required for real decoding"};

function tinyGif({
  frameData = [[0x44, 0x01], [0x4c, 0x01]],
  delayCentiseconds = 10,
  loopCount = 0,
  secondColor = [255, 255, 255],
} = {}) {
  const screen = Buffer.alloc(7);
  screen.writeUInt16LE(1, 0);
  screen.writeUInt16LE(1, 2);
  screen[4] = 0x80;
  const palette = Buffer.from([0, 0, 0, ...secondColor]);
  const loopExtension = Buffer.from([
    0x21, 0xff, 0x0b,
    ...Buffer.from("NETSCAPE2.0", "ascii"),
    0x03, 0x01, loopCount & 0xff, (loopCount >>> 8) & 0xff, 0x00,
  ]);
  const frame = (data) => {
    const descriptor = Buffer.alloc(10);
    descriptor[0] = 0x2c;
    descriptor.writeUInt16LE(1, 5);
    descriptor.writeUInt16LE(1, 7);
    return Buffer.concat([
      Buffer.from([
        0x21, 0xf9, 0x04, 0x00,
        delayCentiseconds & 0xff,
        (delayCentiseconds >>> 8) & 0xff,
        0x00, 0x00,
      ]),
      descriptor,
      Buffer.from([0x02, data.length, ...data, 0x00]),
    ]);
  };
  return Buffer.concat([
    Buffer.from("GIF89a", "ascii"),
    screen,
    palette,
    loopExtension,
    ...frameData.map(frame),
    Buffer.from([0x3b]),
  ]);
}

function corruptFirstFrameLzw(gif) {
  const corrupted = Buffer.from(gif);
  const imageData = corrupted.indexOf(Buffer.from([0x02, 0x02, 0x44, 0x01]));
  assert.notEqual(imageData, -1);
  corrupted[imageData + 2] = 0xff;
  corrupted[imageData + 3] = 0xff;
  return corrupted;
}

function assertGifRejection(source, remote, pattern) {
  assert.throws(() => assertEquivalentGif(source, remote), (error) => {
    assert.equal(error.code, "GIF_NOT_EQUIVALENT");
    assert.match(error.message, pattern);
    return true;
  });
}

test("uses a hash-identity fast path for the same valid animated GIF bytes", mediaTools, () => {
  const gif = tinyGif();
  assert.deepEqual(assertGifDecodable(gif), {width: 1, height: 1, frames: 2});
  const evidence = assertEquivalentGif(gif, gif);

  assert.equal(evidence.format, "wechat-article-gif-equivalence/v1");
  assert.equal(evidence.equivalent, true);
  assert.equal(evidence.exactBytes, true);
  assert.equal(evidence.source.sha256, evidence.remote.sha256);
  assert.deepEqual(evidence.source.frameDelayCentiseconds, [10, 10]);
  assert.equal(evidence.source.loopCount, 0);
  assert.equal(evidence.comparison.method, "sha256-identical/v1");
  assert.equal(evidence.comparison.pixelFramesDecoded, false);
});

test("decodes same-byte GIFs before accepting the hash-identity fast path", () => {
  const malformedLzw = corruptFirstFrameLzw(tinyGif());

  assert.throws(() => assertGifDecodable(malformedLzw), (error) => {
    assert.equal(error.code, "GIF_NOT_EQUIVALENT");
    assert.match(error.message, /invalid first LZW code|invalid LZW dictionary code|LZW data/);
    return true;
  });
  assertGifRejection(malformedLzw, malformedLzw, /invalid first LZW code|invalid LZW dictionary code|LZW data/);
});

test("accepts a palette-quantized transcode with framewise pixel and timing evidence", mediaTools, () => {
  const source = tinyGif();
  const remote = tinyGif({secondColor: [250, 252, 255]});
  const evidence = assertEquivalentGif(source, remote);

  assert.equal(evidence.equivalent, true);
  assert.equal(evidence.exactBytes, false);
  assert.notEqual(evidence.source.sha256, evidence.remote.sha256);
  assert.equal(evidence.comparison.method, "ffmpeg-rgba-framewise/v1");
  assert.equal(evidence.comparison.pixelFramesDecoded, true);
  assert.equal(evidence.comparison.frames.length, 2);
  assert.deepEqual(evidence.source.frameDelayCentiseconds, evidence.remote.frameDelayCentiseconds);
  assert.equal(evidence.comparison.totalDurationDifferenceMs, 0);
});

test("rejects wrong-order, wrong-loop, wrong-delay, and wrong-aspect GIFs", mediaTools, () => {
  const source = tinyGif();
  const reversedFrames = tinyGif({frameData: [[0x4c, 0x01], [0x44, 0x01]]});
  const differentLoop = tinyGif({loopCount: 1});
  const differentDelay = tinyGif({delayCentiseconds: 20});
  const zeroVersusDefaultDelay = tinyGif({delayCentiseconds: 0});
  const differentAspect = Buffer.from(source);
  differentAspect.writeUInt16LE(2, 6);

  assertGifRejection(source, reversedFrames, /material visible-pixel difference/);
  assertGifRejection(source, tinyGif({frameData: [[0x44, 1], [0x44, 1]]}), /frame 2 has a material/);
  assertGifRejection(source, differentLoop, /loop counts differ/);
  assertGifRejection(source, differentDelay, /raw per-frame delay controls differ/);
  assertGifRejection(zeroVersusDefaultDelay, source, /raw per-frame delay controls differ/);
  assertGifRejection(source, differentAspect, /aspect ratios differ/);
});

test("rejects non-GIF, single-frame, and over-limit animations", () => {
  const source = tinyGif();
  const single = tinyGif({frameData: [[0x44, 1]]});
  const tooMany = tinyGif({frameData: Array(301).fill([0x44, 1])});
  assertGifRejection(source, Buffer.from("not a GIF at all"), /signature is not/);
  assertGifRejection(source, single, /at least two image frames/);
  assertGifRejection(source, tooMany, /frame-count verification limit/);
  assert.throws(() => assertGifDecodable("image.gif"), /Buffer or Uint8Array/);
});

test("rejects identical GIFs when the decoder tools are unavailable and preserves the input", () => {
  const gif = tinyGif();
  const before = Buffer.from(gif);
  if (!mediaTools.skip) assertGifDecodable(gif);
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = "";
    assertGifRejection(gif, gif, /ffprobe could not run/);
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  }
  assert.deepEqual(gif, before);
});

test("bounds size, decoded input work, and malformed GIF endings before decoding", () => {
  const gif = tinyGif();
  const oversized = Buffer.concat([gif, Buffer.alloc(10 * 1024 * 1024)]);
  const hugeCanvas = Buffer.from(gif);
  hugeCanvas.writeUInt16LE(8192, 6);
  hugeCanvas.writeUInt16LE(8192, 8);
  const malformedTrailer = Buffer.from(gif);
  malformedTrailer[malformedTrailer.length - 1] = 0x00;

  assertGifRejection(oversized, oversized, /no larger than/);
  assertGifRejection(hugeCanvas, hugeCanvas, /decoded-input pixel budget/);
  assertGifRejection(malformedTrailer, malformedTrailer, /unknown block introducer/);
});

test("compares all frames while fitting a proportionally resized canvas to the budget", mediaTools, () => {
  function canvas(width, height) {
    const frames = Array.from({length: 32}, (_, index) => [index % 2 ? 0x44 : 0x4c, 0x01]);
    const bytes = tinyGif({frameData: frames});
    bytes.writeUInt16LE(width, 6);
    bytes.writeUInt16LE(height, 8);
    return bytes;
  }
  const {comparison} = assertEquivalentGif(canvas(2048, 1024), canvas(1024, 512));
  assert.equal(comparison.downsampled, true);
  assert.ok(comparison.comparedPixels <= 14_000_000);
  assert.equal(comparison.frames.length, 32);
  assert.equal(comparison.timingFrames.length, 32);
});

test("a transparent first frame is not equivalent to white on a dark page", mediaTools, () => {
  const white = tinyGif({frameData: [[0x4c, 1],[0x44, 1]]});
  const clear = Buffer.from(white);
  const control = clear.indexOf(Buffer.from([0x21,0xf9,0x04]));
  clear[control + 3] = 1;
  clear[control + 6] = 1;
  assertGifRejection(clear, white, /visible-pixel/);
});

test("a one-pixel CDN thumbnail cannot hide a moving high-contrast image", mediaTools, () => {
  const pixels = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i % 128 < 64) === (i < 128 * 128) ? 0 : 255;
  const encoded = runTool("ffmpeg", ["-v","error","-protocol_whitelist","pipe","-f","rawvideo",
    "-pix_fmt","gray","-s","128x128","-framerate","10","-i","pipe:0","-f","gif","pipe:1"], {input:pixels});
  assert.equal(encoded.status, 0);
  const flat = tinyGif({frameData:[[0x4c,1],[0x4c,1]], secondColor:[128,128,128]});
  assertGifRejection(encoded.stdout, flat, /visible-pixel/);
});
