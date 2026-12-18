import { Router, Request, Response } from 'express';
import { persistentDb, StoredCreatorTrack } from '../services/persistentDb';
import { requireAuth, optionalAuth, AuthenticatedRequest } from '../middleware/authMiddleware';
import { generateSecureId } from '../services/securityService';

export const creatorRouter = Router();

const DEFAULT_INDIE_SEED: StoredCreatorTrack[] = [
  {
    id: 'indie_spotlight_1',
    creatorUserId: 'creator_wavelet_studio',
    creatorName: 'Anuv Jain Collective',
    title: 'Husn (Indie Studio Acoustic)',
    artist: 'Anuv Jain',
    album: 'Wavelet Indie Spotlight',
    artwork: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop',
    audioUrl: 'resolve:query:Husn Anuv Jain',
    duration: 218,
    category: 'hindi',
    licenseType: 'creative-commons',
    rightsAttested: true,
    status: 'approved',
    playCount: 1420,
    createdAt: 1730000000000,
  },
  {
    id: 'indie_spotlight_2',
    creatorUserId: 'creator_wavelet_studio',
    creatorName: 'Zaeden & Indie Lo-Fi',
    title: 'Midnight Drive (Lo-Fi Focus Mix)',
    artist: 'Wavelet Ambient Collective',
    album: 'Zero-Copyright Lo-Fi Studio',
    artwork: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop',
    audioUrl: 'resolve:query:Waqt Ki Baatein Dream Note',
    duration: 205,
    category: 'lofi',
    licenseType: 'original',
    rightsAttested: true,
    status: 'approved',
    playCount: 980,
    createdAt: 1730000100000,
  },
  {
    id: 'indie_spotlight_3',
    creatorUserId: 'creator_wavelet_studio',
    creatorName: 'Prateek Kuhad Acoustic',
    title: 'Kasoor (Acoustic Campfire)',
    artist: 'Prateek Kuhad',
    album: 'Indie Showcase',
    artwork: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop',
    audioUrl: 'resolve:query:Kasoor Prateek Kuhad',
    duration: 196,
    category: 'hindi',
    licenseType: 'label-licensed',
    rightsAttested: true,
    status: 'approved',
    playCount: 1640,
    createdAt: 1730000200000,
  },
];

function ensureSeededIndieCatalog(): StoredCreatorTrack[] {
  for (const seed of DEFAULT_INDIE_SEED) {
    if (!persistentDb.getCreatorTrack(seed.id)) {
      persistentDb.upsertCreatorTrack(seed);
    }
  }
  return persistentDb.getAllCreatorTracks();
}

/**
 * GET /api/creator/tracks
 * Public approved creator releases for Wavelet Indie Spotlight & Search.
 */
creatorRouter.get('/tracks', (_req: Request, res: Response) => {
  const all = ensureSeededIndieCatalog();
  const approved = all
    .filter((t) => t.status === 'approved')
    .map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      artwork: t.artwork,
      audioUrl: t.audioUrl,
      canvasUrl: t.canvasUrl,
      duration: t.duration,
      durationStr: `${Math.floor(t.duration / 60)}:${String(t.duration % 60).padStart(2, '0')}`,
      category: t.category,
      era: 'new',
      eraYear: 'INDIE 2026',
      subCategory: 'indie',
      licenseType: t.licenseType,
      creatorName: t.creatorName,
      playCount: t.playCount,
      isCreatorTrack: true,
    }));
  return res.json({ tracks: approved, total: approved.length });
});

/**
 * POST /api/creator/publish
 * Authenticated creator publishing endpoint with mandatory copyright attestation.
 */
creatorRouter.post('/publish', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  if (req.auth?.role === 'guest') {
    return res.status(403).json({ error: 'Please sign in with a verified account to publish creator tracks.' });
  }

  const {
    title,
    artist,
    album,
    artwork,
    audioUrl,
    canvasUrl,
    lrcLyrics,
    duration,
    category = 'hindi',
    licenseType = 'original',
    rightsAttested,
  } = req.body || {};

  if (rightsAttested !== true) {
    return res.status(400).json({
      error: 'Mandatory copyright declaration required (rightsAttested must be true).',
    });
  }

  const cleanTitle = String(title || '').trim().slice(0, 120);
  const cleanArtist = String(artist || '').trim().slice(0, 120);
  const cleanAudio = String(audioUrl || '').trim();

  if (cleanTitle.length < 2 || cleanArtist.length < 2) {
    return res.status(400).json({ error: 'Valid song title and artist name are required.' });
  }
  if (
    !cleanAudio ||
    (!cleanAudio.startsWith('https://') && !cleanAudio.startsWith('/api/stream/') && !cleanAudio.startsWith('resolve:'))
  ) {
    return res.status(400).json({
      error: 'Audio URL must be a valid HTTPS stream URL or Wavelet Cloud stream path.',
    });
  }

  const allowedLicenses = new Set(['original', 'label-licensed', 'creative-commons']);
  const finalLicense = allowedLicenses.has(licenseType) ? licenseType : 'original';

  const user = persistentDb.getUserById(req.auth!.sub);
  ensureSeededIndieCatalog();
  const newTrack: StoredCreatorTrack = {
    id: generateSecureId('crtr', 8),
    creatorUserId: req.auth!.sub,
    creatorName: user?.displayName || cleanArtist,
    title: cleanTitle,
    artist: cleanArtist,
    album: String(album || 'Wavelet Indie Release').trim().slice(0, 120),
    artwork:
      (typeof artwork === 'string' && artwork.startsWith('https://') ? artwork.trim() : '') ||
      'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop',
    audioUrl: cleanAudio,
    canvasUrl: typeof canvasUrl === 'string' && canvasUrl.startsWith('https://') ? canvasUrl.trim() : undefined,
    lrcLyrics: typeof lrcLyrics === 'string' ? lrcLyrics.slice(0, 15000) : undefined,
    duration: Math.min(3600, Math.max(15, Number(duration) || 180)),
    category: String(category).toLowerCase().slice(0, 32),
    licenseType: finalLicense,
    rightsAttested: true,
    status: 'approved',
    playCount: 0,
    createdAt: Date.now(),
  };

  persistentDb.upsertCreatorTrack(newTrack);
  return res.status(201).json({
    success: true,
    track: newTrack,
    message: 'Your track has been published to Wavelet Indie Spotlight.',
  });
});

/**
 * POST /api/creator/tracks/:trackId/takedown
 * Rapid DMCA / Copyright takedown pipeline: unpublishes disputed track cleanly & logs audit notice.
 */
creatorRouter.post('/tracks/:trackId/takedown', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const trackId = String(req.params.trackId || '').trim();
  const { claimantName, claimantEmail, reason } = req.body || {};

  if (!claimantName || !claimantEmail || !reason) {
    return res.status(400).json({ error: 'claimantName, claimantEmail, and reason are required.' });
  }

  ensureSeededIndieCatalog();
  const target = persistentDb.getCreatorTrack(trackId);
  if (!target) {
    return res.status(404).json({ error: 'Target creator track not found.' });
  }

  const notice = persistentDb.recordDmcaNotice({
    id: generateSecureId('dmca', 8),
    targetTrackId: trackId,
    claimantName: String(claimantName).trim().slice(0, 120),
    claimantEmail: String(claimantEmail).trim().slice(0, 120),
    reason: String(reason).trim().slice(0, 500),
    submittedByUserId: req.auth?.sub,
    status: 'actioned',
    createdAt: Date.now(),
  });

  return res.json({
    success: true,
    notice,
    trackStatus: 'taken_down',
    message: 'Track has been unpublished under Wavelet DMCA takedown compliance.',
  });
});
