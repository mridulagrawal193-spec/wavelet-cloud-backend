"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.streamRouter = void 0;
const express_1 = require("express");
const storageService_1 = require("../services/storageService");
const songDatabase_1 = require("../services/songDatabase");
const analyticsService_1 = require("../services/analyticsService");
const securityService_1 = require("../services/securityService");
const authMiddleware_1 = require("../middleware/authMiddleware");
exports.streamRouter = (0, express_1.Router)();
function enforceStreamSignature(req, res, songId) {
    const token = String(req.query.token || '').trim();
    const requireSigned = process.env.REQUIRE_SIGNED_STREAMS === 'true';
    if (token) {
        const check = (0, securityService_1.verifyStreamToken)(token, songId);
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
exports.streamRouter.get('/sign/:songId', authMiddleware_1.requireAuth, (req, res) => {
    const songId = String(req.params.songId || '').trim();
    if (!songId) {
        return res.status(400).json({ error: 'songId required' });
    }
    const ttlSec = 900;
    const token = (0, securityService_1.signStreamToken)(songId, req.auth.sub, ttlSec);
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
exports.streamRouter.get('/:songId', authMiddleware_1.optionalAuth, async (req, res) => {
    try {
        const { songId } = req.params;
        if (!enforceStreamSignature(req, res, songId))
            return;
        const song = songDatabase_1.songDatabase.getById(songId);
        if (!song) {
            return res.status(404).json({ error: 'Song not found in Wavelet Cloud' });
        }
        const userId = req.auth?.sub || req.headers['x-user-id'] || req.ip || 'anonymous';
        analyticsService_1.analyticsService.recordStreamStart(songId, userId);
        const rangeHeader = req.headers.range;
        const fileKey = song.storageKey || `audio/${songId}.mp3`;
        if (!rangeHeader) {
            const fileData = await storageService_1.storageService.getFileStream(fileKey);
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
        const probe = await storageService_1.storageService.getFileStream(fileKey);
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
        const fileChunk = await storageService_1.storageService.getFileStream(fileKey, { start, end });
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
    }
    catch (err) {
        console.error('Streaming error:', err);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Internal Streaming Engine Error' });
        }
    }
});
exports.streamRouter.get('/hls/:songId/playlist.m3u8', async (req, res) => {
    try {
        const { songId } = req.params;
        if (!enforceStreamSignature(req, res, songId))
            return;
        const playlistKey = `hls/${songId}/playlist.m3u8`;
        const file = await storageService_1.storageService.getFileStream(playlistKey);
        if (!file) {
            return res.status(404).json({ error: 'HLS playlist not found for this track' });
        }
        res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Cache-Control': 'no-cache',
        });
        file.stream.pipe(res);
    }
    catch (err) {
        console.error('HLS Playlist Error:', err);
        res.status(500).json({ error: 'HLS Stream error' });
    }
});
exports.streamRouter.get('/hls/:songId/:segment', async (req, res) => {
    try {
        const { songId, segment } = req.params;
        if (!enforceStreamSignature(req, res, songId))
            return;
        const segmentKey = `hls/${songId}/${segment}`;
        const file = await storageService_1.storageService.getFileStream(segmentKey);
        if (!file) {
            return res.status(404).json({ error: 'HLS Segment chunk not found' });
        }
        res.writeHead(200, {
            'Content-Type': segment.endsWith('.aac') ? 'audio/aac' : 'video/MP2T',
            'Content-Length': file.totalSize,
            'Cache-Control': 'private, max-age=900',
        });
        file.stream.pipe(res);
    }
    catch (err) {
        console.error('HLS Segment Error:', err);
        res.status(500).json({ error: 'HLS Segment error' });
    }
});
