// Runs camera frames through a small pool of decoding workers.

import { inflateSync } from 'fflate';
import workerSource from 'inline:scan-worker.js';
import wasmBase64 from 'inline:zxing_reader.wasm';

let wasm = null;
function loadWasm() {
  wasm ??= inflateSync(Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)));
  return wasm.slice().buffer;
}

export class Scanner {
  constructor(video, { onCodes, onError }) {
    this.video = video;
    this.stopped = false;
    this.idle = [];
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });

    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
    this.workers = Array.from({ length: count }, () => {
      const worker = new Worker(url);
      worker.onerror = (e) => onError(e.message || 'worker failed to start');
      worker.onmessage = ({ data }) => {
        if (this.stopped) return;
        if (data.error) return onError(data.error);
        this.idle.push(worker);
        if (data.codes) onCodes(data.codes);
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
    const { videoWidth: width, videoHeight: height } = this.video;
    // With every worker busy the frame is dropped; a fresher one is coming.
    if (!width || !this.idle.length) return;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.drawImage(this.video, 0, 0);
    const pixels = this.context.getImageData(0, 0, width, height).data.buffer;
    this.idle.pop().postMessage({ width, height, pixels }, [pixels]);
  }

  stop() {
    this.stopped = true;
    this.workers.forEach((w) => w.terminate());
  }
}
