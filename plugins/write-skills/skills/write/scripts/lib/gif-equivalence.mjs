import crypto from "node:crypto";
import {runTool as runSystemTool} from "./services.mjs";

import {readAnimatedGif} from "./animated-gif.mjs";

// Retained for compatibility with existing comparison records.
const FORMAT = "wechat-article-gif-equivalence/v1";
const MAX_GIF_BYTES = 10 * 1024 * 1024;
const MAX_DIMENSION = 8192;
const MAX_FRAMES = 300;
const MAX_INPUT_PIXELS = 100_000_000;
const MAX_COMPARISON_PIXELS = 14_000_000;
const MAX_RAW_OUTPUT_BYTES = 64 * 1024 * 1024;
const PROCESS_TIMEOUT_MS = 15_000;
const ASPECT_RATIO_RELATIVE_LIMIT = 0.001;
const TIMING_TOLERANCE_MS = 5;
const TOTAL_TIMING_TOLERANCE_MS = 20;
const PIXEL_LIMITS = {
  meanAbsoluteRgbError: 8,
  p99MaxChannelError: 80,
  pixelsAbove48Ratio: 0.08,
};

function fail(message) {
  const error = new Error(message);
  error.code = "GIF_NOT_EQUIVALENT";
  throw error;
}

function asGifBuffer(value, label) {
  if (value instanceof Uint8Array) {
    // A worker could mutate shared bytes after the structural checks.
    if (value.buffer instanceof SharedArrayBuffer && value.length <= MAX_GIF_BYTES) return Buffer.from(value);
    if (Buffer.isBuffer(value)) return value;
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  fail(`${label} must be a Buffer or Uint8Array.`);
}

function validateLzwData(data, minimumCodeSize, expectedPixels, label) {
  const clearCode = 1 << minimumCodeSize;
  const endCode = clearCode + 1;
  const lengths = new Uint32Array(4096);
  for (let code = 0; code < clearCode; code += 1) {
    lengths[code] = 1;
  }

  let bitOffset = 0;
  let codeSize = minimumCodeSize + 1;
  let nextCode = endCode + 1;
  let previousCode = -1;
  let previousLength = 0;
  let outputPixels = 0;
  let sawEnd = false;
  const readCode = () => {
    if (bitOffset + codeSize > data.length * 8) return null;
    let code = 0;
    for (let bit = 0; bit < codeSize; bit += 1) {
      const absoluteBit = bitOffset + bit;
      if (data[absoluteBit >>> 3] & (1 << (absoluteBit & 7))) code |= 1 << bit;
    }
    bitOffset += codeSize;
    return code;
  };

  while (true) {
    const code = readCode();
    if (code === null) break;
    if (code === clearCode) {
      codeSize = minimumCodeSize + 1;
      nextCode = endCode + 1;
      previousCode = -1;
      previousLength = 0;
      continue;
    }
    if (code === endCode) {
      sawEnd = true;
      break;
    }

    let entryLength;
    if (previousCode < 0) {
      if (code >= clearCode) fail(`${label} has an invalid first LZW code.`);
      entryLength = 1;
    } else if (code < nextCode && (code < clearCode || (code > endCode && lengths[code] > 0))) {
      entryLength = lengths[code];
    } else if (code === nextCode && nextCode < 4096) {
      entryLength = previousLength + 1;
    } else {
      fail(`${label} has an invalid LZW dictionary code.`);
    }

    outputPixels += entryLength;
    if (outputPixels > expectedPixels) fail(`${label} LZW data expands beyond its image frame.`);

    if (previousCode >= 0 && nextCode < 4096) {
      lengths[nextCode] = previousLength + 1;
      nextCode += 1;
      if (nextCode === (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    previousCode = code;
    previousLength = entryLength;
  }

  if (!sawEnd) fail(`${label} LZW data has no end code.`);
  if (outputPixels !== expectedPixels) fail(`${label} LZW data decodes to ${outputPixels} pixels; expected ${expectedPixels}.`);
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function inspectGif(buffer, label) {
  let structure;
  try {
    structure = readAnimatedGif(buffer);
  } catch (error) {
    fail(`${label} is not a well-formed multi-frame GIF structure: ${error.message}`);
  }

  const {width, height, frames} = structure;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || frames > MAX_FRAMES) {
    fail(`${label} GIF exceeds the dimension or frame-count verification limit.`);
  }
  if (width * height * frames > MAX_INPUT_PIXELS) {
    fail(`${label} GIF exceeds the decoded-input pixel budget.`);
  }

  // readAnimatedGif already checked the block sizes, terminators, color
  // tables and trailer. This pass extracts the animation controls and checks
  // the LZW output length for every image, including on the identity path.
  let offset = 13;
  const skipColorTable = (flags) => {
    if (flags & 0x80) offset += (1 << ((flags & 7) + 1)) * 3;
  };
  const skipSubBlocks = () => {
    while (buffer[offset]) offset += buffer[offset] + 1;
    offset++;
  };
  skipColorTable(buffer[10]);

  const frameDelayCentiseconds = [];
  let imagePixelFrames = 0;
  let pendingDelay = null;
  let loopCount = null;
  while (buffer[offset] !== 0x3b) {
    const marker = buffer[offset++];
    if (marker === 0x21) {
      const type = buffer[offset++];
      if (type === 0xf9) {
        pendingDelay = buffer.readUInt16LE(offset + 2);
      } else if (type === 0xff) {
        const application = buffer.toString("latin1", offset + 1, offset + 12);
        if (application === "NETSCAPE2.0" || application === "ANIMEXTS1.0") {
          if (buffer[offset + 12] !== 3 || buffer[offset + 13] !== 1) {
            fail(`${label} has a malformed animation loop extension.`);
          }
          if (loopCount !== null) fail(`${label} has multiple animation loop extensions.`);
          loopCount = buffer.readUInt16LE(offset + 14);
        }
      } else if (type === 0x01) {
        pendingDelay = null;
      }
      skipSubBlocks();
      continue;
    }

    const imageWidth = buffer.readUInt16LE(offset + 4);
    const imageHeight = buffer.readUInt16LE(offset + 6);
    if (imageWidth > MAX_DIMENSION || imageHeight > MAX_DIMENSION) {
      fail(`${label} GIF exceeds the dimension or frame-count verification limit.`);
    }
    imagePixelFrames += imageWidth * imageHeight;
    if (imagePixelFrames > MAX_INPUT_PIXELS) fail(`${label} GIF exceeds the decoded-input pixel budget.`);
    const flags = buffer[offset + 8];
    offset += 9;
    skipColorTable(flags);
    const minimumCodeSize = buffer[offset++];
    const start = offset;
    skipSubBlocks();
    // Allocate once, even for a GIF with many one-byte sub-blocks.
    const data = Buffer.allocUnsafe(offset - start);
    let bytes = 0;
    for (let cursor = start; buffer[cursor];) {
      const size = buffer[cursor++];
      buffer.copy(data, bytes, cursor, cursor + size);
      bytes += size;
      cursor += size;
    }
    validateLzwData(data.subarray(0, bytes), minimumCodeSize, imageWidth * imageHeight, label);
    frameDelayCentiseconds.push(pendingDelay);
    pendingDelay = null;
  }
  return {width, height, frames, frameDelayCentiseconds, loopCount};
}

function runTool(command, args, input, {maxBuffer, label}) {
  let result;
  try {
    result = runSystemTool(command, args, {input, timeout: PROCESS_TIMEOUT_MS, maxBuffer, windowsHide: true});
  } catch {
    fail(`${label} could not run. Check the system media tools.`);
  }
  if (result.error?.code === "ETIMEDOUT") fail(`${label} timed out after ${PROCESS_TIMEOUT_MS} ms.`);
  if (result.error || result.status !== 0) fail(`${label} failed to decode the GIF within its limits.`);
  return result.stdout;
}

function probeGif(buffer, metadata, label, {requireTiming = true} = {}) {
  const stdout = runTool("ffprobe", [
    "-v", "error",
    "-protocol_whitelist", "pipe",
    "-f", "gif",
    "-ignore_loop", "1",
    "-select_streams", "v:0",
    "-show_entries", "stream=codec_name,width,height:frame=best_effort_timestamp_time,duration_time,pkt_duration_time",
    "-show_frames",
    "-of", "json",
    "pipe:0",
  ], buffer, {maxBuffer: 8 * 1024 * 1024, label: `${label} ffprobe`});

  let result;
  try {
    result = JSON.parse(stdout.toString("utf8"));
  } catch {
    fail(`${label} ffprobe returned invalid JSON.`);
  }
  const stream = result.streams?.[0];
  const frames = result.frames;
  if (
    !stream
    || stream.codec_name !== "gif"
    || Number(stream.width) !== metadata.width
    || Number(stream.height) !== metadata.height
    || !Array.isArray(frames)
    || frames.length !== metadata.frames
  ) {
    fail(`${label} ffprobe disagrees with the GIF block structure.`);
  }

  const starts = [];
  const durations = [];
  for (const [index, frame] of frames.entries()) {
    if (!requireTiming) continue;
    const start = Number(frame.best_effort_timestamp_time);
    const duration = Number(frame.duration_time ?? frame.pkt_duration_time);
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) {
      fail(`${label} frame ${index + 1} has no finite presentation time or duration.`);
    }
    starts.push(start * 1000);
    durations.push(duration * 1000);
  }
  return {starts, durations};
}

function decodeGif(buffer, metadata, width, height, label) {
  const frameBytes = width * height * 4;
  const expectedBytes = frameBytes * metadata.frames;
  if (expectedBytes > MAX_RAW_OUTPUT_BYTES) fail(`${label} exceeds the raw-frame decoding budget.`);

  const scale = metadata.width === width && metadata.height === height
    ? "format=rgba"
    : `scale=${width}:${height}:flags=lanczos,format=rgba`;
  const stdout = runTool("ffmpeg", [
    "-hide_banner", "-v", "error",
    "-threads", "1",
    "-filter_threads", "1",
    "-protocol_whitelist", "pipe",
    "-f", "gif",
    "-ignore_loop", "1",
    "-i", "pipe:0",
    "-an", "-sn",
    "-vf", scale,
    "-fps_mode", "passthrough",
    "-f", "rawvideo",
    "-pix_fmt", "rgba",
    "pipe:1",
  ], buffer, {maxBuffer: MAX_RAW_OUTPUT_BYTES, label: `${label} ffmpeg`});
  if (stdout.length !== expectedBytes) {
    fail(`${label} decoded ${Math.floor(stdout.length / frameBytes)} frames; expected ${metadata.frames}.`);
  }
  return stdout;
}

function boundedDecodeSize(metadata) {
  const pixelFrames = metadata.width * metadata.height * metadata.frames;
  const scale = pixelFrames > MAX_COMPARISON_PIXELS
    ? Math.sqrt(MAX_COMPARISON_PIXELS / pixelFrames)
    : 1;
  return {
    width: Math.max(1, Math.floor(metadata.width * scale)),
    height: Math.max(1, Math.floor(metadata.height * scale)),
  };
}

function verifyDecoding(buffer, metadata, label) {
  probeGif(buffer, metadata, label, {requireTiming: false});
  const {width, height} = boundedDecodeSize(metadata);
  decodeGif(buffer, metadata, width, height, label);
}

export function assertGifDecodable(value, label = "GIF") {
  const buffer = asGifBuffer(value, label);
  if (!buffer.length) fail(`${label} must be non-empty.`);
  if (buffer.length > MAX_GIF_BYTES) fail(`${label} must be no larger than ${MAX_GIF_BYTES} bytes.`);
  const metadata = inspectGif(buffer, label);
  verifyDecoding(buffer, metadata, label);
  return {width: metadata.width, height: metadata.height, frames: metadata.frames};
}

function round(value, places = 4) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function sameValues(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function framePixelMetrics(source, remote, sourceOffset, remoteOffset, pixelCount) {
  let channelDifference = 0;
  let pixelsAbove48 = 0;
  const differences = new Uint32Array(256);

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const sourceIndex = sourceOffset + pixel * 4;
    const remoteIndex = remoteOffset + pixel * 4;
    const sourceAlpha = source[sourceIndex + 3] / 255;
    const remoteAlpha = remote[remoteIndex + 3] / 255;
    let maximumDifference = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      // The largest error over any background occurs at black or white.
      const black = source[sourceIndex + channel] * sourceAlpha - remote[remoteIndex + channel] * remoteAlpha;
      const white = black + 255 * (remoteAlpha - sourceAlpha);
      const difference = Math.max(Math.abs(black), Math.abs(white));
      channelDifference += difference;
      maximumDifference = Math.max(maximumDifference, difference);
    }
    const bucket = Math.min(255, Math.round(maximumDifference));
    differences[bucket] += 1;
    if (maximumDifference > 48) pixelsAbove48 += 1;
  }

  let cumulative = 0;
  let p99 = 0;
  for (let value = 0; value < differences.length; value += 1) {
    cumulative += differences[value];
    if (cumulative >= pixelCount * 0.99) {
      p99 = value;
      break;
    }
  }
  return {
    meanAbsoluteRgbError: channelDifference / (pixelCount * 3),
    p99MaxChannelError: p99,
    pixelsAbove48Ratio: pixelsAbove48 / pixelCount,
  };
}

function metadataRecord(buffer, metadata) {
  return {
    sha256: sha256(buffer),
    bytes: buffer.length,
    width: metadata.width,
    height: metadata.height,
    frames: metadata.frames,
    frameDelayCentiseconds: metadata.frameDelayCentiseconds,
    loopCount: metadata.loopCount,
  };
}

export function assertEquivalentGif(sourceBuffer, remoteBuffer) {
  const source = asGifBuffer(sourceBuffer, "Source GIF");
  const remote = asGifBuffer(remoteBuffer, "Remote GIF");
  if (!source.length || !remote.length) fail("GIF inputs must be non-empty.");
  if (source.length > MAX_GIF_BYTES || remote.length > MAX_GIF_BYTES) {
    fail(`GIF inputs must each be no larger than ${MAX_GIF_BYTES} bytes.`);
  }

  const sourceInfo = inspectGif(source, "Source GIF");
  const remoteInfo = inspectGif(remote, "Remote GIF");

  const sourceRecord = metadataRecord(source, sourceInfo);
  const remoteRecord = metadataRecord(remote, remoteInfo);
  const exactBytes = source.length === remote.length && source.equals(remote);
  if (exactBytes) {
    verifyDecoding(source, sourceInfo, "Source GIF");
    return {
      format: FORMAT,
      equivalent: true,
      exactBytes: true,
      source: sourceRecord,
      remote: remoteRecord,
      comparison: {
        method: "sha256-identical/v1",
        pixelFramesDecoded: false,
        frameTimingCheckedByByteIdentity: true,
        loopCheckedByByteIdentity: true,
      },
    };
  }

  if (sourceInfo.frames !== remoteInfo.frames) fail("GIF frame counts differ.");
  if (sourceInfo.loopCount !== remoteInfo.loopCount) fail("GIF loop counts differ.");
  if (!sameValues(sourceInfo.frameDelayCentiseconds, remoteInfo.frameDelayCentiseconds)) {
    fail("GIF raw per-frame delay controls differ.");
  }

  const sourceAspectRatio = sourceInfo.width / sourceInfo.height;
  const remoteAspectRatio = remoteInfo.width / remoteInfo.height;
  const aspectRatioRelativeError = Math.abs(sourceAspectRatio - remoteAspectRatio) / sourceAspectRatio;
  if (aspectRatioRelativeError > ASPECT_RATIO_RELATIVE_LIMIT) fail("GIF aspect ratios differ beyond the proportional-resize tolerance.");

  // Never let a thumbnail set the comparison resolution for the original.
  const fullWidth = Math.max(sourceInfo.width, remoteInfo.width);
  const fullHeight = Math.max(sourceInfo.height, remoteInfo.height);
  const fullCanvasPixels = fullWidth * fullHeight * sourceInfo.frames;
  const comparisonScale = fullCanvasPixels > MAX_COMPARISON_PIXELS
    ? Math.sqrt(MAX_COMPARISON_PIXELS / fullCanvasPixels)
    : 1;
  const width = Math.max(1, Math.floor(fullWidth * comparisonScale));
  const height = Math.max(1, Math.floor(fullHeight * comparisonScale));
  if (width * height * sourceInfo.frames > MAX_COMPARISON_PIXELS) fail("GIF comparison exceeds the pixel-work budget.");

  const sourceTiming = probeGif(source, sourceInfo, "Source GIF");
  const remoteTiming = probeGif(remote, remoteInfo, "Remote GIF");
  const sourceStarts = sourceTiming.starts.map((value) => value - sourceTiming.starts[0]);
  const remoteStarts = remoteTiming.starts.map((value) => value - remoteTiming.starts[0]);
  const frameTiming = [];
  let totalSourceDurationMs = 0;
  let totalRemoteDurationMs = 0;
  let maximumStartDifferenceMs = 0;
  let maximumDurationDifferenceMs = 0;
  for (let index = 0; index < sourceInfo.frames; index += 1) {
    const startDifferenceMs = Math.abs(sourceStarts[index] - remoteStarts[index]);
    const durationDifferenceMs = Math.abs(sourceTiming.durations[index] - remoteTiming.durations[index]);
    if (startDifferenceMs > TIMING_TOLERANCE_MS || durationDifferenceMs > TIMING_TOLERANCE_MS) {
      fail(`GIF frame ${index + 1} presentation time or delay differs.`);
    }
    maximumStartDifferenceMs = Math.max(maximumStartDifferenceMs, startDifferenceMs);
    maximumDurationDifferenceMs = Math.max(maximumDurationDifferenceMs, durationDifferenceMs);
    totalSourceDurationMs += sourceTiming.durations[index];
    totalRemoteDurationMs += remoteTiming.durations[index];
    frameTiming.push({
      index,
      sourceStartMs: round(sourceStarts[index], 3),
      remoteStartMs: round(remoteStarts[index], 3),
      sourceDurationMs: round(sourceTiming.durations[index], 3),
      remoteDurationMs: round(remoteTiming.durations[index], 3),
    });
  }
  const totalDurationDifferenceMs = Math.abs(totalSourceDurationMs - totalRemoteDurationMs);
  if (totalDurationDifferenceMs > TOTAL_TIMING_TOLERANCE_MS) fail("GIF total animation duration differs.");

  const sourcePixels = decodeGif(source, sourceInfo, width, height, "Source GIF");
  const remotePixels = decodeGif(remote, remoteInfo, width, height, "Remote GIF");
  const frameBytes = width * height * 4;
  const pixelFrames = [];
  let totalChannelError = 0;
  let totalPixels = 0;
  let worstFrameMeanError = 0;
  let worstFrameP99Error = 0;
  let worstFramePixelsAbove48Ratio = 0;
  for (let index = 0; index < sourceInfo.frames; index += 1) {
    const metrics = framePixelMetrics(sourcePixels, remotePixels, index * frameBytes, index * frameBytes, width * height);
    if (
      metrics.meanAbsoluteRgbError > PIXEL_LIMITS.meanAbsoluteRgbError
      || metrics.p99MaxChannelError > PIXEL_LIMITS.p99MaxChannelError
      || metrics.pixelsAbove48Ratio > PIXEL_LIMITS.pixelsAbove48Ratio
    ) {
      fail(`GIF frame ${index + 1} has a material visible-pixel difference.`);
    }
    totalChannelError += metrics.meanAbsoluteRgbError * width * height * 3;
    totalPixels += width * height;
    worstFrameMeanError = Math.max(worstFrameMeanError, metrics.meanAbsoluteRgbError);
    worstFrameP99Error = Math.max(worstFrameP99Error, metrics.p99MaxChannelError);
    worstFramePixelsAbove48Ratio = Math.max(worstFramePixelsAbove48Ratio, metrics.pixelsAbove48Ratio);
    pixelFrames.push({
      index,
      meanAbsoluteRgbError: round(metrics.meanAbsoluteRgbError),
      p99MaxChannelError: metrics.p99MaxChannelError,
      pixelsAbove48Ratio: round(metrics.pixelsAbove48Ratio, 6),
    });
  }

  return {
    format: FORMAT,
    equivalent: true,
    exactBytes: false,
    source: {
      ...sourceRecord,
      frameDurationsMs: sourceTiming.durations.map((value) => round(value, 3)),
    },
    remote: {
      ...remoteRecord,
      frameDurationsMs: remoteTiming.durations.map((value) => round(value, 3)),
    },
    comparison: {
      method: "ffmpeg-rgba-framewise/v1",
      pixelFramesDecoded: true,
      width,
      height,
      fullCommonWidth: fullWidth,
      fullCommonHeight: fullHeight,
      downsampled: width !== fullWidth || height !== fullHeight,
      comparisonScale: round(Math.min(width / fullWidth, height / fullHeight), 6),
      comparedPixels: width * height * sourceInfo.frames,
      aspectRatioRelativeError: round(aspectRatioRelativeError, 8),
      maximumStartDifferenceMs: round(maximumStartDifferenceMs, 3),
      maximumDurationDifferenceMs: round(maximumDurationDifferenceMs, 3),
      totalDurationDifferenceMs: round(totalDurationDifferenceMs, 3),
      maximumRawDelayDifferenceCentiseconds: 0,
      thresholds: {...PIXEL_LIMITS},
      worstFrameMeanAbsoluteRgbError: round(worstFrameMeanError),
      worstFrameP99MaxChannelError: worstFrameP99Error,
      worstFramePixelsAbove48Ratio: round(worstFramePixelsAbove48Ratio, 6),
      frames: pixelFrames,
      averageAbsoluteRgbError: round(totalChannelError / (totalPixels * 3)),
      timingFrames: frameTiming,
    },
  };
}
