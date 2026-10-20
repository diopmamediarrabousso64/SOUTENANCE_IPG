'use strict';
// Mots de passe (scrypt) et jetons de session signés (HMAC-SHA256), sans dépendance externe.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SECRET_FILE = path.join(__dirname, '..', 'data', '.secret');
function secret() {
  if (process.env.MEDICARE_SECRET) return process.env.MEDICARE_SECRET;
  if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(SECRET_FILE, 'utf8');
}
const SECRET = secret();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 32);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}
function b64(s) { return Buffer.from(s).toString('base64url'); }
function sign(payload, ttlSec = 8 * 3600) {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const ref = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== ref.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(ref))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch { return null; }
}
module.exports = { hashPassword, verifyPassword, sign, verify };
