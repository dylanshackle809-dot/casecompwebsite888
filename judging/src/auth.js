// Sign-in helpers: session tokens, password hashing, judge access codes and login rate limiting.

const enc = new TextEncoder();

export function b64url(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newToken(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
}

export async function sha256(s) {
  const h = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// PBKDF2 iterations are kept modest so a login fits inside the Workers free plan's CPU limit.
// Logins are also rate limited, which matters more here than raw hash cost.
const ITERATIONS = 20000;

export async function hashPassword(password, salt = newToken(16), iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations }, key, 256);
  return `pbkdf2$${iterations}$${salt}$${b64url(bits)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4) return false;
  const test = await hashPassword(password, parts[2], Number(parts[1]));
  return safeEqual(test, stored);
}

export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Access codes skip look-alike characters (0/O, 1/I/L) so they're easy to read off a card.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31 characters

export function newCode(length = 8) {
  const out = [];
  const a = new Uint8Array(1);
  while (out.length < length) {
    crypto.getRandomValues(a);
    if (a[0] < 248) out.push(ALPHABET[a[0] % 31]); // 248 = 31 * 8, avoids modulo bias
  }
  return out.join('');
}

export function normCode(s) {
  return String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

// ---------- Cookies ----------

export const ADMIN_COOKIE = 'amj_a';
export const JUDGE_COOKIE = 'amj_j';

export function setCookie(name, value, maxAgeSeconds, secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`;
}

export function readCookie(req, name) {
  const header = req.headers.get('cookie') || '';
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

// ---------- Rate limiting ----------
// Judges at the venue usually share one public IP on guest wifi, so their limit is generous.
const LIMITS = { judge: 40, admin: 10 };
const WINDOW_MS = 15 * 60 * 1000;

export async function tooManyAttempts(db, ip, kind) {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND kind = ? AND at > ?`)
    .bind(ip, kind, Date.now() - WINDOW_MS)
    .first();
  return (r?.n || 0) >= LIMITS[kind];
}

export async function recordFailure(db, ip, kind) {
  await db.batch([
    db.prepare(`INSERT INTO login_attempts (ip, kind, at) VALUES (?, ?, ?)`).bind(ip, kind, Date.now()),
    db.prepare(`DELETE FROM login_attempts WHERE at < ?`).bind(Date.now() - WINDOW_MS),
  ]);
}
