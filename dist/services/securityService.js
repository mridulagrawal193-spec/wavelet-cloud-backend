"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateSecureId = generateSecureId;
exports.sha256Hex = sha256Hex;
exports.hashPassword = hashPassword;
exports.verifyPassword = verifyPassword;
exports.signJwt = signJwt;
exports.verifyJwt = verifyJwt;
exports.signStreamToken = signStreamToken;
exports.verifyStreamToken = verifyStreamToken;
exports.normalizeIdentifier = normalizeIdentifier;
const crypto_1 = __importDefault(require("crypto"));
const config_1 = require("../config");
function base64UrlEncode(input) {
    const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function base64UrlDecode(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
    return Buffer.from(padded, 'base64');
}
function generateSecureId(prefix, bytes = 12) {
    return `${prefix}_${crypto_1.default.randomBytes(bytes).toString('hex')}`;
}
function sha256Hex(value) {
    return crypto_1.default.createHash('sha256').update(value || '', 'utf8').digest('hex');
}
function hashPassword(password) {
    const salt = crypto_1.default.randomBytes(16).toString('hex');
    const derived = crypto_1.default.scryptSync(password, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
}
function verifyPassword(password, storedHash) {
    try {
        const parts = (storedHash || '').split('$');
        if (parts.length !== 3 || parts[0] !== 'scrypt')
            return false;
        const [, salt, originalHex] = parts;
        const derived = crypto_1.default.scryptSync(password, salt, 64);
        const original = Buffer.from(originalHex, 'hex');
        if (derived.length !== original.length)
            return false;
        return crypto_1.default.timingSafeEqual(derived, original);
    }
    catch {
        return false;
    }
}
function signJwt(payload, expiresInSec) {
    const nowSec = Math.floor(Date.now() / 1000);
    const fullPayload = {
        ...payload,
        iat: nowSec,
        exp: nowSec + expiresInSec,
    };
    const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
    const data = `${headerB64}.${payloadB64}`;
    const sig = crypto_1.default.createHmac('sha256', config_1.config.jwtSecret).update(data).digest();
    return `${data}.${base64UrlEncode(sig)}`;
}
function verifyJwt(token) {
    try {
        if (!token || typeof token !== 'string')
            return null;
        const parts = token.trim().split('.');
        if (parts.length !== 3)
            return null;
        const [headerB64, payloadB64, sigB64] = parts;
        const data = `${headerB64}.${payloadB64}`;
        const expectedSig = crypto_1.default.createHmac('sha256', config_1.config.jwtSecret).update(data).digest();
        const actualSig = base64UrlDecode(sigB64);
        if (expectedSig.length !== actualSig.length || !crypto_1.default.timingSafeEqual(expectedSig, actualSig)) {
            return null;
        }
        const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
        const nowSec = Math.floor(Date.now() / 1000);
        if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function signStreamToken(songId, userId, ttlSec = 900) {
    const exp = Math.floor(Date.now() / 1000) + ttlSec;
    const uidHash = sha256Hex(userId || 'anon').slice(0, 16);
    const msg = `${songId}:${uidHash}:${exp}`;
    const sig = base64UrlEncode(crypto_1.default.createHmac('sha256', config_1.config.streamTokenSecret).update(msg).digest());
    return `${exp}.${uidHash}.${sig}`;
}
function verifyStreamToken(token, songId) {
    try {
        const parts = (token || '').split('.');
        if (parts.length !== 3)
            return { valid: false };
        const [expStr, uidHash, sigB64] = parts;
        const exp = parseInt(expStr, 10);
        if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
            return { valid: false };
        }
        const msg = `${songId}:${uidHash}:${exp}`;
        const expectedSig = base64UrlEncode(crypto_1.default.createHmac('sha256', config_1.config.streamTokenSecret).update(msg).digest());
        const a = Buffer.from(sigB64, 'utf8');
        const b = Buffer.from(expectedSig, 'utf8');
        if (a.length !== b.length || !crypto_1.default.timingSafeEqual(a, b)) {
            return { valid: false };
        }
        return { valid: true, uidHash };
    }
    catch {
        return { valid: false };
    }
}
function normalizeIdentifier(kind, raw) {
    const trimmed = (raw || '').trim();
    if (kind === 'email')
        return trimmed.toLowerCase();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 10)
        return `+91${digits}`;
    if (digits.length > 10 && digits.startsWith('91') && digits.length === 12)
        return `+${digits}`;
    return `+${digits}`;
}
