// Finds and decodes QR codes in camera frames, off the main thread.

import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const OPTIONS = {
  formats: ['QRCode'],
  maxNumberOfSymbols: 4,
  tryRotate: false, // QR detection already handles any rotation
  tryInvert: false,
};

self.onmessage = async ({ data }) => {
  try {
    if (data.wasm) {
      await prepareZXingModule({ overrides: { wasmBinary: data.wasm }, fireImmediately: true });
      self.postMessage({ ready: true });
      return;
    }
    const { width, height, pixels } = data;
    const image = { width, height, data: new Uint8ClampedArray(pixels) };
    const found = await readBarcodes(image, OPTIONS);
    self.postMessage({ codes: found.filter((r) => r.isValid).map((r) => r.bytes) });
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
