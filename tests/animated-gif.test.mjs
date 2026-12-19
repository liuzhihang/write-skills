import assert from "node:assert/strict";
import test from "node:test";

import { readAnimatedGif } from "../plugins/write-skills/skills/write/scripts/lib/animated-gif.mjs";

const twoFrameGif = Buffer.from(
  "R0lGODlhAwAEAIAAAAAAAP///yH5BAAFAAAALAAAAAADAAQAAAIKBEEQBEEQBEEQBQAh+QQABQAAACwAAAAAAwAEAAACCgzDMAzDMAzDMAUAOw==",
  "base64",
);

function createSingleFrameGif() {
  return Buffer.concat([twoFrameGif.subarray(0, 50), Buffer.from([0x3b])]);
}

test("reads dimensions and counts image frames from the GIF block structure", () => {
  assert.deepEqual(readAnimatedGif(twoFrameGif), {width: 3, height: 4, frames: 2});
  assert.deepEqual(readAnimatedGif(new Uint8Array(twoFrameGif)), {width: 3, height: 4, frames: 2});
});

test("rejects static, truncated, spoofed, and malformed GIF blocks", () => {
  const staticGif = createSingleFrameGif();
  const truncated = twoFrameGif.subarray(0, -1);
  const spoofed = Buffer.from("GIF89a" + "not-an-image-block");
  const malformedSubBlock = Buffer.from(twoFrameGif);
  malformedSubBlock[38] = 0x7f;
  const malformedTrailer = Buffer.concat([twoFrameGif, Buffer.from([0x00])]);

  assert.throws(() => readAnimatedGif(staticGif), /at least two image frames/);
  assert.throws(() => readAnimatedGif(truncated), /trailer is missing or truncated/);
  assert.throws(() => readAnimatedGif(spoofed), /unknown block introducer/);
  assert.throws(() => readAnimatedGif(malformedSubBlock), /sub-block is truncated/);
  assert.throws(() => readAnimatedGif(malformedTrailer), /bytes follow the GIF trailer/);
  assert.throws(() => readAnimatedGif(Buffer.from("GIF89a")), /truncated/);
});

test("rejects zero dimensions and empty image-data sub-blocks", () => {
  const zeroWidth = Buffer.from(twoFrameGif);
  zeroWidth[6] = 0;
  zeroWidth[7] = 0;
  const emptyImageData = Buffer.from(twoFrameGif.subarray(0, 40));
  emptyImageData[38] = 0;
  emptyImageData[39] = 0x3b;

  assert.throws(() => readAnimatedGif(zeroWidth), /logical screen dimensions must be positive/);
  assert.throws(() => readAnimatedGif(emptyImageData), /image data is empty/);
});
