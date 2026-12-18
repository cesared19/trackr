// Profile photos: a small square image per person, chosen in their profile (or by an admin in People).
//
// The browser crops and scales the picture to 256 × 256 before sending it, so what's stored is small; the server
// still checks that it really is a PNG, JPEG or WebP (by its first bytes, not its name) and caps its size. Photos are
// served at /avatar/{id}/photo/{key}: images can't send the sign-in header, so the key, random and new with every
// photo, is what keeps the addresses from being guessed, and lets browsers keep a photo for good.
import crypto from 'node:crypto';
import { db, HttpError, now } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS user_photos (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  photo_key  TEXT NOT NULL,
  mime       TEXT NOT NULL,
  data       BLOB NOT NULL,
  updated_at TEXT NOT NULL
)`);

export const MAX_PHOTO_BYTES = 512 * 1024;
const TYPES = [
  ['image/png', (b) => b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG'],
  ['image/jpeg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/webp', (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
];

// user id → photo key, read once and kept in step on every change (serializers ask for it often)
let keys = null;
const allKeys = () => {
  if (!keys) keys = new Map(db.prepare('SELECT user_id, photo_key FROM user_photos').all().map((r) => [r.user_id, r.photo_key]));
  return keys;
};

/** The photo's path for a user, or null when they have none. */
export function photoPath(userId) {
  const key = allKeys().get(Number(userId));
  return key ? `/avatar/${userId}/photo/${key}` : null;
}

/** Stores a photo from a data: URL (or base64 with a type); returns its path. */
export function setPhoto(userId, image) {
  const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(image ?? ''));
  if (!m) throw new HttpError(400, 'Send the photo as a PNG, JPEG or WebP image.', { image: 'Choose a PNG, JPEG or WebP image.' });
  const data = Buffer.from(m[2], 'base64');
  if (!data.length) throw new HttpError(400, 'The photo is empty.', { image: 'The photo is empty.' });
  if (data.length > MAX_PHOTO_BYTES) throw new HttpError(400, 'The photo is too large (512 KB at most).', { image: 'The photo is too large (512 KB at most).' });
  const type = TYPES.find(([, is]) => is(data));
  if (!type) throw new HttpError(400, 'That isn\'t a PNG, JPEG or WebP image.', { image: 'Choose a PNG, JPEG or WebP image.' });
  const key = crypto.randomBytes(12).toString('hex');
  db.prepare(`INSERT INTO user_photos (user_id, photo_key, mime, data, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET photo_key = excluded.photo_key, mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`)
    .run(Number(userId), key, type[0], data, now());
  allKeys().set(Number(userId), key);
  return photoPath(userId);
}

export function removePhoto(userId) {
  db.prepare('DELETE FROM user_photos WHERE user_id = ?').run(Number(userId));
  allKeys().delete(Number(userId));
}

/** The stored photo for a user and key, or null. */
export function readPhoto(userId, key) {
  const r = db.prepare('SELECT photo_key, mime, data FROM user_photos WHERE user_id = ?').get(Number(userId));
  if (!r || !key || r.photo_key.length !== String(key).length || !crypto.timingSafeEqual(Buffer.from(r.photo_key), Buffer.from(String(key)))) return null;
  return { mime: r.mime, data: Buffer.from(r.data) };
}

/** Deleted users: the table's foreign key removes the row; this keeps the cache in step. */
export const forgetPhotoCache = () => { keys = null; };

// ---------------- initials images (/avatar/ID.svg) ----------------
// Anyone may load them (an <img> sends no sign-in), so the address carries a key made from a server secret, as
// photos do: without it the image is a plain grey circle, and walking the numbers tells nobody's initials.
db.exec('CREATE TABLE IF NOT EXISTS app_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
let avatarSecret = null;
function secretForAvatars() {
  if (avatarSecret) return avatarSecret;
  db.prepare("INSERT OR IGNORE INTO app_secrets (name, value) VALUES ('avatars', ?)").run(crypto.randomBytes(32).toString('hex'));
  avatarSecret = db.prepare("SELECT value FROM app_secrets WHERE name = 'avatars'").get().value;
  return avatarSecret;
}
export const avatarKey = (userId) => crypto.createHmac('sha256', secretForAvatars()).update(`avatar:${Number(userId)}`).digest('base64url').slice(0, 16);
/** The address of someone's initials image, with its key. */
export const initialsPath = (userId) => `/avatar/${Number(userId)}.svg?k=${avatarKey(userId)}`;
/** Whether a key is the one of that person's initials image. */
export function initialsKeyOk(userId, key) {
  const want = Buffer.from(avatarKey(userId));
  const got = Buffer.from(String(key ?? ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
