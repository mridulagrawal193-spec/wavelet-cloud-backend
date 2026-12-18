"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
dotenv_1.default.config();
const DEFAULT_WEAK_SECRET = 'wavelet_master_owner_key_2026';
function resolveSecureSecret(envName, label) {
    const val = (process.env[envName] || '').trim();
    if (val && val !== DEFAULT_WEAK_SECRET && val.length >= 16) {
        return val;
    }
    const generated = crypto_1.default.randomBytes(32).toString('hex');
    if (process.env.NODE_ENV === 'production') {
        console.warn(`[SECURITY WARNING] ${envName} (${label}) is missing or weak in production. Using ephemeral runtime key — set ${envName} (>= 32 chars) in Render environment variables for persistent tokens across restarts.`);
    }
    return generated;
}
exports.config = {
    port: parseInt(process.env.PORT || '4000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    isProduction: process.env.NODE_ENV === 'production',
    dataDir: path_1.default.resolve(process.env.DATA_DIR || './data/db'),
    jwtSecret: resolveSecureSecret('JWT_SECRET', 'Session JWT Signing Key'),
    streamTokenSecret: resolveSecureSecret('STREAM_TOKEN_SECRET', 'Audio URL Signing Key'),
    ownerSecret: resolveSecureSecret('OWNER_API_SECRET', 'Owner Upload API Secret'),
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    firebaseWebApiKey: process.env.FIREBASE_WEB_API_KEY ||
        process.env.EXPO_PUBLIC_FIREBASE_API_KEY ||
        '',
    legal: {
        appName: 'Wavelet Music',
        companyName: 'Wavelet Technologies',
        privacyPolicyVersion: '2026.12.1',
        termsVersion: '2026.12.1',
        privacyEmail: process.env.PRIVACY_EMAIL || 'privacy@wavelet.music',
        dmcaEmail: process.env.DMCA_EMAIL || 'copyright@wavelet.music',
    },
    storage: {
        mode: (process.env.STORAGE_MODE || 'local'),
        localDir: path_1.default.resolve(process.env.LOCAL_STORAGE_DIR || './uploads'),
        s3: {
            endpoint: process.env.S3_ENDPOINT || '',
            region: process.env.S3_REGION || 'auto',
            accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
            secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
            bucket: process.env.S3_BUCKET_NAME || 'wavelet-music',
            cdnUrl: process.env.S3_PUBLIC_CDN_URL || '',
        },
    },
    lyrics: {
        lrclibApiUrl: process.env.LRCLIB_API_URL || 'https://lrclib.net/api',
        lyricFindApiKey: process.env.LYRICFIND_API_KEY || '',
    },
};
