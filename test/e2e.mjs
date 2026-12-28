// Sends a file from one browser to another through a simulated camera: the
// sending page is filmed at an angle and out of focus, and the film becomes the
// receiving browser's webcam. Both open the built page straight from disk.
//
// Needs Playwright with Chromium, which is not a dependency of this project.
//   node test/e2e.mjs            all cases, at the same time
//   SHOTS=dir node test/e2e.mjs  also save screenshots

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const dist = (path) => new URL(`../dist/${path}`, import.meta.url).href;
const shots = process.env.SHOTS;
const dir = await mkdtemp(join(tmpdir(), 'ft-e2e-'));

const watch = (p, problems) => {
  p.on('pageerror', (e) => problems.push(e.message));
  p.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  p.on('request', (r) => /^(https?|wss?):/.test(r.url()) && problems.push(`network request: ${r.url()}`));
};

async function transfer({ name, from = 'web/index.html#send', to = 'web/index.html', size, preset, codes = 0, density = 2, viewport = { width: 1280, height: 720 }, seconds, effect }) {
  const problems = [];
  const data = randomBytes(size);
  const film = join(dir, `${name}.mjpeg`);

  const sender = await chromium.launch();
  const tx = await sender.newPage({ viewport });
  watch(tx, problems);
  await tx.goto(dist(from));
  await tx.setInputFiles('#tx-input', { name: 'secret plans.bin', mimeType: 'application/octet-stream', buffer: data });
  if (preset) {
    await tx.click(preset);
    assert.equal(await tx.getAttribute(preset, 'aria-pressed'), 'true');
  } else {
    await tx.locator('#tx-codes').fill(String(codes));
    await tx.locator('#tx-density').fill(String(density));
  }
  if (shots) await tx.screenshot({ path: join(shots, `${name}-send.png`), fullPage: true });
  await tx.locator('#tx-stage').evaluate((el, effect) => {
    el.classList.add('full');
    document.querySelector('#tx-canvas').style.cssText += effect;
  }, effect);
  const frames = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) frames.push(await tx.screenshot({ type: 'jpeg', quality: 80 }));
  await writeFile(film, Buffer.concat(frames));
  await sender.close();

  const receiver = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${film}`],
  });
  const rx = await receiver.newPage({ viewport: { width: 390, height: 844 } });
  watch(rx, problems);
  await rx.goto(dist(to));
  await rx.click('#rx-start');
  if (shots) {
    await rx.waitForFunction(() => parseInt(document.querySelector('#rx-percent').textContent) > 25, null, { timeout: 25_000 }).catch(() => {});
    await rx.screenshot({ path: join(shots, `${name}-receiving.png`), fullPage: true });
  }
  await rx.locator('.save').waitFor({ timeout: 25_000 }).catch(async (e) => {
    console.log(name, await rx.locator('main').innerText(), problems);
    throw e;
  });
  if (shots) await rx.screenshot({ path: join(shots, `${name}-done.png`), fullPage: true });
  const [download] = await Promise.all([rx.waitForEvent('download'), rx.click('.save')]);
  assert.equal(download.suggestedFilename(), 'secret plans.bin');
  assert.ok(data.equals(await readFile(await download.path())), 'contents differ');
  assert.deepEqual(problems, []);
  console.log(`ok ${name}: ${size} bytes. ${await rx.locator('#rx-done-detail').innerText()}`);
  await receiver.close();
}

try {
  await Promise.all([
    transfer({ name: 'tiny', from: 'ft-publisher.html', to: 'receiver.html', size: 60, seconds: 1, effect: '' }),
    transfer({
      name: 'handheld',
      size: 30_000,
      seconds: 10,
      effect: 'transform: perspective(1500px) rotateY(14deg) rotateX(8deg) rotate(6deg) scale(.88); filter: blur(1px) contrast(.6);',
    }),
    transfer({
      name: 'grid',
      size: 40_000,
      codes: 1,
      density: 1,
      seconds: 10,
      effect: 'transform: rotate(-3deg) scale(.9); filter: blur(.6px) contrast(.7);',
    }),
    transfer({
      name: 'fast',
      preset: '#tx-fast',
      viewport: { width: 1920, height: 1080 },
      size: 100_000,
      seconds: 8,
      effect: 'transform: rotate(1deg) scale(.95); filter: blur(.7px) contrast(.8);',
    }),
    // The filters bleed each primary colour into the others, as a camera does.
    transfer({
      name: 'color',
      preset: '#tx-color-fast',
      viewport: { width: 1920, height: 1080 },
      size: 150_000,
      seconds: 8,
      effect: 'transform: rotate(-2deg) scale(.95); filter: blur(1px) saturate(.6) hue-rotate(12deg) contrast(.8);',
    }),
    transfer({
      name: 'color-max',
      preset: '#tx-color-max',
      viewport: { width: 1920, height: 1080 },
      size: 200_000,
      seconds: 8,
      effect: 'transform: rotate(1deg) scale(.95); filter: blur(.7px) saturate(.7) hue-rotate(-10deg) contrast(.8);',
    }),
  ]);
} finally {
  await rm(dir, { recursive: true });
}
