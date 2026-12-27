import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { pack, unpack } from '../src/envelope.js';
import { readPacket, writePacket, crc32 } from '../src/packet.js';
import { Receiver, Sender } from '../src/transfer.js';

const file = (size, name = 'a.bin') => ({ name, type: '', data: new Uint8Array(randomBytes(size)) });

/** Runs a transfer, dropping packets for which lose(n) is true. */
function run(files, { capacity = 200, lose = () => false, skip = 0, limit = 50 } = {}) {
  const sender = new Sender(pack(files), capacity);
  const receiver = new Receiver();
  for (let i = 0; i < skip; i++) sender.next();
  let seen = 0;
  for (let n = 0; n < sender.blocks * limit + 100; n++) {
    const packet = sender.next();
    if (lose(n)) continue;
    seen++;
    if (receiver.accept(packet) === 'done') {
      return { out: unpack(receiver.current.decoder.payload()), overhead: seen - sender.blocks, sender };
    }
  }
  assert.fail('transfer never completed');
}

const same = (files, out) => {
  assert.equal(out.length, files.length);
  files.forEach((f, i) => {
    assert.equal(out[i].name, f.name);
    assert.ok(Buffer.from(f.data).equals(Buffer.from(out[i].data)), `${f.name} differs`);
  });
};

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('lossless transfer needs exactly one packet per block', () => {
  for (const size of [0, 1, 100, 5000, 200_000]) {
    const files = [file(size)];
    const { out, overhead } = run(files);
    same(files, out);
    assert.equal(overhead, 0);
  }
});

test('several files, unicode names, and an empty file', () => {
  const files = [file(3000, 'résumé – 履歴書.pdf'), file(0, 'empty'), file(10, '../../etc/passwd')];
  same(files, run(files).out);
});

test('compressible data is compressed', () => {
  const files = [{ name: 'log.txt', type: 'text/plain', data: new TextEncoder().encode('hello\n'.repeat(20_000)) }];
  assert.ok(pack(files).length < 2000);
  same(files, run(files).out);
});

test('random loss costs almost no extra packets', () => {
  for (const loss of [0.1, 0.5, 0.9]) {
    const files = [file(40_000)];
    const { out, overhead } = run(files, { lose: () => Math.random() < loss });
    same(files, out);
    assert.ok(overhead <= 5, `overhead ${overhead} at loss ${loss}`);
  }
});

test('large multi-group transfer under loss', () => {
  const files = [file(500_000)];
  const { out, overhead, sender } = run(files, { lose: () => Math.random() < 0.3 });
  same(files, out);
  assert.ok(sender.encoder.layout.groups > 8);
  assert.ok(overhead < sender.blocks * 0.25, `overhead ${overhead} of ${sender.blocks}`);
});

test('joining late works', () => {
  const files = [file(20_000)];
  for (const skip of [50, 1000, 1_000_00]) {
    const { out, overhead } = run(files, { skip });
    same(files, out);
    assert.ok(overhead <= 5);
  }
});

test('periodic loss does not starve a group', () => {
  // For example, only one code of a 2x2 grid is ever in view.
  for (const size of [60_000, 130_000, 200_000]) {
    for (const period of [2, 3, 4]) {
      const files = [file(size)];
      same(files, run(files, { lose: (n) => n % period !== 0 }).out);
    }
  }
});

test('damaged and unrelated codes are ignored', () => {
  const good = writePacket({ id: 1, total: 10, seq: 0, body: new Uint8Array(10) });
  assert.ok(readPacket(good));
  for (let i = 0; i < good.length; i++) {
    const bad = good.slice();
    bad[i] ^= 0x10;
    assert.equal(readPacket(bad), null, `flip at ${i}`);
  }
  assert.equal(new Receiver().accept(new TextEncoder().encode('https://example.com/a/b')), 'foreign');
});

test('a second transfer can interleave with the first', () => {
  const [a, b] = [[file(5000, 'a')], [file(5000, 'b')]];
  const [sa, sb] = [new Sender(pack(a), 200), new Sender(pack(b), 200)];
  const receiver = new Receiver();
  const done = [];
  while (done.length < 2) {
    for (const s of [sa, sb]) {
      if (receiver.accept(s.next()) === 'done') done.push(unpack(receiver.current.decoder.payload()));
    }
  }
  same(a, done[0]);
  same(b, done[1]);
});

test('a corrupted payload is rejected', () => {
  for (const data of [randomBytes(500), Buffer.alloc(5000, 'ab')]) {
    const payload = pack([{ name: 'x', type: '', data: new Uint8Array(data) }]);
    payload[payload.length - 3] ^= 1;
    assert.throws(() => unpack(payload));
  }
});
