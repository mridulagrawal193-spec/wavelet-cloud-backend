import { Router, Request, Response } from 'express';
import { config } from '../config';
import { persistentDb, StoredUser } from '../services/persistentDb';
import {
  generateSecureId,
  hashPassword,
  verifyPassword,
  signJwt,
  verifyJwt,
  normalizeIdentifier,
  sha256Hex,
  AccessTokenPayload,
  RefreshTokenPayload,
} from '../services/securityService';
import { optionalAuth, AuthenticatedRequest } from '../middleware/authMiddleware';

export const authRouter = Router();

const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

function issueTokenPair(user: StoredUser, deviceId: string) {
  const role: 'user' | 'guest' = user.provider === 'guest' ? 'guest' : 'user';
  const accessJti = generateSecureId('ajti', 8);
  const refreshJti = generateSecureId('rjti', 12);

  const accessToken = signJwt<Omit<AccessTokenPayload, 'iat' | 'exp'>>(
    {
      sub: user.id,
      role,
      provider: user.provider,
      planTier: user.planTier || 'free',
      jti: accessJti,
      type: 'access',
    },
    ACCESS_TTL_SEC
  );

  const refreshToken = signJwt<Omit<RefreshTokenPayload, 'iat' | 'exp'>>(
    {
      sub: user.id,
      deviceId,
      jti: refreshJti,
      type: 'refresh',
    },
    REFRESH_TTL_SEC
  );

  persistentDb.saveRefreshSession({
    jti: refreshJti,
    userId: user.id,
    deviceId,
    createdAt: Date.now(),
    expiresAt: Date.now() + REFRESH_TTL_SEC * 1000,
  });

  return {
    accessToken,
    refreshToken,
    expiresInSec: ACCESS_TTL_SEC,
  };
}

function recordConsentIfAccepted(userId: string, acceptLegal: boolean, req: Request) {
  if (!acceptLegal) return;
  persistentDb.recordConsent({
    id: generateSecureId('cns', 8),
    userId,
    privacyVersion: config.legal.privacyPolicyVersion,
    termsVersion: config.legal.termsVersion,
    acceptedAt: Date.now(),
    ipHash: sha256Hex(req.ip || 'unknown').slice(0, 16),
  });
}

/**
 * POST /api/auth/register
 * Creates a verified Wavelet account with scrypt password hashing and JWT session tokens.
 */
authRouter.post('/register', (req: Request, res: Response) => {
  try {
    const {
      displayName,
      email,
      phoneNumber,
      password,
      deviceId = 'unknown_device',
      acceptLegal = true,
    } = req.body || {};

    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const cleanEmail = email ? normalizeIdentifier('email', String(email)) : undefined;
    const cleanPhone = phoneNumber ? normalizeIdentifier('phone', String(phoneNumber)) : undefined;

    if (!cleanEmail && !cleanPhone) {
      return res.status(400).json({ error: 'Email or phone number is required' });
    }
    if (cleanEmail && (!cleanEmail.includes('@') || !cleanEmail.includes('.'))) {
      return res.status(400).json({ error: 'Invalid email address format' });
    }
    if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'Invalid phone number (minimum 10 digits)' });
    }

    if (cleanEmail && persistentDb.findUserByEmail(cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    }
    if (cleanPhone && persistentDb.findUserByPhone(cleanPhone)) {
      return res.status(409).json({ error: 'An account with this phone number already exists. Please sign in.' });
    }

    const now = Date.now();
    const user: StoredUser = {
      id: generateSecureId('usr', 10),
      displayName:
        (typeof displayName === 'string' && displayName.trim().slice(0, 48)) ||
        (cleanEmail ? cleanEmail.split('@')[0] : `Listener ${(cleanPhone || '').slice(-4)}`),
      email: cleanEmail,
      phoneNumber: cleanPhone,
      passwordHash: hashPassword(password),
      provider: cleanEmail ? 'email' : 'phone',
      isVerified: true,
      planTier: 'free',
      deviceInstallationId: String(deviceId).slice(0, 64),
      createdAt: now,
      lastActiveAt: now,
    };

    persistentDb.upsertUser(user, true);
    recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);

    const tokens = issueTokenPair(user, String(deviceId));
    return res.status(201).json({
      user: persistentDb.sanitizeUser(user),
      ...tokens,
      cloudData: persistentDb.getUserData(user.id),
    });
  } catch (err) {
    console.error('[Auth] Register error:', err);
    return res.status(500).json({ error: 'Registration failed' });
  }
});

/**
 * POST /api/auth/login
 * Authenticates existing user via email or phone + password.
 */
authRouter.post('/login', (req: Request, res: Response) => {
  try {
    const { identifier, email, phoneNumber, password, deviceId = 'unknown_device' } = req.body || {};
    const target = String(identifier || email || phoneNumber || '').trim();
    if (!target || !password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Account identifier and password are required' });
    }

    const user = target.includes('@')
      ? persistentDb.findUserByEmail(target)
      : persistentDb.findUserByPhone(target);

    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid credentials. Please check your email/phone and password.' });
    }

    user.lastActiveAt = Date.now();
    persistentDb.upsertUser(user, true);

    const tokens = issueTokenPair(user, String(deviceId));
    return res.json({
      user: persistentDb.sanitizeUser(user),
      ...tokens,
      cloudData: persistentDb.getUserData(user.id),
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    return res.status(500).json({ error: 'Authentication failed' });
  }
});

/**
 * POST /api/auth/firebase
 * Verifies a real Firebase ID Token server-side with Google Identity Toolkit before issuing Wavelet JWT.
 */
authRouter.post('/firebase', async (req: Request, res: Response) => {
  try {
    const { idToken, displayName, deviceId = 'unknown_device', acceptLegal = true } = req.body || {};
    if (!idToken || typeof idToken !== 'string') {
      return res.status(400).json({ error: 'Valid Firebase idToken is required' });
    }
    if (!config.firebaseWebApiKey) {
      return res.status(503).json({ error: 'Firebase verification key is not configured on server' });
    }

    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!lookupRes.ok) {
      return res.status(401).json({ error: 'Firebase token verification rejected by Google' });
    }

    const lookupJson = (await lookupRes.json()) as any;
    const fbUser = lookupJson?.users?.[0];
    if (!fbUser || !fbUser.localId) {
      return res.status(401).json({ error: 'Unverified Firebase user' });
    }

    const verifiedPhone = fbUser.phoneNumber ? normalizeIdentifier('phone', fbUser.phoneNumber) : undefined;
    const verifiedEmail = fbUser.email ? normalizeIdentifier('email', fbUser.email) : undefined;

    let user =
      (verifiedPhone && persistentDb.findUserByPhone(verifiedPhone)) ||
      (verifiedEmail && persistentDb.findUserByEmail(verifiedEmail)) ||
      persistentDb.getUserById(`usr_fb_${fbUser.localId}`);

    const now = Date.now();
    if (!user) {
      user = {
        id: `usr_fb_${fbUser.localId}`,
        displayName:
          (typeof displayName === 'string' && displayName.trim().slice(0, 48)) ||
          fbUser.displayName ||
          (verifiedEmail ? verifiedEmail.split('@')[0] : `Listener ${(verifiedPhone || '0000').slice(-4)}`),
        email: verifiedEmail,
        phoneNumber: verifiedPhone,
        provider: verifiedPhone ? 'phone' : 'firebase',
        isVerified: true,
        planTier: 'free',
        deviceInstallationId: String(deviceId).slice(0, 64),
        createdAt: now,
        lastActiveAt: now,
      };
    } else {
      user.isVerified = true;
      user.lastActiveAt = now;
      if (displayName && typeof displayName === 'string') {
        user.displayName = displayName.trim().slice(0, 48);
      }
    }

    persistentDb.upsertUser(user, true);
    recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);

    const tokens = issueTokenPair(user, String(deviceId));
    return res.json({
      user: persistentDb.sanitizeUser(user),
      ...tokens,
      cloudData: persistentDb.getUserData(user.id),
    });
  } catch (err) {
    console.error('[Auth] Firebase exchange error:', err);
    return res.status(500).json({ error: 'Firebase session exchange failed' });
  }
});

/**
 * POST /api/auth/guest
 * Issues a signed limited-scope guest session bound to the device installation ID.
 */
authRouter.post('/guest', (req: Request, res: Response) => {
  const { deviceId = 'device', acceptLegal = true } = req.body || {};
  const cleanDev = String(deviceId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'anon';
  const guestId = `usr_guest_${cleanDev}`;
  const now = Date.now();

  let user = persistentDb.getUserById(guestId);
  if (!user) {
    user = {
      id: guestId,
      displayName: 'Guest Listener',
      provider: 'guest',
      isVerified: false,
      planTier: 'free',
      deviceInstallationId: cleanDev,
      createdAt: now,
      lastActiveAt: now,
    };
  } else {
    user.lastActiveAt = now;
  }

  persistentDb.upsertUser(user, false);
  recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);

  const tokens = issueTokenPair(user, cleanDev);
  return res.json({
    user: persistentDb.sanitizeUser(user),
    ...tokens,
    cloudData: persistentDb.getUserData(user.id),
  });
});

/**
 * POST /api/auth/refresh
 * Rotates an unrevoked refresh token into a fresh Access + Refresh pair.
 */
authRouter.post('/refresh', (req: Request, res: Response) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({ error: 'refreshToken required' });
  }

  const decoded = verifyJwt<RefreshTokenPayload>(refreshToken);
  if (!decoded || decoded.type !== 'refresh' || !decoded.jti || !decoded.sub) {
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }

  const storedSession = persistentDb.getRefreshSession(decoded.jti);
  if (!storedSession || storedSession.revokedAt || storedSession.expiresAt <= Date.now()) {
    // Reuse of a revoked token signals possible token theft -> revoke all user sessions defensively
    if (storedSession?.revokedAt) {
      persistentDb.revokeAllUserSessions(decoded.sub);
    }
    return res.status(401).json({ error: 'Refresh session revoked or expired' });
  }

  const user = persistentDb.getUserById(decoded.sub);
  if (!user) {
    return res.status(401).json({ error: 'Account no longer exists' });
  }

  // Rotate refresh session
  persistentDb.revokeRefreshSession(decoded.jti);
  const tokens = issueTokenPair(user, decoded.deviceId);
  return res.json({
    user: persistentDb.sanitizeUser(user),
    ...tokens,
  });
});

/**
 * POST /api/auth/logout
 * Revokes current refresh token (or all sessions if authenticated).
 */
authRouter.post('/logout', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const { refreshToken, allDevices = false } = req.body || {};
  if (refreshToken && typeof refreshToken === 'string') {
    const decoded = verifyJwt<RefreshTokenPayload>(refreshToken);
    if (decoded?.jti) {
      persistentDb.revokeRefreshSession(decoded.jti);
    }
  }
  if (allDevices && req.auth?.sub) {
    persistentDb.revokeAllUserSessions(req.auth.sub);
  }
  return res.json({ success: true });
});
