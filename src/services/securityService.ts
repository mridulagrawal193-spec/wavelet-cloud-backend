import crypto from 'crypto';
import { config } from '../config';

export interface AccessTokenPayload {
  sub: string;
  role: 'user' | 'guest' | 'admin';
  provider: string;
  planTier: 'free' | 'premium' | 'diamond';
  jti: string;
  type: 'access';
  iat: number;
  exp: number;
}

export interface RefreshTokenPayload {
  sub: string;
  deviceId: string;
  jti: string;
  type: 'refresh';
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function generateSecureId(prefix: string, bytes: number = 12): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value || '', 'utf8').digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const parts = (storedHash || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, originalHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export function signJwt<T extends object>(payload: T, expiresInSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + expiresInSec,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(data).digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

export function verifyJwt<T extends { exp?: number }>(token: string): T | null {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, sigB64] = parts;
    const data = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto.createHmac('sha256', config.jwtSecret).update(data).digest();
    const actualSig = base64UrlDecode(sigB64);

    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as T;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signStreamToken(songId: string, userId: string, ttlSec: number = 900): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const uidHash = sha256Hex(userId || 'anon').slice(0, 16);
  const msg = `${songId}:${uidHash}:${exp}`;
  const sig = base64UrlEncode(crypto.createHmac('sha256', config.streamTokenSecret).update(msg).digest());
  return `${exp}.${uidHash}.${sig}`;
}

export function verifyStreamToken(token: string, songId: string): { valid: boolean; uidHash?: string } {
  try {
    const parts = (token || '').split('.');
    if (parts.length !== 3) return { valid: false };
    const [expStr, uidHash, sigB64] = parts;
    const exp = parseInt(expStr, 10);
    if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
      return { valid: false };
    }
    const msg = `${songId}:${uidHash}:${exp}`;
    const expectedSig = base64UrlEncode(crypto.createHmac('sha256', config.streamTokenSecret).update(msg).digest());
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false };
    }
    return { valid: true, uidHash };
  } catch {
    return { valid: false };
  }
}

export function normalizeIdentifier(kind: 'email' | 'phone', raw: string): string {
  const trimmed = (raw || '').trim();
  if (kind === 'email') return trimmed.toLowerCase();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length > 10 && digits.startsWith('91') && digits.length === 12) return `+${digits}`;
  return `+${digits}`;
}
