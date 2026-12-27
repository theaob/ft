// Drives a debug build of the app (DEBUG=1 android/build.sh) on a connected
// emulator: grants the camera in the real permission dialog, checks that the
// real camera reaches the decoder, then plays a transfer through a canvas in
// place of the camera and saves the result with the system's file dialog.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import qrcodegen from 'nayuki-qr-code-generator';
import { pack } from '../src/envelope.js';
import { Sender } from '../src/transfer.js';

const APP = 'io.github.theaob.ft';
const NAME = 'from the other side.bin';
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 1 << 28 });
const sh = (command) => adb('shell', command).toString().trim();

async function until(what, check, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (let last; ; await sleep(500)) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`, { cause: last });
  }
}

/** Tap a native control by its text. */
const tap = (text) =>
  until(`"${text}" on screen`, () => {
    sh('uiautomator dump /sdcard/ui.xml');
    const node = sh('cat /sdcard/ui.xml')
      .split('<node')
      .find((n) => new RegExp(` text="(${text})"`, 'i').test(n));
    if (!node) return false;
    const [x1, y1, x2, y2] = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
    sh(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
    return true;
  });

async function connect() {
  const pid = await until('the app to start', () => sh(`pidof ${APP}`));
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  const target = await until('the page', async () => (await (await fetch('http://127.0.0.1:9222/json')).json())[0]);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const calls = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result } = JSON.parse(data);
    calls.get(id)?.(result);
  };
  let next = 0;
  return async (expression) => {
    const id = ++next;
    const { result, exceptionDetails } = await new Promise((resolve) => {
      calls.set(id, resolve);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }));
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
}

const shot = (name) => {
  mkdirSync('shots', { recursive: true });
  writeFileSync(`shots/${name}.png`, adb('exec-out', 'screencap', '-p'));
};

let page;
try {
  adb('install', '-r', 'dist/ft-receiver.apk');
  assert.doesNotMatch(sh(`dumpsys package ${APP}`), /android\.permission\.INTERNET/);
  sh(`rm -f '/sdcard/Download/${NAME}'`);
  sh(`am start -W -n ${APP}/.MainActivity`);
  page = await connect();
  console.log(await page('navigator.userAgent'));
  await until('the start button', () => page(`!document.querySelector('#receive').hidden`));
  shot('1-start');

  await page(`document.querySelector('#rx-start').click()`);
  await tap('While using the app');
  await until('camera frames to be scanned', () =>
    page(`document.querySelector('#rx-video').videoWidth > 0 && /code/.test(document.querySelector('#rx-hint').textContent)`));
  await sleep(6000);
  assert.equal(await page(`document.querySelector('#rx-error').textContent`), '');
  shot('2-camera');
  await page(`document.querySelector('#rx-stop').click()`);
  console.log('ok camera');

  const data = randomBytes(60_000);
  const sender = new Sender(pack([{ name: NAME, type: '', data: new Uint8Array(data) }]), 858);
  const { QrCode, QrSegment } = qrcodegen;
  const codes = Array.from({ length: sender.blocks + 10 }, () => {
    const qr = QrCode.encodeSegments([QrSegment.makeBytes(sender.next())], QrCode.Ecc.LOW, 1, 40, 2);
    return Array.from({ length: qr.size }, (_, y) => Array.from({ length: qr.size }, (_, x) => +qr.getModule(x, y)).join(''));
  });
  await page(`{
    const codes = ${JSON.stringify(codes)};
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    const context = canvas.getContext('2d');
    let n = 0;
    setInterval(() => {
      const code = codes[n++ % codes.length];
      const scale = Math.floor(700 / (code.length + 8));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1280, 720);
      context.fillStyle = '#000';
      code.forEach((row, y) => [...row].forEach((on, x) => +on && context.fillRect(200 + x * scale, 40 + y * scale, scale, scale)));
    }, 250);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(15);
    document.querySelector('#rx-start').click();
  }`);
  await until('the transfer', () => page(`!!document.querySelector('.save')`), 120);
  shot('3-received');
  console.log('ok transfer:', await page(`document.querySelector('#rx-done-detail').textContent`));

  await page(`document.querySelector('.save').click()`);
  await tap('Save');
  const saved = await until('the saved file', () => {
    const got = adb('exec-out', `cat '/sdcard/Download/${NAME}'`);
    return got.length >= data.length && got;
  });
  assert.ok(data.equals(saved), 'saved file differs');
  shot('4-saved');
  console.log('ok saved');
  process.exit(0);
} catch (error) {
  console.error(error);
  shot('failure');
  if (page) console.error(await Promise.race([page('document.body.innerText'), sleep(5000)]).catch(String));
  console.error(sh('logcat -d -t 300 *:W | grep -iE "ft|chromium|AndroidRuntime" | tail -60'));
  process.exit(1);
}
