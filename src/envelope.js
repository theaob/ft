// The payload carried by one transfer: one or more files, compressed when that
// helps, plus a SHA-256 the receiver checks before offering anything to save.
//
//   0   1  flags (bit 0: body is raw DEFLATE)
//   1   4  length of the uncompressed body
//   5  32  SHA-256 of the uncompressed body
//  37   n  body: u32 length of the JSON file list, the list, then the files

import { deflateSync, inflateSync } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';

const HEAD = 37;
export const MAX_BODY = 1024 * 1024 * 1024;

export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const digest = (bytes) => hex(sha256(bytes));

/** files: [{ name, type, data: Uint8Array }] */
export function pack(files) {
  const meta = new TextEncoder().encode(
    JSON.stringify(files.map(({ name, type, data }) => ({ name, type, size: data.length }))),
  );
  const body = new Uint8Array(4 + meta.length + files.reduce((n, f) => n + f.data.length, 0));
  new DataView(body.buffer).setUint32(0, meta.length);
  body.set(meta, 4);
  let at = 4 + meta.length;
  for (const { data } of files) {
    body.set(data, at);
    at += data.length;
  }

  const deflated = deflateSync(body, { level: 9 });
  const compressed = deflated.length < body.length;
  const stored = compressed ? deflated : body;
  const payload = new Uint8Array(HEAD + stored.length);
  payload[0] = compressed ? 1 : 0;
  new DataView(payload.buffer).setUint32(1, body.length);
  payload.set(sha256(body), 5);
  payload.set(stored, HEAD);
  return payload;
}

export function unpack(payload) {
  if (payload.length < HEAD) throw new Error('Transfer is truncated');
  const size = new DataView(payload.buffer, payload.byteOffset).getUint32(1);
  if (size > MAX_BODY) throw new Error('Transfer is too large');
  const stored = payload.subarray(HEAD);
  // The output buffer is fixed at the declared size, so a hostile stream
  // cannot expand past it.
  const body = payload[0] & 1 ? inflateSync(stored, { out: new Uint8Array(size) }) : stored;
  if (body.length !== size || hex(sha256(body)) !== hex(payload.subarray(5, HEAD))) {
    throw new Error('SHA-256 mismatch');
  }

  const metaLength = new DataView(body.buffer, body.byteOffset).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + metaLength)));
  let at = 4 + metaLength;
  return meta.map(({ name, type, size: length }) => {
    const data = body.subarray(at, at + length);
    if (data.length !== length) throw new Error('File list does not match contents');
    at += length;
    return { name: String(name), type: String(type || ''), data };
  });
}

/** Short id shown on both screens and carried in every packet. */
export function transferId(payload) {
  return new DataView(sha256(payload).buffer).getUint32(0);
}
export const formatId = (id) => id.toString(16).padStart(8, '0').replace(/(.{4})/, '$1 ');
