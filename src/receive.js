import { formatId, unpack } from './envelope.js';
import { Scanner } from './scanner.js';
import { Receiver } from './transfer.js';
import { $, bytes, duration, listFiles, stayAwake } from './ui.js';

let receiver = new Receiver();
let session = null;
let urls = [];

export function initReceive() {
  $('rx-start').addEventListener('click', () => start());
  $('rx-stop').addEventListener('click', stopReceive);
  $('rx-camera').addEventListener('change', (e) => start(e.target.value));
  $('rx-again').addEventListener('click', () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    $('rx-files').replaceChildren();
    $('rx-done').hidden = true;
    start();
  });
  new ResizeObserver(() => receiver.current && drawMap()).observe($('rx-progress'));
}

function fail(message) {
  $('rx-error').textContent = message;
  $('rx-error').hidden = !message;
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera access was refused. Allow it for this page or app in the settings, then start again.',
  NotFoundError: 'No camera found on this device.',
  NotReadableError: 'The camera is in use by another app. Close it, then start again.',
};

async function start(deviceId) {
  stopReceive();
  fail('');
  if (!navigator.mediaDevices?.getUserMedia) {
    return fail('This browser only allows camera access over HTTPS or from a local file.');
  }
  const mine = (session = { stream: null, scanner: null, timer: 0, letSleep: () => {}, seen: 0, foreign: 0, began: performance.now(), gains: [] });
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (error) {
    if (session === mine) stopReceive();
    return fail(CAMERA_ERRORS[error.name] || `The camera could not start (${error.message}).`);
  }
  // Stopped or restarted while the permission prompt was open.
  if (session !== mine) return stream.getTracks().forEach((t) => t.stop());

  session.stream = stream;
  const [track] = stream.getVideoTracks();
  track.addEventListener('ended', () => {
    if (session !== mine) return;
    stopReceive();
    fail('The camera was disconnected. Start it again to carry on from here.');
  });
  track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  $('rx-video').srcObject = stream;
  $('rx-video').play().catch(() => {});
  $('rx-intro').hidden = true;
  $('rx-live').hidden = false;
  session.letSleep = stayAwake();
  session.scanner = new Scanner($('rx-video'), {
    onCodes,
    onError: (message) => {
      stopReceive();
      fail(`The QR decoder could not run in this browser (${message}).`);
    },
  });
  session.timer = setInterval(report, 500);
  report();
  listCameras(track.getSettings().deviceId);
}

async function listCameras(selected) {
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  $('rx-camera').replaceChildren(
    ...cameras.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId, false, d.deviceId === selected)),
  );
  $('rx-camera-label').hidden = cameras.length < 2;
}

/** Turns the camera off. What has been received so far is kept. */
export function stopReceive() {
  if (!session) return;
  session.scanner?.stop();
  session.stream?.getTracks().forEach((t) => t.stop());
  session.letSleep();
  clearInterval(session.timer);
  session = null;
  $('rx-video').srcObject = null;
  $('rx-live').hidden = true;
  $('rx-intro').hidden = false;
}

function onCodes(codes) {
  const now = performance.now();
  for (const code of codes) {
    const result = receiver.accept(code);
    if (result === 'foreign') {
      session.foreign = now;
      continue;
    }
    session.seen = now;
    if (result === 'done') return finish();
    if (result === 'progress') session.gains.push(now);
  }
  if (session.gains.at(-1) === now) report();
}

function report() {
  const now = performance.now();
  const { seen, foreign, began, gains } = session;
  const since = now - (seen || began);
  $('rx-hint').textContent =
    since < 2000 && seen ? 'Receiving. Hold steady.'
    : now - foreign < 2000 && foreign ? 'That QR code is not from ft. Look for the one on the Send tab.'
    : since > 5000 ? 'No code in view. Move until the whole code fills most of the picture and is in focus. If it still fails, lower the density on the sender.'
    : 'Looking for a code.';

  if (!receiver.current) return;
  const { decoder } = receiver.current;
  while (gains.length && gains[0] < now - 4000) gains.shift();
  const rate = gains.length > 1 ? (gains.length * 1000) / Math.max(500, now - gains[0]) : 0;
  const left = decoder.layout.blocks - decoder.received;
  $('rx-progress').hidden = false;
  $('rx-percent').textContent = `${Math.floor((100 * decoder.received) / decoder.layout.blocks)}%`;
  $('rx-detail').textContent =
    `of ${bytes(decoder.total)}` + (rate ? `, ${bytes(rate * decoder.blockSize)}/s, ${duration(left / rate)} left` : '');
  drawMap();
}

/** One square per block, or per run of blocks when there are too many. */
function drawMap() {
  const { decoder } = receiver.current;
  const { blocks } = decoder.layout;
  const canvas = $('rx-map');
  const width = canvas.clientWidth;
  if (!width) return;
  const pitch = Math.min(16, Math.max(5, Math.floor(Math.sqrt((width * 160) / blocks))));
  const cols = Math.floor(width / pitch);
  const cells = Math.min(blocks, cols * Math.ceil(160 / pitch));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = Math.ceil(cells / cols) * pitch * dpr;
  const context = canvas.getContext('2d');
  context.scale(dpr, dpr);
  const style = getComputedStyle(document.documentElement);
  const [on, off] = [style.getPropertyValue('--mark'), style.getPropertyValue('--cell')];
  for (let i = 0; i < cells; i++) {
    const from = Math.floor((i * blocks) / cells);
    const to = Math.floor(((i + 1) * blocks) / cells);
    let have = 0;
    for (let b = from; b < to; b++) have += decoder.has(b);
    const [x, y] = [(i % cols) * pitch, Math.floor(i / cols) * pitch];
    context.globalAlpha = 1;
    context.fillStyle = off;
    context.fillRect(x, y, pitch - 1, pitch - 1);
    context.globalAlpha = have / (to - from);
    context.fillStyle = on;
    context.fillRect(x, y, pitch - 1, pitch - 1);
  }
}

function finish() {
  const { id, decoder } = receiver.current;
  const seconds = (performance.now() - session.began) / 1000;
  stopReceive();
  receiver = new Receiver();
  $('rx-progress').hidden = true;
  let files;
  try {
    files = unpack(decoder.payload());
  } catch (error) {
    return fail(`The file arrived damaged and was thrown away (${error.message}). Start the camera to receive it again.`);
  }
  $('rx-intro').hidden = true;
  $('rx-done').hidden = false;
  $('rx-done-title').textContent = files.length === 1 ? 'File received' : `${files.length} files received`;
  $('rx-done-detail').textContent = `Checksum verified. Transfer ${formatId(id)} took ${duration(seconds)}. The sender can stop now.`;
  listFiles($('rx-files'), files, window.FtApp ? appSave : webSave);
  $('rx-done-title').focus();
  navigator.vibrate?.(200);
}

function webSave(file) {
  // Always a plain download: a received HTML or SVG file must not be able to
  // run as part of this page.
  const url = URL.createObjectURL(new Blob([file.data], { type: 'application/octet-stream' }));
  urls.push(url);
  return saveControl(file, Object.assign(document.createElement('a'), { href: url, download: file.name }));
}

/** A WebView cannot download blobs, so the Android app does the saving. */
function appSave(file) {
  const button = document.createElement('button');
  button.addEventListener('click', () => {
    const step = 0x6000; // divisible by 3, so the base64 chunks concatenate
    window.FtApp.begin();
    for (let at = 0; at < file.data.length; at += step) {
      window.FtApp.write(btoa(String.fromCharCode(...file.data.subarray(at, at + step))));
    }
    window.FtApp.save(file.name);
  });
  return saveControl(file, button);
}

function saveControl(file, element) {
  element.className = 'save';
  element.textContent = 'Save';
  element.setAttribute('aria-label', `Save ${file.name}`);
  return element;
}
