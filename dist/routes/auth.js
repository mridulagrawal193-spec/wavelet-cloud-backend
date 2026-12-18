"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRouter = void 0;
const express_1 = require("express");
const config_1 = require("../config");
const persistentDb_1 = require("../services/persistentDb");
const securityService_1 = require("../services/securityService");
const authMiddleware_1 = require("../middleware/authMiddleware");
exports.authRouter = (0, express_1.Router)();
const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
function issueTokenPair(user, deviceId) {
    const role = user.provider === 'guest' ? 'guest' : 'user';
    const accessJti = (0, securityService_1.generateSecureId)('ajti', 8);
    const refreshJti = (0, securityService_1.generateSecureId)('rjti', 12);
    const accessToken = (0, securityService_1.signJwt)({
        sub: user.id,
        role,
        provider: user.provider,
        planTier: user.planTier || 'free',
        jti: accessJti,
        type: 'access',
    }, ACCESS_TTL_SEC);
    const refreshToken = (0, securityService_1.signJwt)({
        sub: user.id,
        deviceId,
        jti: refreshJti,
        type: 'refresh',
    }, REFRESH_TTL_SEC);
    persistentDb_1.persistentDb.saveRefreshSession({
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
function recordConsentIfAccepted(userId, acceptLegal, req) {
    if (!acceptLegal)
        return;
    persistentDb_1.persistentDb.recordConsent({
        id: (0, securityService_1.generateSecureId)('cns', 8),
        userId,
        privacyVersion: config_1.config.legal.privacyPolicyVersion,
        termsVersion: config_1.config.legal.termsVersion,
        acceptedAt: Date.now(),
        ipHash: (0, securityService_1.sha256Hex)(req.ip || 'unknown').slice(0, 16),
    });
}
/**
 * POST /api/auth/register
 * Creates a verified Wavelet account with scrypt password hashing and JWT session tokens.
 */
exports.authRouter.post('/register', (req, res) => {
    try {
        const { displayName, email, phoneNumber, password, deviceId = 'unknown_device', acceptLegal = true, } = req.body || {};
        if (!password || typeof password !== 'string' || password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters long' });
        }
        const cleanEmail = email ? (0, securityService_1.normalizeIdentifier)('email', String(email)) : undefined;
        const cleanPhone = phoneNumber ? (0, securityService_1.normalizeIdentifier)('phone', String(phoneNumber)) : undefined;
        if (!cleanEmail && !cleanPhone) {
            return res.status(400).json({ error: 'Email or phone number is required' });
        }
        if (cleanEmail && (!cleanEmail.includes('@') || !cleanEmail.includes('.'))) {
            return res.status(400).json({ error: 'Invalid email address format' });
        }
        if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 10) {
            return res.status(400).json({ error: 'Invalid phone number (minimum 10 digits)' });
        }
        if (cleanEmail && persistentDb_1.persistentDb.findUserByEmail(cleanEmail)) {
            return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
        }
        if (cleanPhone && persistentDb_1.persistentDb.findUserByPhone(cleanPhone)) {
            return res.status(409).json({ error: 'An account with this phone number already exists. Please sign in.' });
        }
        const now = Date.now();
        const user = {
            id: (0, securityService_1.generateSecureId)('usr', 10),
            displayName: (typeof displayName === 'string' && displayName.trim().slice(0, 48)) ||
                (cleanEmail ? cleanEmail.split('@')[0] : `Listener ${(cleanPhone || '').slice(-4)}`),
            email: cleanEmail,
            phoneNumber: cleanPhone,
            passwordHash: (0, securityService_1.hashPassword)(password),
            provider: cleanEmail ? 'email' : 'phone',
            isVerified: true,
            planTier: 'free',
            deviceInstallationId: String(deviceId).slice(0, 64),
            createdAt: now,
            lastActiveAt: now,
        };
        persistentDb_1.persistentDb.upsertUser(user, true);
        recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);
        const tokens = issueTokenPair(user, String(deviceId));
        return res.status(201).json({
            user: persistentDb_1.persistentDb.sanitizeUser(user),
            ...tokens,
            cloudData: persistentDb_1.persistentDb.getUserData(user.id),
        });
    }
    catch (err) {
        console.error('[Auth] Register error:', err);
        return res.status(500).json({ error: 'Registration failed' });
    }
});
/**
 * POST /api/auth/login
 * Authenticates existing user via email or phone + password.
 */
exports.authRouter.post('/login', (req, res) => {
    try {
        const { identifier, email, phoneNumber, password, deviceId = 'unknown_device' } = req.body || {};
        const target = String(identifier || email || phoneNumber || '').trim();
        if (!target || !password || typeof password !== 'string') {
            return res.status(400).json({ error: 'Account identifier and password are required' });
        }
        const user = target.includes('@')
            ? persistentDb_1.persistentDb.findUserByEmail(target)
            : persistentDb_1.persistentDb.findUserByPhone(target);
        if (!user || !user.passwordHash || !(0, securityService_1.verifyPassword)(password, user.passwordHash)) {
            return res.status(401).json({ error: 'Invalid credentials. Please check your email/phone and password.' });
        }
        user.lastActiveAt = Date.now();
        persistentDb_1.persistentDb.upsertUser(user, true);
        const tokens = issueTokenPair(user, String(deviceId));
        return res.json({
            user: persistentDb_1.persistentDb.sanitizeUser(user),
            ...tokens,
            cloudData: persistentDb_1.persistentDb.getUserData(user.id),
        });
    }
    catch (err) {
        console.error('[Auth] Login error:', err);
        return res.status(500).json({ error: 'Authentication failed' });
    }
});
/**
 * POST /api/auth/firebase
 * Verifies a real Firebase ID Token server-side with Google Identity Toolkit before issuing Wavelet JWT.
 */
exports.authRouter.post('/firebase', async (req, res) => {
    try {
        const { idToken, displayName, deviceId = 'unknown_device', acceptLegal = true } = req.body || {};
        if (!idToken || typeof idToken !== 'string') {
            return res.status(400).json({ error: 'Valid Firebase idToken is required' });
        }
        if (!config_1.config.firebaseWebApiKey) {
            return res.status(503).json({ error: 'Firebase verification key is not configured on server' });
        }
        const lookupRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config_1.config.firebaseWebApiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken }),
        });
        if (!lookupRes.ok) {
            return res.status(401).json({ error: 'Firebase token verification rejected by Google' });
        }
        const lookupJson = (await lookupRes.json());
        const fbUser = lookupJson?.users?.[0];
        if (!fbUser || !fbUser.localId) {
            return res.status(401).json({ error: 'Unverified Firebase user' });
        }
        const verifiedPhone = fbUser.phoneNumber ? (0, securityService_1.normalizeIdentifier)('phone', fbUser.phoneNumber) : undefined;
        const verifiedEmail = fbUser.email ? (0, securityService_1.normalizeIdentifier)('email', fbUser.email) : undefined;
        let user = (verifiedPhone && persistentDb_1.persistentDb.findUserByPhone(verifiedPhone)) ||
            (verifiedEmail && persistentDb_1.persistentDb.findUserByEmail(verifiedEmail)) ||
            persistentDb_1.persistentDb.getUserById(`usr_fb_${fbUser.localId}`);
        const now = Date.now();
        if (!user) {
            user = {
                id: `usr_fb_${fbUser.localId}`,
                displayName: (typeof displayName === 'string' && displayName.trim().slice(0, 48)) ||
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
        }
        else {
            user.isVerified = true;
            user.lastActiveAt = now;
            if (displayName && typeof displayName === 'string') {
                user.displayName = displayName.trim().slice(0, 48);
            }
        }
        persistentDb_1.persistentDb.upsertUser(user, true);
        recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);
        const tokens = issueTokenPair(user, String(deviceId));
        return res.json({
            user: persistentDb_1.persistentDb.sanitizeUser(user),
            ...tokens,
            cloudData: persistentDb_1.persistentDb.getUserData(user.id),
        });
    }
    catch (err) {
        console.error('[Auth] Firebase exchange error:', err);
        return res.status(500).json({ error: 'Firebase session exchange failed' });
    }
});
/**
 * POST /api/auth/guest
 * Issues a signed limited-scope guest session bound to the device installation ID.
 */
exports.authRouter.post('/guest', (req, res) => {
    const { deviceId = 'device', acceptLegal = true } = req.body || {};
    const cleanDev = String(deviceId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'anon';
    const guestId = `usr_guest_${cleanDev}`;
    const now = Date.now();
    let user = persistentDb_1.persistentDb.getUserById(guestId);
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
    }
    else {
        user.lastActiveAt = now;
    }
    persistentDb_1.persistentDb.upsertUser(user, false);
    recordConsentIfAccepted(user.id, Boolean(acceptLegal), req);
    const tokens = issueTokenPair(user, cleanDev);
    return res.json({
        user: persistentDb_1.persistentDb.sanitizeUser(user),
        ...tokens,
        cloudData: persistentDb_1.persistentDb.getUserData(user.id),
    });
});
/**
 * POST /api/auth/refresh
 * Rotates an unrevoked refresh token into a fresh Access + Refresh pair.
 */
exports.authRouter.post('/refresh', (req, res) => {
    const { refreshToken } = req.body || {};
    if (!refreshToken || typeof refreshToken !== 'string') {
        return res.status(400).json({ error: 'refreshToken required' });
    }
    const decoded = (0, securityService_1.verifyJwt)(refreshToken);
    if (!decoded || decoded.type !== 'refresh' || !decoded.jti || !decoded.sub) {
        return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
    const storedSession = persistentDb_1.persistentDb.getRefreshSession(decoded.jti);
    if (!storedSession || storedSession.revokedAt || storedSession.expiresAt <= Date.now()) {
        // Reuse of a revoked token signals possible token theft -> revoke all user sessions defensively
        if (storedSession?.revokedAt) {
            persistentDb_1.persistentDb.revokeAllUserSessions(decoded.sub);
        }
        return res.status(401).json({ error: 'Refresh session revoked or expired' });
    }
    const user = persistentDb_1.persistentDb.getUserById(decoded.sub);
    if (!user) {
        return res.status(401).json({ error: 'Account no longer exists' });
    }
    // Rotate refresh session
    persistentDb_1.persistentDb.revokeRefreshSession(decoded.jti);
    const tokens = issueTokenPair(user, decoded.deviceId);
    return res.json({
        user: persistentDb_1.persistentDb.sanitizeUser(user),
        ...tokens,
    });
});
/**
 * POST /api/auth/logout
 * Revokes current refresh token (or all sessions if authenticated).
 */
exports.authRouter.post('/logout', authMiddleware_1.optionalAuth, (req, res) => {
    const { refreshToken, allDevices = false } = req.body || {};
    if (refreshToken && typeof refreshToken === 'string') {
        const decoded = (0, securityService_1.verifyJwt)(refreshToken);
        if (decoded?.jti) {
            persistentDb_1.persistentDb.revokeRefreshSession(decoded.jti);
        }
    }
    if (allDevices && req.auth?.sub) {
        persistentDb_1.persistentDb.revokeAllUserSessions(req.auth.sub);
    }
    return res.json({ success: true });
});
