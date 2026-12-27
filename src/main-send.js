// The publisher: a small send-only page to carry to the air-gapped machine.

import { initSend } from './send.js';
import { show } from './ui.js';

initSend();
show('send');
