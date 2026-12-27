// Rateless erasure code for a one-way, lossy channel.
//
// The payload is cut into equal blocks, and the blocks into groups of at most
// MAX_GROUP. Packets are numbered 0, 1, 2, ... forever. Each round of packets
// visits every group once. A group's first K packets are its blocks verbatim;
// every later packet is a random GF(256) combination of all K blocks. Any K
// packets of a group rebuild it (a random packet is redundant about 1 time in
// 255), so the receiver never waits for one particular frame to come round.

import { inv, mulAdd, scale } from './gf256.js';

export const MAX_GROUP = 256;

/** splitmix32: the sender and receiver derive identical coefficients from it. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
}

export function layout(total, blockSize) {
  const blocks = Math.ceil(total / blockSize);
  const groups = Math.ceil(blocks / MAX_GROUP);
  const base = Math.floor(blocks / groups);
  const extra = blocks % groups;
  return {
    blocks,
    groups,
    sizeOf: (g) => base + (g < extra ? 1 : 0),
    startOf: (g) => g * base + Math.min(g, extra),
  };
}

/** Which group a packet belongs to, and its index within that group. */
function locate(seq, groups) {
  const round = Math.floor(seq / groups);
  // Rotating by a random amount each round stops a periodic loss (such as one
  // code of a 2x2 grid being out of frame) from always hitting the same group.
  const shift = groups > 1 ? rng(round)() % groups : 0;
  return { group: ((seq % groups) + shift) % groups, index: round };
}

function coefficients(group, index, k) {
  const out = new Uint8Array(k);
  if (index < k) {
    out[index] = 1;
    return out;
  }
  const next = rng(Math.imul(group + 1, 0x9e3779b1) ^ index);
  for (let i = 0; i < k; i++) out[i] = 1 + (next() % 255);
  return out;
}

export class Encoder {
  constructor(payload, blockSize) {
    this.blockSize = blockSize;
    this.layout = layout(payload.length, blockSize);
    this.data = new Uint8Array(this.layout.blocks * blockSize);
    this.data.set(payload);
    // The receiver drops the padding. Noise rather than zeros keeps the last
    // block's QR code free of large repeating patterns.
    const next = rng(payload.length);
    for (let i = payload.length; i < this.data.length; i++) this.data[i] = next();
  }

  block(i) {
    return this.data.subarray(i * this.blockSize, (i + 1) * this.blockSize);
  }

  packet(seq) {
    const { group, index } = locate(seq, this.layout.groups);
    const k = this.layout.sizeOf(group);
    const start = this.layout.startOf(group);
    if (index < k) return this.block(start + index).slice();
    const coef = coefficients(group, index, k);
    const out = new Uint8Array(this.blockSize);
    for (let i = 0; i < k; i++) mulAdd(out, this.block(start + i), coef[i]);
    return out;
  }
}

export class Decoder {
  constructor(total, blockSize) {
    this.total = total;
    this.blockSize = blockSize;
    this.layout = layout(total, blockSize);
    this.received = 0;
    // One slot per block. Slot c of a group holds a row whose first non-zero
    // coefficient is at c, so each group is an upper triangular system.
    this.rows = new Array(this.layout.blocks).fill(null);
    this.rank = new Uint16Array(this.layout.groups);
  }

  get done() {
    return this.received === this.layout.blocks;
  }

  has(block) {
    return this.rows[block] !== null;
  }

  /** Feed one packet. Returns true if it carried new information. */
  add(seq, body) {
    const { group, index } = locate(seq, this.layout.groups);
    const k = this.layout.sizeOf(group);
    if (this.rank[group] === k) return false;

    const start = this.layout.startOf(group);
    const coef = coefficients(group, index, k);
    const data = body.slice();
    for (let c = 0; c < k; c++) {
      if (coef[c] === 0) continue;
      const row = this.rows[start + c];
      if (row) {
        const f = coef[c];
        mulAdd(data, row.data, f);
        mulAdd(coef, row.coef, f);
        continue;
      }
      const f = inv(coef[c]);
      scale(coef, f);
      scale(data, f);
      this.rows[start + c] = { coef, data };
      this.received++;
      if (++this.rank[group] === k) this.#solve(start, k);
      return true;
    }
    return false;
  }

  #solve(start, k) {
    for (let c = k - 1; c > 0; c--) {
      const { data } = this.rows[start + c];
      for (let r = 0; r < c; r++) {
        const row = this.rows[start + r];
        mulAdd(row.data, data, row.coef[c]);
      }
    }
    for (let c = 0; c < k; c++) this.rows[start + c].coef = null;
  }

  payload() {
    const out = new Uint8Array(this.layout.blocks * this.blockSize);
    this.rows.forEach((row, i) => out.set(row.data, i * this.blockSize));
    return out.subarray(0, this.total);
  }
}
