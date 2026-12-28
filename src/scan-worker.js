// Finds and decodes QR codes in camera frames, off the main thread.

import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { calibrate, extract } from './color.js';

const THOROUGH = {
  formats: ['QRCode'],
  maxNumberOfSymbols: 4,
  tryRotate: false, // QR detection already handles any rotation
  tryInvert: false,
};
// A third less work, and it reads nearly everything the thorough pass does.
const QUICK = { ...THOROUGH, tryHarder: false, tryDownscale: false };
const LAYERS = [1, 0, 2]; // green first: cameras see it best

/** Returns the codes' contents, and the corners of the codes seen. */
async function scan(pixels, width, height) {
  const read = async (data, options) => {
    const found = (await readBarcodes({ data, width, height }, options)).filter((r) => r.isValid);
    return {
      codes: found.map((r) => r.bytes),
      places: found.map(({ position: p }) => [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft]),
    };
  };

  const mix = calibrate(pixels, width, height);
  if (mix) {
    const grey = new Uint32Array(width * height);
    const all = { codes: [], places: [] };
    for (const layer of LAYERS) {
      extract(pixels, mix, layer, grey);
      const { codes, places } = await read(new Uint8ClampedArray(grey.buffer), QUICK);
      if (!codes.length && layer === LAYERS[0]) break; // no green, no hope for the others
      all.codes.push(...codes);
      if (places.length > all.places.length) all.places = places;
    }
    if (all.codes.length) return all;
    // Colourful scenery can pass for a colour code, so try the plain picture too.
  }
  const quick = await read(pixels, QUICK);
  return quick.codes.length ? quick : read(pixels, THOROUGH);
}

self.onmessage = async ({ data }) => {
  try {
    if (data.wasm) {
      await prepareZXingModule({ overrides: { wasmBinary: data.wasm }, fireImmediately: true });
      self.postMessage({ ready: true });
      return;
    }
    const { region, pixels } = data;
    const result = await scan(new Uint8ClampedArray(pixels), region.width, region.height);
    self.postMessage({ region, ...result });
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
