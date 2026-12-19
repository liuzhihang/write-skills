function invalid(message) {
  throw new Error(`Invalid animated GIF: ${message}`);
}

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new TypeError("GIF data must be a Buffer or Uint8Array.");
}

export function readAnimatedGif(buffer, metadata = new Set()) {
  const bytes = asBuffer(buffer);
  if (bytes.length < 13) invalid("header or logical screen descriptor is truncated");

  const signature = bytes.toString("ascii", 0, 6);
  if (signature !== "GIF87a" && signature !== "GIF89a") invalid("signature is not GIF87a or GIF89a");

  let offset = 6;
  const readByte = (label) => {
    if (offset >= bytes.length) invalid(`${label} is truncated`);
    return bytes[offset++];
  };
  const readWord = (label) => {
    if (offset + 2 > bytes.length) invalid(`${label} is truncated`);
    const value = bytes.readUInt16LE(offset);
    offset += 2;
    return value;
  };
  const skip = (length, label) => {
    if (offset + length > bytes.length) invalid(`${label} is truncated`);
    offset += length;
  };
  const skipSubBlocks = (label) => {
    let length = 0;
    while (true) {
      const size = readByte(`${label} sub-block`);
      if (size === 0) return length;
      if (offset + size > bytes.length) invalid(`${label} sub-block is truncated`);
      offset += size;
      length += size;
    }
  };

  const width = readWord("logical screen width");
  const height = readWord("logical screen height");
  const screenFlags = readByte("logical screen flags");
  readByte("background color index");
  readByte("pixel aspect ratio");
  if (width === 0 || height === 0) invalid("logical screen dimensions must be positive");

  const hasGlobalColorTable = (screenFlags & 0x80) !== 0;
  const globalColorTableEntries = hasGlobalColorTable ? 1 << ((screenFlags & 0x07) + 1) : 0;
  if (hasGlobalColorTable) skip(globalColorTableEntries * 3, "global color table");

  let frames = 0;
  let sawTrailer = false;
  while (offset < bytes.length) {
    const introducer = readByte("block introducer");
    if (introducer === 0x3b) {
      sawTrailer = true;
      if (offset !== bytes.length) invalid("bytes follow the GIF trailer");
      break;
    }

    if (introducer === 0x21) {
      const label = readByte("extension label");
      if (label === 0xf9) {
        const size = readByte("graphic-control extension size");
        if (size !== 4) invalid("graphic-control extension must contain four data bytes");
        skip(size, "graphic-control extension");
        if (readByte("graphic-control extension terminator") !== 0) {
          invalid("graphic-control extension is missing its terminator");
        }
      } else if (label === 0xff || label === 0x01) {
        const expectedSize = label === 0xff ? 11 : 12;
        const size = readByte(label === 0xff ? "application extension size" : "plain-text extension size");
        if (size !== expectedSize) {
          invalid(label === 0xff ? "application extension must contain eleven header bytes" : "plain-text extension must contain twelve header bytes");
        }
        if (label === 0x01) metadata.add("GIF 文本");
        else if (!["NETSCAPE2.0", "ANIMEXTS1.0"].includes(bytes.toString("latin1", offset, offset + size))) {
          metadata.add("GIF 应用扩展");
        }
        skip(size, label === 0xff ? "application extension header" : "plain-text extension header");
        skipSubBlocks("extension");
      } else {
        if (label === 0xfe) metadata.add("GIF 注释");
        skipSubBlocks("extension");
      }
      continue;
    }

    if (introducer !== 0x2c) invalid("unknown block introducer");
    readWord("image left position");
    readWord("image top position");
    const imageWidth = readWord("image width");
    const imageHeight = readWord("image height");
    const imageFlags = readByte("image flags");
    if (imageWidth === 0 || imageHeight === 0) invalid("image dimensions must be positive");
    if ((imageFlags & 0x18) !== 0) invalid("image descriptor reserved bits must be zero");

    const hasLocalColorTable = (imageFlags & 0x80) !== 0;
    const localColorTableEntries = hasLocalColorTable ? 1 << ((imageFlags & 0x07) + 1) : 0;
    if (hasLocalColorTable) skip(localColorTableEntries * 3, "local color table");
    if (!localColorTableEntries && !globalColorTableEntries) invalid("image has no color table");

    const minimumCodeSize = readByte("LZW minimum code size");
    if (minimumCodeSize < 2 || minimumCodeSize > 8) invalid("LZW minimum code size is outside 2 through 8");
    if (skipSubBlocks("image data") === 0) invalid("image data is empty");
    frames += 1;
  }

  if (!sawTrailer) invalid("GIF trailer is missing or truncated");
  if (frames < 2) invalid("GIF must contain at least two image frames");
  return {width, height, frames};
}
