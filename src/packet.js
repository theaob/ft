// Contents of a single QR code. Every packet describes its own transfer, so a
// receiver can start watching at any moment.
//
//   0  2  magic "FT"
//   2  1  protocol version
//   3  4  transfer id (start of the payload's SHA-256)
//   7  4  payload length
//  11  4  packet number
//  15  4  CRC-32 of everything else in the packet
//  19  n  block; n is the transfer's block size

export const HEADER = 19;
export const VERSION = 1;
export const MAX_PAYLOAD = 256 * 1024 * 1024;
const MAX_BLOCKS = 1 << 21;

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(...chunks) {
  let c = 0xffffffff;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) c = CRC[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function writePacket({ id, total, seq, body }) {
  const out = new Uint8Array(HEADER + body.length);
  const view = new DataView(out.buffer);
  out[0] = 0x46;
  out[1] = 0x54;
  out[2] = VERSION;
  view.setUint32(3, id);
  view.setUint32(7, total);
  view.setUint32(11, seq);
  out.set(body, HEADER);
  view.setUint32(15, crc32(out.subarray(0, 15), body));
  return out;
}

/** Returns null for anything that is not an intact packet of ours. */
export function readPacket(bytes) {
  if (bytes.length <= HEADER) return null;
  if (bytes[0] !== 0x46 || bytes[1] !== 0x54 || bytes[2] !== VERSION) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const body = bytes.subarray(HEADER);
  if (view.getUint32(15) !== crc32(bytes.subarray(0, 15), body)) return null;
  const total = view.getUint32(7);
  if (total === 0 || total > MAX_PAYLOAD || total / body.length > MAX_BLOCKS) return null;
  return { id: view.getUint32(3), total, seq: view.getUint32(11), body };
}
