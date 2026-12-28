// Colour codes: three QR codes drawn on top of each other, one in each of the
// screen's red, green and blue light. A camera sees the three mixed: its filters
// overlap, the white balance shifts, and screens differ. The mixing is close enough
// to linear that it can be measured from the frame itself and undone.

const STEP = 7; // sample spacing in pixels
const COLORFUL = 0.18; // less saturation than this means a black and white code

/** Averages, per channel, the samples that score highest. */
function extreme(samples, count, share, score) {
  const scores = new Float32Array(count);
  for (let i = 0; i < count; i++) scores[i] = score(samples[i * 3], samples[i * 3 + 1], samples[i * 3 + 2]);
  const limit = Float32Array.from(scores).sort()[Math.floor(count * (1 - share))];
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (scores[i] < limit) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c] += samples[i * 3 + c];
  }
  return sum.map((v) => v / n);
}

function invert([a, b, c, d, e, f, g, h, i]) {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 0.01) return null;
  return [
    e * i - f * h, c * h - b * i, b * f - c * e,
    f * g - d * i, a * i - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  ].map((v) => v / det);
}

/**
 * Work out how to recover each layer from an RGBA frame. Returns null when the
 * code is black and white, else { black, rows }: layer L of a pixel is the dot
 * product of rows[L] with (pixel - black), from 0 (dark) to 1 (light).
 */
export function calibrate(pixels, width, height) {
  // The middle of the picture, where a code being filmed is bound to be.
  const side = Math.min(width, height) * 0.6;
  const [x0, y0] = [Math.floor((width - side) / 2), Math.floor((height - side) / 2)];
  const samples = new Float32Array(3 * Math.ceil(side / STEP) ** 2);
  let count = 0;
  for (let y = y0; y < y0 + side; y += STEP) {
    for (let x = x0; x < x0 + side; x += STEP) {
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) samples[count * 3 + c] = pixels[at + c];
      count++;
    }
  }

  const black = extreme(samples, count, 0.02, (r, g, b) => -r - g - b);
  const white = extreme(samples, count, 0.02, (r, g, b) => r + g + b);
  const span = white.map((v, c) => v - black[c]);
  if (Math.min(...span) < 25) return null;
  for (let i = 0; i < count * 3; i++) samples[i] = (samples[i] - black[i % 3]) / span[i % 3];

  // Red is the light that is most red and least anything else. White minus cyan
  // measures the same thing again; the average of the two is steadier.
  const share = 0.01;
  const lights = [0, 1, 2].map((c) => {
    const lead = (p) => p[c] - Math.max(p[(c + 1) % 3], p[(c + 2) % 3]);
    const lag = (p) => Math.min(p[(c + 1) % 3], p[(c + 2) % 3]) - p[c];
    const alone = extreme(samples, count, share, (...p) => lead(p));
    const missing = extreme(samples, count, share, (...p) => lag(p));
    return { strength: lead(alone), mix: alone.map((v, i) => (v + 1 - missing[i]) / 2) };
  });
  if (Math.min(...lights.map((l) => l.strength)) < COLORFUL) return null;
  const [r, g, b] = lights.map((l) => l.mix);
  const unmix = invert([r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]]);
  if (!unmix) return null;
  return { black, rows: [0, 1, 2].map((l) => [0, 1, 2].map((c) => unmix[l * 3 + c] / span[c])) };
}

/** Write one layer into out, one 32-bit RGBA pixel per input pixel, as grey. */
export function extract(pixels, { black, rows }, layer, out) {
  // Leaves room at both ends, so noise around black and white is not clipped.
  const [r, g, b] = rows[layer].map((v) => v * 200);
  const base = 28 - r * black[0] - g * black[1] - b * black[2];
  for (let i = 0, at = 0; i < out.length; i++, at += 4) {
    const v = r * pixels[at] + g * pixels[at + 1] + b * pixels[at + 2] + base;
    out[i] = 0xff000000 | ((v < 0 ? 0 : v > 255 ? 255 : v | 0) * 0x010101);
  }
}
