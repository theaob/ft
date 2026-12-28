// Runs camera frames through a small pool of decoding workers.

import { inflateSync } from 'fflate';
import workerSource from 'inline:scan-worker.js';
import wasmBase64 from 'inline:zxing_reader.wasm';

let wasm = null;
function loadWasm() {
  wasm ??= inflateSync(Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)));
  return wasm.slice().buffer;
}

const FULL_EVERY = 8;
const PATIENCE = 4;

/**
 * Remembers where the codes are, so most frames need only that part decoded.
 * Whole frames in between find codes that were missed or have come into view.
 */
class Tracker {
  constructor() {
    this.area = null;
    this.turn = 0;
    this.misses = 0;
  }

  /** The part of a frame to look at next. */
  next(width, height) {
    const whole = { x: 0, y: 0, width, height, whole: true };
    if (!this.area || this.turn++ % FULL_EVERY === 0) return whole;
    const { left, top, right, bottom } = this.area;
    const margin = 0.12 * Math.max(right - left, bottom - top);
    const x = Math.max(0, Math.floor(left - margin));
    const y = Math.max(0, Math.floor(top - margin));
    const w = Math.min(width, Math.ceil(right + margin)) - x;
    const h = Math.min(height, Math.ceil(bottom + margin)) - y;
    return w > 0 && h > 0 ? { x, y, width: w, height: h, whole: false } : whole;
  }

  update(region, places) {
    // Seeing fewer codes for a moment is normal: a frame caught while the screen
    // was changing loses some. When it lasts, the codes have moved.
    if (places.length < (this.area?.count ?? 1)) {
      if (++this.misses >= PATIENCE) this.area = null;
      return;
    }
    this.misses = 0;
    const xs = places.flat().map((p) => p.x + region.x);
    const ys = places.flat().map((p) => p.y + region.y);
    this.area = {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
      count: places.length,
    };
  }
}

export class Scanner {
  constructor(video, { onCodes, onError }) {
    this.video = video;
    this.stopped = false;
    this.idle = [];
    this.tracker = new Tracker();
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });

    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    this.workers = Array.from({ length: count }, () => {
      const worker = new Worker(url);
      worker.onerror = (e) => onError(e.message || 'worker failed to start');
      worker.onmessage = ({ data }) => {
        if (this.stopped) return;
        if (data.error) return onError(data.error);
        this.idle.push(worker);
        if (!data.codes) return;
        this.tracker.update(data.region, data.places);
        onCodes(data.codes);
      };
      const buffer = loadWasm();
      worker.postMessage({ wasm: buffer }, [buffer]);
      return worker;
    });
    this.#schedule();
  }

  #schedule() {
    if (this.stopped) return;
    const next = () => {
      if (this.stopped) return;
      this.#grab();
      this.#schedule();
    };
    if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
  }

  #grab() {
    const { videoWidth, videoHeight } = this.video;
    // With every worker busy the frame is dropped; a fresher one is coming.
    if (!videoWidth || !this.idle.length) return;
    if (this.canvas.width !== videoWidth || this.canvas.height !== videoHeight) {
      this.canvas.width = videoWidth;
      this.canvas.height = videoHeight;
      this.tracker = new Tracker();
    }
    const region = this.tracker.next(videoWidth, videoHeight);
    const { x, y, width, height } = region;
    this.context.drawImage(this.video, x, y, width, height, 0, 0, width, height);
    const pixels = this.context.getImageData(0, 0, width, height).data.buffer;
    this.idle.pop().postMessage({ region, pixels }, [pixels]);
  }

  stop() {
    this.stopped = true;
    this.workers.forEach((w) => w.terminate());
  }
}
