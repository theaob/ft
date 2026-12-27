// Builds three pages from the same sources. Each is one HTML file, with the
// decoder's WebAssembly inside where needed, that also runs straight from disk.
//   dist/web/             the hosted page: send and receive
//   dist/ft-publisher.html  send only
//   dist/receiver.html      receive only, for the Android app

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = new URL('.', import.meta.url).pathname;

const bundle = async (entry, plugins = []) => {
  const result = await build({
    entryPoints: [`${root}src/${entry}`],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2022', 'safari16.4'],
    legalComments: 'inline',
    logLevel: 'warning',
    write: false,
    plugins,
  });
  return result.outputFiles[0].text;
};

const inline = {
  name: 'inline',
  setup(b) {
    b.onResolve({ filter: /^inline:/ }, ({ path }) => ({ path: path.slice(7), namespace: 'inline' }));
    b.onLoad({ filter: /.*/, namespace: 'inline' }, async ({ path }) => {
      if (path.endsWith('.js')) return { contents: await bundle(path), loader: 'text' };
      const wasm = await readFile(require.resolve(`zxing-wasm/reader/${path}`));
      return { contents: deflateRawSync(wasm, { level: 9 }).toString('base64'), loader: 'text' };
    });
  },
};

const css = await readFile(`${root}src/style.css`, 'utf8');
const template = await readFile(`${root}src/index.html`, 'utf8');
const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

const licenses = await Promise.all(
  ['nayuki-qr-code-generator', 'fflate', '@noble/hashes', 'zxing-wasm'].map(
    async (name) => `${name}\n\n${(await readFile(`${root}node_modules/${name}/LICENSE`, 'utf8')).trim()}`,
  ),
);
const notices = [
  'Third-party software in this file:',
  ...licenses,
  'zxing-cpp (compiled into zxing-wasm): Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0',
].join('\n\n\n').replaceAll('--', '==');

/** keep: which marked parts of the template this page includes. */
async function page(out, { entry, title, keep }) {
  const js = (await bundle(entry, [inline])).replaceAll('</script', '<\\/script');
  // default-src 'none' leaves connect-src, img-src and the rest closed: scripts
  // on the page cannot make network requests.
  const csp = [
    "default-src 'none'",
    `script-src ${hash(js)} 'wasm-unsafe-eval'`,
    `style-src ${hash(css)}`,
    "worker-src 'self' blob:",
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const parts = { CSP: csp, CSS: css, JS: js, TITLE: title };
  const html = template
    .replace(/ *<!--(\w+)-->\n([^]*?) *<!--\/\1-->\n/g, (_, name, body) => (keep.includes(name) ? body : ''))
    .replace(/\{\{(\w+)\}\}/g, (_, name) => parts[name])
    .concat(`<!--\n${notices}\n-->\n`);
  await writeFile(`${root}dist/${out}`, html);
  console.log(`dist/${out} ${(html.length / 1024).toFixed(0)} KiB`);
}

await rm(`${root}dist`, { recursive: true, force: true });
await mkdir(`${root}dist/web`, { recursive: true });
await Promise.all([
  page('web/index.html', { entry: 'main.js', title: 'ft: air-gapped file transfer', keep: ['web', 'send', 'receive'] }),
  page('ft-publisher.html', { entry: 'main-send.js', title: 'ft publisher', keep: ['send'] }),
  page('receiver.html', { entry: 'main-receive.js', title: 'ft receiver', keep: ['receive'] }),
  copyFile(`${root}src/sw.js`, `${root}dist/web/sw.js`),
]);
