import crypto from 'node:crypto';

export function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function hmacHex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function safeEqual(a, b) {
  const A = Buffer.from(String(a)),
    B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Password hashing with scrypt. Format: scrypt$N$salt$hash
const N = 1024;
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, salt, 32, { N }).toString('hex');
  return `scrypt$${N}$${salt}$${h}`;
}
export function verifyPassword(pw, stored) {
  if (!stored || typeof pw !== 'string') return false;
  const [, n, salt, h] = stored.split('$');
  const got = crypto.scryptSync(pw, salt, 32, { N: Number(n) }).toString('hex');
  return safeEqual(got, h);
}

// Signed access tokens (compact HMAC token, not a full JWT).
export function signToken(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export function verifyToken(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(sig, want)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return null;
  }
}

// TOTP (RFC 6238), 6 digits, 30 s steps, SHA-1, base32 secret.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Decode(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase())
    bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totp(secret, timeMs, step = 30) {
  const counter = Math.floor(timeMs / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
  return code;
}
export function verifyTotp(secret, code, timeMs) {
  return [-1, 0, 1].some((w) => totp(secret, timeMs + w * 30000) === String(code));
}
