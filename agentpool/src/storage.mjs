import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BLOB_DIR, SIGN_SECRET } from './config.mjs';

fs.mkdirSync(BLOB_DIR, { recursive: true });

export function sha256Hex(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function putBlob(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  const sha256 = sha256Hex(buf);
  const filePath = path.join(BLOB_DIR, sha256);
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(BLOB_DIR, { recursive: true });
    fs.writeFileSync(filePath, buf);
  }
  return { sha256, bytes: buf.length };
}

export function signBlobUrl(sha256, ttlSec = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = crypto.createHmac('sha256', SIGN_SECRET).update(`${sha256}:${exp}`).digest('hex');
  return `/api/blobs/${sha256}?exp=${exp}&sig=${sig}`;
}

export function verifyBlobSig(sha256, exp, sig) {
  if (!/^[a-f0-9]{64}$/.test(String(sha256 || ''))) return false;
  if (!/^[a-f0-9]{64}$/i.test(String(sig || ''))) return false;
  const expNum = Number(exp);
  if (!expNum || expNum < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', SIGN_SECRET).update(`${sha256}:${expNum}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(String(sig).toLowerCase(), 'utf8'));
}

export function getBlobPath(sha256) {
  if (!/^[a-f0-9]{64}$/.test(String(sha256 || ''))) return null;
  const p = path.join(BLOB_DIR, sha256);
  return fs.existsSync(p) ? p : null;
}

export function readBlobBuffer(sha256) {
  const p = getBlobPath(sha256);
  return p ? fs.readFileSync(p) : null;
}
