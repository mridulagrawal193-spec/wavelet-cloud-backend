import { Router, Request, Response } from 'express';
import { storageService } from '../services/storageService';
import { songDatabase } from '../services/songDatabase';
import { analyticsService } from '../services/analyticsService';
import { signStreamToken, verifyStreamToken } from '../services/securityService';
import { requireAuth, optionalAuth, AuthenticatedRequest } from '../middleware/authMiddleware';

export const streamRouter = Router();

function enforceStreamSignature(req: Request, res: Response, songId: string): boolean {
  const token = String(req.query.token || '').trim();
  const requireSigned = process.env.REQUIRE_SIGNED_STREAMS === 'true';

  if (token) {
    const check = verifyStreamToken(token, songId);
    if (!check.valid) {
      res.status(403).json({ error: 'Stream URL token expired or tampered' });
      return false;
    }
    return true;
  }

  if (requireSigned) {
    res.status(403).json({ error: 'Signed expiring stream token required' });
    return false;
  }
  return true;
}

/**
 * GET /api/stream/sign/:songId
 * Issues HMAC-SHA256 expiring stream URL token (15 minutes TTL) bound to user session.
 */
streamRouter.get('/sign/:songId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const songId = String(req.params.songId || '').trim();
  if (!songId) {
    return res.status(400).json({ error: 'songId required' });
  }
  const ttlSec = 900;
  const token = signStreamToken(songId, req.auth!.sub, ttlSec);
  return res.json({
    songId,
    token,
    expiresInSec: ttlSec,
    signedStreamPath: `/api/stream/${encodeURIComponent(songId)}?token=${encodeURIComponent(token)}`,
    signedHlsPath: `/api/stream/hls/${encodeURIComponent(songId)}/playlist.m3u8?token=${encodeURIComponent(token)}`,
  });
});

/**
 * High-Performance Byte-Range Audio Streaming Endpoint (HTTP 206 Partial Content)
 */
streamRouter.get('/:songId', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { songId } = req.params;
    if (!enforceStreamSignature(req, res, songId)) return;

    const song = songDatabase.getById(songId);
    if (!song) {
      return res.status(404).json({ error: 'Song not found in Wavelet Cloud' });
    }

    const userId = req.auth?.sub || (req.headers['x-user-id'] as string) || req.ip || 'anonymous';
    analyticsService.recordStreamStart(songId, userId);

    const rangeHeader = req.headers.range;
    const fileKey = song.storageKey || `audio/${songId}.mp3`;

    if (!rangeHeader) {
      const fileData = await storageService.getFileStream(fileKey);
      if (!fileData) {
        return res.status(404).json({ error: 'Audio file asset not found on storage backend' });
      }

      res.writeHead(200, {
        'Content-Type': fileData.contentType,
        'Content-Length': fileData.totalSize,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=900',
      });
      return fileData.stream.pipe(res);
    }

    const probe = await storageService.getFileStream(fileKey);
    if (!probe) {
      return res.status(404).json({ error: 'Audio asset not found' });
    }

    const totalSize = probe.totalSize;
    const parts = rangeHeader.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const defaultChunk = 1024 * 1024;
    const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + defaultChunk - 1, totalSize - 1);

    if (start >= totalSize || end >= totalSize) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).json({ error: 'Requested range not satisfiable' });
    }

    const fileChunk = await storageService.getFileStream(fileKey, { start, end });
    if (!fileChunk) {
      return res.status(500).json({ error: 'Failed to read audio chunk' });
    }

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': fileChunk.contentLength,
      'Content-Type': fileChunk.contentType,
      'Cache-Control': 'private, max-age=900',
    });

    fileChunk.stream.pipe(res);
  } catch (err) {
    console.error('Streaming error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal Streaming Engine Error' });
    }
  }
});

streamRouter.get('/hls/:songId/playlist.m3u8', async (req: Request, res: Response) => {
  try {
    const { songId } = req.params;
    if (!enforceStreamSignature(req, res, songId)) return;

    const playlistKey = `hls/${songId}/playlist.m3u8`;
    const file = await storageService.getFileStream(playlistKey);
    if (!file) {
      return res.status(404).json({ error: 'HLS playlist not found for this track' });
    }

    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-cache',
    });
    file.stream.pipe(res);
  } catch (err) {
    console.error('HLS Playlist Error:', err);
    res.status(500).json({ error: 'HLS Stream error' });
  }
});

streamRouter.get('/hls/:songId/:segment', async (req: Request, res: Response) => {
  try {
    const { songId, segment } = req.params;
    if (!enforceStreamSignature(req, res, songId)) return;

    const segmentKey = `hls/${songId}/${segment}`;
    const file = await storageService.getFileStream(segmentKey);
    if (!file) {
      return res.status(404).json({ error: 'HLS Segment chunk not found' });
    }

    res.writeHead(200, {
      'Content-Type': segment.endsWith('.aac') ? 'audio/aac' : 'video/MP2T',
      'Content-Length': file.totalSize,
      'Cache-Control': 'private, max-age=900',
    });
    file.stream.pipe(res);
  } catch (err) {
    console.error('HLS Segment Error:', err);
    res.status(500).json({ error: 'HLS Segment error' });
  }
});
