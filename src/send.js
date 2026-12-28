import qrcodegen from 'nayuki-qr-code-generator';
import { formatId, pack, MAX_BODY } from './envelope.js';
import { MAX_PAYLOAD } from './packet.js';
import { Sender } from './transfer.js';
import { $, bytes, duration, listFiles, stayAwake } from './ui.js';

const { QrCode, QrSegment } = qrcodegen;

// Bytes a code holds at error correction level L, by QR version. L is enough:
// lost codes are made up for by later packets, so bigger beats sturdier.
const DENSITY = [[10, 271], [15, 520], [20, 858], [25, 1273], [30, 1732], [35, 2303], [40, 2953]];
const FPS = [2, 4, 6, 8, 10, 12, 15, 20, 30];
const CODES = [1, 2, 4];
const PRESETS = [
  { id: 'tx-steady', density: DENSITY[2], fps: 10, codes: 1 },
  { id: 'tx-fast', density: DENSITY[3], fps: 15, codes: 4 },
  { id: 'tx-fastest', density: DENSITY[5], fps: 15, codes: 4 },
];
const QUIET = 4;
const MASK = 2; // Any fixed mask suits compressed data, and choosing one per code is slow.

let session = null;

/** A slider over a list of options. Returns a function that reads it, or sets it if given an option. */
const setting = (id, options, initial, label, changed) => {
  const input = $(id);
  Object.assign(input, { min: 0, max: options.length - 1, step: 1, value: options.indexOf(initial) });
  const show = () => {
    const text = label(options[input.value]);
    $(`${id}-out`).textContent = text;
    input.setAttribute('aria-valuetext', text);
  };
  input.addEventListener('input', () => {
    show();
    markPreset();
    if (session) changed();
  });
  show();
  return (option) => {
    if (option !== undefined) {
      input.value = options.indexOf(option);
      show();
    }
    return options[input.value];
  };
};

const density = setting('tx-density', DENSITY, DENSITY[2], ([, n]) => `${bytes(n)} per code`, () => encode());
const fps = setting('tx-fps', FPS, 10, (n) => `${n} per second`, () => describe());
const codes = setting('tx-codes', CODES, 1, String, () => redraw());

const isActive = (preset) => density() === preset.density && fps() === preset.fps && codes() === preset.codes;

function markPreset() {
  for (const preset of PRESETS) $(preset.id).setAttribute('aria-pressed', isActive(preset));
}

function applyPreset(preset) {
  if (isActive(preset)) return;
  const restart = density() !== preset.density;
  density(preset.density);
  fps(preset.fps);
  codes(preset.codes);
  markPreset();
  if (restart) encode();
  else redraw();
}

export function initSend() {
  for (const preset of PRESETS) {
    $(preset.id).querySelector('small').textContent = `${bytes(preset.density[1] * preset.codes * preset.fps)}/s`;
    $(preset.id).addEventListener('click', () => applyPreset(preset));
  }
  markPreset();

  const drop = $('tx-drop');
  $('tx-input').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    open(files);
  });
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    open([...e.dataTransfer.files]);
  });

  $('tx-pause').addEventListener('click', () => {
    session.paused = !session.paused;
    $('tx-pause').textContent = session.paused ? 'Resume' : 'Pause';
  });
  $('tx-stop').addEventListener('click', stopSend);
  $('tx-full').addEventListener('click', () => {
    setFull(true);
    // Covers the page either way; iPhones have no element full screen.
    $('tx-stage').requestFullscreen?.().catch(() => {});
  });
  $('tx-stage').addEventListener('click', () => setFull(false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && setFull(false));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) setFull(false);
  });
  new ResizeObserver(() => session && fit()).observe($('tx-stage'));
}

function setFull(on) {
  $('tx-stage').classList.toggle('full', on);
  if (!on && document.fullscreenElement) document.exitFullscreen();
}

function fail(message) {
  $('tx-error').textContent = message;
  $('tx-error').hidden = !message;
}

async function open(picked) {
  if (!picked.length) return;
  fail('');
  if (picked.reduce((n, f) => n + f.size, 0) > MAX_BODY - 1e6) return fail('That is too much to send at once. The limit is 256 MB after compression.');
  let files;
  try {
    files = await Promise.all(
      picked.map(async (f) => ({ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) })),
    );
  } catch {
    return fail('Could not read that. Folders have to be zipped first.');
  }
  const payload = pack(files);
  if (payload.length > MAX_PAYLOAD) return fail('That is too much to send at once. The limit is 256 MB after compression.');

  session = { payload, sender: null, paused: false, due: 0, frame: 0, letSleep: stayAwake() };
  $('tx-pick').hidden = true;
  $('tx-live').hidden = false;
  $('tx-pause').textContent = 'Pause';
  listFiles($('tx-files'), files);
  encode();
  session.frame = requestAnimationFrame(tick);
}

export function stopSend() {
  if (!session) return;
  cancelAnimationFrame(session.frame);
  session.letSleep();
  session = null;
  setFull(false);
  $('tx-live').hidden = true;
  $('tx-pick').hidden = false;
}

function encode() {
  session.sender = new Sender(session.payload, density()[1]);
  redraw();
}

function redraw() {
  draw();
  describe();
}

function describe() {
  const { payload, sender } = session;
  const seconds = sender.blocks / (fps() * codes());
  const time = sender.blocks <= codes() ? 'one look is enough' : `about ${duration(seconds)} if no code is missed`;
  $('tx-status').textContent = `${bytes(payload.length)} to send, ${time}. Transfer ${formatId(sender.id)}.`;
}

function tick(now) {
  session.frame = requestAnimationFrame(tick);
  if (session.paused || now < session.due) return;
  const interval = 1000 / fps();
  // Stay on the beat, but do not rush to catch up after a stall.
  session.due = Math.max(session.due + interval, now + interval / 2);
  draw();
}

/** Draw the next packets at one canvas pixel per module; CSS scales it up. */
function draw() {
  const count = codes();
  const qrs = Array.from({ length: count }, () =>
    QrCode.encodeSegments([QrSegment.makeBytes(session.sender.next())], QrCode.Ecc.LOW, 1, 40, MASK, true),
  );
  const stage = $('tx-stage');
  const wide = stage.clientWidth >= stage.clientHeight;
  const cols = count === 1 ? 1 : count === 4 ? 2 : wide ? 2 : 1;
  const rows = count / cols;
  const pitch = qrs[0].size + QUIET;
  const width = cols * pitch + QUIET;
  const height = rows * pitch + QUIET;

  const canvas = $('tx-canvas');
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    fit();
  }
  const image = new ImageData(width, height);
  const pixels = new Uint32Array(image.data.buffer).fill(0xffffffff);
  qrs.forEach((qr, i) => {
    const left = QUIET + (i % cols) * pitch;
    const top = QUIET + Math.floor(i / cols) * pitch;
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.getModule(x, y)) pixels[(top + y) * width + left + x] = 0xff000000;
      }
    }
  });
  canvas.getContext('2d').putImageData(image, 0, 0);
}

/** Scale by a whole number of device pixels so every module is equally wide. */
function fit() {
  const stage = $('tx-stage');
  const canvas = $('tx-canvas');
  const dpr = window.devicePixelRatio || 1;
  const room = Math.min(stage.clientWidth / canvas.width, stage.clientHeight / canvas.height) * dpr;
  const scale = Math.max(1, Math.floor(room));
  canvas.style.width = `${(canvas.width * scale) / dpr}px`;
  canvas.style.height = `${(canvas.height * scale) / dpr}px`;
  $('tx-hint').textContent =
    room < 3 ? 'The dots are very small. Use full screen or lower the density.' : 'Loops until you stop it. The receiver can join at any point and will say when it has everything.';
}
