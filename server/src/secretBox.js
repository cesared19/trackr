// Encrypts secrets Trackr keeps in its database (such as a sign-in provider's client secret), so a copy of the database
// alone doesn't give them away. The key comes from TRACKR_SECRET_KEY, or from a key file Trackr makes next to the
// database on first use (secret.key, readable only by Trackr's user). Back that file up with the database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

let key = null;
function getKey() {
  if (key) return key;
  if (process.env.TRACKR_SECRET_KEY) {
    key = crypto.createHash('sha256').update(process.env.TRACKR_SECRET_KEY).digest();
    return key;
  }
  const file = path.join(DATA_DIR, 'secret.key');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const hex = fs.readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`${file} is not a valid key; remove it only if no secrets were saved with it.`);
  key = Buffer.from(hex, 'hex');
  return key;
}

/** AES-256-GCM: "v1.<iv>.<tag>.<ciphertext>", base64url parts. */
export function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}
export function open(sealed) {
  if (!sealed) return null;
  const [v, iv, tag, data] = String(sealed).split('.');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}
