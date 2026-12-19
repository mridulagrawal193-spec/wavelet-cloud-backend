import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { config } from './config';
import { streamRouter } from './routes/stream';
import { songsRouter } from './routes/songs';
import { lyricsRouter } from './routes/lyrics';
import { analyticsRouter } from './routes/analytics';
import { jamRouter } from './routes/jam';
import { authRouter } from './routes/auth';
import { userRouter } from './routes/user';
import { legalRouter } from './routes/legal';
import { creatorRouter } from './routes/creator';
import { communityRouter } from './routes/community';
import { billingRouter } from './routes/billing';
import { persistentDb } from './services/persistentDb';

const app = express();
app.set('trust proxy', 1);

// Security headers (crossOriginResourcePolicy false allows album art / audio CDN loads in PWA)
app.use(
  helmet({
    crossOriginResourcePolicy: false,
    contentSecurityPolicy: false,
  })
);

// Locked CORS: native mobile clients (no Origin header) allowed; browsers validated in production
const defaultProdOrigins = [
  'https://wavelet-cloud-backend.onrender.com',
  'https://wavelet.music',
  'http://localhost:8081',
  'http://localhost:19006',
];
const allowedOriginSet = new Set([
  ...defaultProdOrigins,
  ...config.allowedOrigins,
]);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || !config.isProduction || allowedOriginSet.has(origin)) {
        return callback(null, true);
      }
      if (/^https?:\/\/localhost(:\d+)?$/i.test(origin) || /^https?:\/\/127\.0\.0\.1(:\d+)?$/i.test(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by Wavelet CORS policy'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Range', 'x-user-id', 'x-owner-key'],
    exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
  })
);

app.use(morgan(config.isProduction ? 'combined' : 'dev'));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Granular Anti-Brute-Force & API Abuse Rate Limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 35,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 900,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'API rate limit exceeded. Please slow down requests.' },
});

app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);

// Serve uploads folder (album artwork, static media)
app.use('/uploads', express.static(path.resolve(config.storage.localDir)));

// Serve exported Wavelet Web/iOS PWA bundle when bundled into public/web-app
const webAppDir = path.resolve(__dirname, '../public/web-app');
if (fs.existsSync(webAppDir)) {
  app.use('/_expo', express.static(path.join(webAppDir, '_expo')));
  app.use('/assets', express.static(path.join(webAppDir, 'assets')));
  app.use('/app', express.static(webAppDir));
  app.use(express.static(webAppDir, { index: false }));
}

// Smart cross-platform WhatsApp Share Landing Page (Android APK + iPhone iOS Safari PWA)
app.get('/install', (req: Request, res: Response) => {
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua);
  const hasWebApp = fs.existsSync(webAppDir);
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <title>Install Wavelet Music</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#03070A; color:#F8FAFC; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
    .card { max-width:440px; width:100%; background:#0B131E; border:1px solid rgba(56,189,248,0.28); border-radius:20px; padding:26px; box-shadow:0 20px 50px rgba(0,0,0,0.6); }
    h1 { margin:0 0 8px; font-size:24px; color:#38BDF8; }
    p { color:#94A3B8; line-height:1.5; font-size:14px; }
    .badge { display:inline-block; background:rgba(29,185,84,0.16); color:#1DB954; border:1px solid rgba(29,185,84,0.4); font-weight:800; font-size:11px; padding:4px 10px; border-radius:999px; margin-bottom:14px; }
    .btn { display:block; text-align:center; text-decoration:none; background:#1DB954; color:#000; font-weight:800; padding:14px 18px; border-radius:14px; margin-top:16px; }
    .box { background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08); border-radius:12px; padding:14px; margin-top:16px; font-size:13px; color:#CBD5E1; }
    .links { margin-top:16px; font-size:12px; text-align:center; }
    .links a { color:#38BDF8; text-decoration:none; margin:0 8px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${isIOS ? 'iPhone / iPad Detected' : 'Android / Desktop Detected'}</div>
    <h1>Wavelet Music v4.2.0</h1>
    <p>Lossless streaming, live Hinglish & Original script lyrics, Wavelet Jam, and Smart Mixes.</p>
    ${hasWebApp
      ? `<a class="btn" href="/app/">Open Wavelet Web App (iPhone & Browser)</a>`
      : `<div class="box">Web App bundle is ready to be copied to <code>public/web-app</code> before deploying.</div>`
    }
    <div class="box">
      <strong>For iPhone / iOS Users:</strong><br/>
      1. Open this page in <strong>Safari</strong>.<br/>
      2. Tap the <strong>Share</strong> icon.<br/>
      3. Tap <strong>Add to Home Screen</strong> to install Wavelet as an app.
    </div>
    <div class="box">
      <strong>For Android Users:</strong><br/>
      Install from Google Play or open the shared <code>Wavelet-v4.2.0-Update.apk</code> file.
    </div>
    <div class="links">
      <a href="/privacy">Privacy Policy</a> •
      <a href="/terms">Terms of Service</a> •
      <a href="/dmca">Copyright / DMCA</a>
    </div>
  </div>
</body>
</html>`);
});

// WhatsApp / Deep Link Jam Redirector so wavelet.music / Render links launch mobile Jam cleanly
app.get('/jam/:roomCode', (req: Request, res: Response) => {
  const code = String(req.params.roomCode || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Join Wavelet Jam #${code}</title>
  <style>
    body { margin:0; font-family:-apple-system,sans-serif; background:#03070A; color:#F8FAFC; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
    .card { max-width:420px; width:100%; background:#0A131E; border:1px solid rgba(29,185,84,0.35); border-radius:20px; padding:26px; text-align:center; }
    .code { font-size:32px; font-weight:900; letter-spacing:4px; color:#38BDF8; margin:10px 0 18px; }
    .btn { display:block; background:#1DB954; color:#000; font-weight:800; padding:14px; border-radius:14px; text-decoration:none; margin-top:12px; }
    .subBtn { display:block; background:rgba(56,189,248,0.12); color:#38BDF8; border:1px solid rgba(56,189,248,0.35); font-weight:700; padding:12px; border-radius:14px; text-decoration:none; margin-top:10px; }
  </style>
</head>
<body>
  <div class="card">
    <h1 style="margin:0 0 6px;font-size:22px;">Wavelet Jam Live Session</h1>
    <p style="color:#94A3B8;font-size:14px;">Tap below to listen in real-time sync with your friend.</p>
    <div class="code">#${code}</div>
    <a class="btn" href="wavelet://jam?code=${code}">Open in Wavelet App</a>
    <a class="subBtn" href="/app/?jam=${code}">Join in Safari / Web App</a>
  </div>
  <script>setTimeout(function(){ window.location.href = "wavelet://jam?code=${code}"; }, 300);</script>
</body>
</html>`);
});

// Mount Legal & Auth & User Routes
app.use(legalRouter);
app.use('/api/auth', authRouter);
app.use('/api/user', userRouter);
app.use('/api/creator', creatorRouter);
app.use('/api/community', communityRouter);
app.use('/api/billing', billingRouter);

// Mount Streaming, Catalog, Lyrics, Analytics & Jam Routes
app.use('/api/stream', streamRouter);
app.use('/api/songs', songsRouter);
app.use('/api/lyrics', lyricsRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/jam', jamRouter);

// Health Check Endpoint
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'Wavelet Cloud Streaming Engine',
    version: '4.2.0',
    uptime: process.uptime(),
    storageMode: config.storage.mode,
    timestamp: new Date().toISOString(),
  });
});

// Root public directory (zero secret keys leaked in HTML!)
app.get('/', (_req: Request, res: Response) => {
  res.send(`
    <html>
      <head><title>Wavelet Cloud Streaming Engine</title></head>
      <body style="background:#03070A;color:#f8fafc;font-family:-apple-system,sans-serif;padding:40px;">
        <h1 style="color:#00D2FF;">Wavelet Cloud Audio Streaming API</h1>
        <p style="color:#94A3B8;">Production authentication, sync, lyrics & streaming backend for Wavelet Music.</p>
        <ul>
          <li><strong>Auth API:</strong> <code>/api/auth/*</code> (scrypt + JWT + Firebase exchange)</li>
          <li><strong>User Cloud Sync & Data Export:</strong> <code>/api/user/*</code></li>
          <li><strong>Audio Streams:</strong> <code>GET /api/stream/:songId</code></li>
          <li><strong>Song Catalog:</strong> <code>GET /api/songs</code></li>
          <li><strong>Legal Pages:</strong> <a style="color:#38BDF8;" href="/privacy">Privacy Policy</a> • <a style="color:#38BDF8;" href="/terms">Terms</a> • <a style="color:#38BDF8;" href="/dmca">DMCA</a></li>
        </ul>
      </body>
    </html>
  `);
});

// Centralized sanitized error handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Wavelet Cloud Error]', config.isProduction ? err?.message : err);
  res.status(err?.status || 500).json({
    error: config.isProduction ? 'Internal Wavelet Cloud Server Error' : err?.message || 'Internal Error',
  });
});

const server = app.listen(config.port, () => {
  console.log(`\nWavelet Cloud API running cleanly on http://localhost:${config.port} (env: ${config.nodeEnv})`);
});

process.on('SIGTERM', () => {
  persistentDb.flushNow();
  server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
  persistentDb.flushNow();
  server.close(() => process.exit(0));
});
