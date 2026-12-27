// The hosted page: both directions, switched by the URL's hash.

import { initReceive, stopReceive } from './receive.js';
import { initSend, stopSend } from './send.js';
import { $, show } from './ui.js';

function route() {
  const mode = location.hash === '#send' ? 'send' : 'receive';
  for (const name of ['send', 'receive']) {
    $(name).hidden = true;
    if (name === mode) $(`tab-${name}`).setAttribute('aria-current', 'page');
    else $(`tab-${name}`).removeAttribute('aria-current');
  }
  show(mode);
  if (mode === 'send') stopReceive();
  else stopSend();
}

initReceive();
initSend();
addEventListener('hashchange', route);
route();
// The tabs' hashes match section ids; do not let the browser scroll to them.
scrollTo(0, 0);

if (location.protocol === 'https:' || location.hostname === 'localhost') {
  $('offline').hidden = false;
  navigator.serviceWorker?.register('./sw.js').catch(() => {});
}
