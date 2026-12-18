"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.userRouter = void 0;
const express_1 = require("express");
const authMiddleware_1 = require("../middleware/authMiddleware");
const persistentDb_1 = require("../services/persistentDb");
exports.userRouter = (0, express_1.Router)();
// All user routes require a valid JWT Bearer access token
exports.userRouter.use(authMiddleware_1.requireAuth);
/**
 * GET /api/user/me
 */
exports.userRouter.get('/me', (req, res) => {
    const userId = req.auth.sub;
    const user = persistentDb_1.persistentDb.getUserById(userId);
    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }
    return res.json({
        user: persistentDb_1.persistentDb.sanitizeUser(user),
        consents: persistentDb_1.persistentDb.getUserConsents(userId),
    });
});
/**
 * GET /api/user/sync
 * Pulls user's persisted playlists, liked tracks, history, and audio preferences.
 */
exports.userRouter.get('/sync', (req, res) => {
    const userId = req.auth.sub;
    const data = persistentDb_1.persistentDb.getUserData(userId);
    return res.json({ cloudData: data });
});
/**
 * PUT /api/user/sync
 * Syncs client delta mutations to persistent backend store safely.
 * Note: Client cannot escalate planTier or modify another user's partition.
 */
exports.userRouter.put('/sync', (req, res) => {
    const userId = req.auth.sub;
    const body = req.body || {};
    const patch = {};
    if (Array.isArray(body.likedTrackIds)) {
        patch.likedTrackIds = body.likedTrackIds.slice(0, 5000).map(String);
    }
    if (Array.isArray(body.likedTracksMeta)) {
        patch.likedTracksMeta = body.likedTracksMeta.slice(0, 2000);
    }
    if (Array.isArray(body.playlists)) {
        patch.playlists = body.playlists.slice(0, 250);
    }
    if (Array.isArray(body.recentTrackIds)) {
        patch.recentTrackIds = body.recentTrackIds.slice(0, 500).map(String);
    }
    if (Array.isArray(body.historyTracks)) {
        patch.historyTracks = body.historyTracks.slice(0, 500);
    }
    if (body.preferences && typeof body.preferences === 'object') {
        patch.preferences = {
            spatialAudio: Boolean(body.preferences.spatialAudio),
            equalizerPreset: String(body.preferences.equalizerPreset || 'Flat').slice(0, 40),
            losslessStreaming: Boolean(body.preferences.losslessStreaming),
            audioQuality: String(body.preferences.audioQuality || 'hifi320').slice(0, 20),
            crossfadeDurationSec: Math.min(12, Math.max(0, Number(body.preferences.crossfadeDurationSec) || 0)),
        };
    }
    if (body.streak && typeof body.streak === 'object') {
        patch.streak = {
            count: Math.max(0, Number(body.streak.count) || 0),
            lastListenDate: String(body.streak.lastListenDate || '').slice(0, 32),
            totalMinutes: Math.max(0, Number(body.streak.totalMinutes) || 0),
        };
    }
    const updated = persistentDb_1.persistentDb.upsertUserData(userId, patch);
    return res.json({ cloudData: updated });
});
/**
 * GET /api/user/export
 * India DPDP Act 2023 & GDPR Right to Data Portability.
 */
exports.userRouter.get('/export', (req, res) => {
    const userId = req.auth.sub;
    const user = persistentDb_1.persistentDb.getUserById(userId);
    const cloudData = persistentDb_1.persistentDb.getUserData(userId);
    const consents = persistentDb_1.persistentDb.getUserConsents(userId);
    return res.json({
        exportedAt: new Date().toISOString(),
        profile: user ? persistentDb_1.persistentDb.sanitizeUser(user) : null,
        cloudData,
        consents,
    });
});
/**
 * DELETE /api/user/account
 * Permanent server-side account, session, and library erasure.
 */
exports.userRouter.delete('/account', (req, res) => {
    const userId = req.auth.sub;
    const deleted = persistentDb_1.persistentDb.deleteUserCompletely(userId);
    return res.json({
        deleted: true,
        existed: deleted,
        message: 'Your Wavelet account, session tokens, playlists, and synced history have been permanently deleted.',
    });
});
