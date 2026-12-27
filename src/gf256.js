// Arithmetic over GF(256) with the 0x11d polynomial, using a full product table.

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}

const MUL = new Uint8Array(65536);
for (let a = 1; a < 256; a++) {
  for (let b = 1; b < 256; b++) MUL[(a << 8) | b] = EXP[LOG[a] + LOG[b]];
}

export const inv = (a) => EXP[255 - LOG[a]];

/** dst ^= c * src, over the first src.length bytes. */
export function mulAdd(dst, src, c) {
  if (c === 0) return;
  const n = src.length;
  if (c === 1) {
    for (let i = 0; i < n; i++) dst[i] ^= src[i];
    return;
  }
  const row = MUL.subarray(c << 8, (c << 8) + 256);
  for (let i = 0; i < n; i++) dst[i] ^= row[src[i]];
}

/** dst *= c */
export function scale(dst, c) {
  if (c === 1) return;
  const row = MUL.subarray(c << 8, (c << 8) + 256);
  for (let i = 0; i < dst.length; i++) dst[i] = row[dst[i]];
}
