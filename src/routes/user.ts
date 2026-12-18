import { Router, Response } from 'express';
import { requireAuth, AuthenticatedRequest } from '../middleware/authMiddleware';
import { persistentDb } from '../services/persistentDb';

export const userRouter = Router();

// All user routes require a valid JWT Bearer access token
userRouter.use(requireAuth);

/**
 * GET /api/user/me
 */
userRouter.get('/me', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const user = persistentDb.getUserById(userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  return res.json({
    user: persistentDb.sanitizeUser(user),
    consents: persistentDb.getUserConsents(userId),
  });
});

/**
 * GET /api/user/sync
 * Pulls user's persisted playlists, liked tracks, history, and audio preferences.
 */
userRouter.get('/sync', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const data = persistentDb.getUserData(userId);
  return res.json({ cloudData: data });
});

/**
 * PUT /api/user/sync
 * Syncs client delta mutations to persistent backend store safely.
 * Note: Client cannot escalate planTier or modify another user's partition.
 */
userRouter.put('/sync', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const body = req.body || {};
  const patch: any = {};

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

  const updated = persistentDb.upsertUserData(userId, patch);
  return res.json({ cloudData: updated });
});

/**
 * GET /api/user/export
 * India DPDP Act 2023 & GDPR Right to Data Portability.
 */
userRouter.get('/export', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const user = persistentDb.getUserById(userId);
  const cloudData = persistentDb.getUserData(userId);
  const consents = persistentDb.getUserConsents(userId);

  return res.json({
    exportedAt: new Date().toISOString(),
    profile: user ? persistentDb.sanitizeUser(user) : null,
    cloudData,
    consents,
  });
});

/**
 * DELETE /api/user/account
 * Permanent server-side account, session, and library erasure.
 */
userRouter.delete('/account', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const deleted = persistentDb.deleteUserCompletely(userId);
  return res.json({
    deleted: true,
    existed: deleted,
    message: 'Your Wavelet account, session tokens, playlists, and synced history have been permanently deleted.',
  });
});
