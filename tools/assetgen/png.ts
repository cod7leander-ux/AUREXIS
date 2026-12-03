/**
 * Minimal, dependency-free PNG encoder/decoder (RGBA8, non-interlaced).
 *
 * The AUREXIS asset pack is generated at build/content time, not shipped as
 * opaque binaries, so it needs a deterministic writer with no native deps.
 * The decoder exists so the asset validator (and tests) can check real image
 * dimensions, colour type and alpha content instead of trusting filenames.
 */
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBytes.copy(out, 4);
  Buffer.from(data).copy(out, 8);
  const crc = crc32(Buffer.concat([typeBytes, Buffer.from(data)]));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

export interface EncodeOptions {
  /** Optional tEXt comment baked into the file (useful provenance). */
  comment?: string;
}

/** Encode straight-alpha RGBA bytes (w*h*4) as an 8-bit RGBA PNG. */
export function encodePNG(width: number, height: number, rgba: Uint8Array, options: EncodeOptions = {}): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new Error(`encodePNG: expected ${width * height * 4} bytes, got ${rgba.length}`);
  }
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour + alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const parts: Buffer[] = [SIGNATURE, chunk('IHDR', ihdr)];
  if (options.comment) parts.push(chunk('tEXt', Buffer.concat([Buffer.from('Comment\0', 'ascii'), Buffer.from(options.comment, 'latin1')])));
  parts.push(chunk('IDAT', deflateSync(raw, { level: 9 })));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

export interface DecodedPNG {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  /** Decoded straight-alpha RGBA (only produced for 8-bit RGBA input). */
  rgba: Uint8Array;
  /** True when at least one pixel is partially or fully transparent. */
  hasAlpha: boolean;
  /** Number of fully opaque pixels. */
  opaquePixels: number;
}

export interface PNGHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  signatureValid: boolean;
}

/** Read only the IHDR block; safe for large files and cheap validation. */
export function readPNGHeader(bytes: Uint8Array): PNGHeader {
  const buf = Buffer.from(bytes);
  const signatureValid = buf.length >= 24 && buf.subarray(0, 8).equals(SIGNATURE);
  if (!signatureValid) return { width: 0, height: 0, bitDepth: 0, colorType: -1, interlace: 0, signatureValid: false };
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return { width: 0, height: 0, bitDepth: 0, colorType: -1, interlace: 0, signatureValid: false };
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
    interlace: buf[28],
    signatureValid: true,
  };
}

/** Full decode for 8-bit RGBA / RGB PNGs. Throws on unsupported encodings. */
export function decodePNG(bytes: Uint8Array): DecodedPNG {
  const buf = Buffer.from(bytes);
  const header = readPNGHeader(buf);
  if (!header.signatureValid) throw new Error('decodePNG: bad PNG signature');
  if (header.bitDepth !== 8) throw new Error(`decodePNG: unsupported bit depth ${header.bitDepth}`);

  const channels = header.colorType === 6 ? 4 : header.colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`decodePNG: unsupported colour type ${header.colorType}`);

  const idat: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IDAT') idat.push(Buffer.from(data));
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (!idat.length) throw new Error('decodePNG: no IDAT data');
  const raw = inflateSync(Buffer.concat(idat));

  const { width, height } = header;
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);
  const bpp = channels;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[rowStart + x];
      const left = x >= bpp ? pixels[outRow + x - bpp] : 0;
      const up = y > 0 ? pixels[outRow - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? pixels[outRow - stride + x - bpp] : 0;
      let result: number;
      switch (filter) {
        case 0:
          result = value;
          break;
        case 1:
          result = value + left;
          break;
        case 2:
          result = value + up;
          break;
        case 3:
          result = value + ((left + up) >> 1);
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          result = value + pred;
          break;
        }
        default:
          throw new Error(`decodePNG: unsupported filter ${filter}`);
      }
      pixels[outRow + x] = result & 0xff;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  let opaque = 0;
  let transparent = 0;
  for (let i = 0, p = 0; i < width * height; i++) {
    rgba[i * 4] = pixels[p++];
    rgba[i * 4 + 1] = pixels[p++];
    rgba[i * 4 + 2] = pixels[p++];
    const a = channels === 4 ? pixels[p++] : 255;
    rgba[i * 4 + 3] = a;
    if (a === 255) opaque++;
    else if (a < 255) transparent++;
  }
  return {
    width,
    height,
    bitDepth: header.bitDepth,
    colorType: header.colorType,
    interlace: header.interlace,
    rgba,
    hasAlpha: transparent > 0,
    opaquePixels: opaque,
  };
}
