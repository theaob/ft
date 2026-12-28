import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, extract } from '../src/color.js';

const SIZE = 400;
const CELL = 8;
const noise = () => (Math.random() - 0.5) * 12;

/** A frame of random cells. mix[c][l] is how much of light l reaches channel c. */
function film(bitsOf, mix) {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const lit = bitsOf(Math.floor(x / CELL), Math.floor(y / CELL));
      for (let c = 0; c < 3; c++) {
        pixels[(y * SIZE + x) * 4 + c] = 20 + 200 * (mix[c][0] * lit[0] + mix[c][1] * lit[1] + mix[c][2] * lit[2]) + noise();
      }
    }
  }
  return pixels;
}

const bits = Array.from({ length: 3 }, () => Array.from({ length: 2500 }, () => Math.round(Math.random())));

test('separates three layers a camera has mixed', () => {
  const pixels = film((x, y) => bits.map((b) => b[y * 50 + x]), [[0.6, 0.3, 0], [0.25, 0.55, 0.2], [0.05, 0.3, 0.45]]);
  const mix = calibrate(pixels, SIZE, SIZE);
  assert.ok(mix);
  const grey = new Uint32Array(SIZE * SIZE);
  bits.forEach((layer, l) => {
    extract(pixels, mix, l, grey);
    layer.forEach((bit, i) => {
      const at = (Math.floor(i / 50) * CELL + CELL / 2) * SIZE + (i % 50) * CELL + CELL / 2;
      assert.equal((grey[at] & 0xff) > 128, bit === 1, `layer ${l}, cell ${i}`);
    });
  });
});

test('leaves black and white codes and blank pictures alone', () => {
  const tint = [[0.9, 0, 0], [0, 0.8, 0], [0, 0, 0.6]];
  const mono = film((x, y) => Array(3).fill(bits[0][y * 50 + x]), tint);
  assert.equal(calibrate(mono, SIZE, SIZE), null);
  assert.equal(calibrate(new Uint8ClampedArray(SIZE * SIZE * 4), SIZE, SIZE), null);
  assert.equal(calibrate(film(() => [1, 1, 1], tint), SIZE, SIZE), null);
});
