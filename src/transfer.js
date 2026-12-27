// Glue between payloads and packets, shared by the UI and the tests.

import { Encoder, Decoder } from './fountain.js';
import { HEADER, readPacket, writePacket } from './packet.js';
import { transferId } from './envelope.js';

export class Sender {
  /** capacity: how many bytes one QR code may hold. */
  constructor(payload, capacity) {
    this.id = transferId(payload);
    this.total = payload.length;
    // Shrink the blocks to spread the payload evenly instead of padding the last.
    const most = capacity - HEADER;
    this.encoder = new Encoder(payload, Math.ceil(this.total / Math.ceil(this.total / most)));
    this.seq = 0;
  }

  get blocks() {
    return this.encoder.layout.blocks;
  }

  next() {
    const seq = this.seq;
    this.seq = (seq + 1) >>> 0;
    return writePacket({ id: this.id, total: this.total, seq, body: this.encoder.packet(seq) });
  }
}

const KEEP = 4;

/** Collects packets. Survives the sender being paused, restarted or swapped. */
export class Receiver {
  constructor() {
    this.transfers = new Map();
    this.current = null;
  }

  /** Returns 'foreign', 'duplicate', 'progress' or 'done'. */
  accept(bytes) {
    const packet = readPacket(bytes);
    if (!packet) return 'foreign';
    const key = `${packet.id}/${packet.total}/${packet.body.length}`;
    let decoder = this.transfers.get(key);
    if (!decoder) {
      decoder = new Decoder(packet.total, packet.body.length);
      if (this.transfers.size === KEEP) this.transfers.delete(this.transfers.keys().next().value);
      this.transfers.set(key, decoder);
    }
    this.current = { id: packet.id, decoder };
    if (!decoder.add(packet.seq, packet.body)) return 'duplicate';
    return decoder.done ? 'done' : 'progress';
  }
}
