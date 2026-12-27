import { digest } from './envelope.js';

export const $ = (id) => document.getElementById(id);

export function bytes(n) {
  if (n < 1000) return `${n} B`;
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} kB`;
  return `${(n / 1e6).toFixed(1)} MB`;
}

export function duration(seconds) {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** Replace the "browser too old" notice, which shows until this runs. */
export function show(name) {
  $('old').hidden = true;
  $(name).hidden = false;
}

/** Fill a list with files; extra(file) may return an element for the row. */
export function listFiles(ul, files, extra) {
  ul.replaceChildren(
    ...files.map((file) => {
      const li = document.createElement('li');
      const text = document.createElement('div');
      const info = document.createElement('small');
      info.textContent = `${bytes(file.data.length)}, SHA-256 ${digest(file.data)}`;
      text.append(file.name, info);
      li.append(text);
      if (extra) li.append(extra(file));
      return li;
    }),
  );
}

/** Keep the screen on. Returns a function that lets it sleep again. */
export function stayAwake() {
  let lock = null;
  let active = true;
  const request = async () => {
    if (!active || document.visibilityState !== 'visible') return;
    try {
      const got = await navigator.wakeLock.request('screen');
      if (active) lock = got;
      else got.release();
    } catch {
      // Unsupported or refused, for example in battery saver. Not essential.
    }
  };
  document.addEventListener('visibilitychange', request);
  request();
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', request);
    lock?.release();
  };
}
