"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lyricsRouter = void 0;
const express_1 = require("express");
const config_1 = require("../config");
exports.lyricsRouter = (0, express_1.Router)();
// In-memory lyrics fast cache
const lyricsCache = new Map();
/**
 * Multi-Source Synchronized Lyrics Endpoint
 * Queries local cloud cache -> LRCLIB -> LyricFind fallback
 */
exports.lyricsRouter.get('/', async (req, res) => {
    const { track_name, artist_name, duration } = req.query;
    if (!track_name) {
        return res.status(400).json({ error: 'track_name query parameter is required' });
    }
    const cacheKey = `${String(track_name).toLowerCase().trim()}_${String(artist_name || '').toLowerCase().trim()}`;
    if (lyricsCache.has(cacheKey)) {
        return res.json(lyricsCache.get(cacheKey));
    }
    const cleanTitle = String(track_name)
        .replace(/\s*\(From\s+["'][^"']+["']\)/gi, '')
        .replace(/\s*\[.*?\]/g, '')
        .trim();
    const primaryArtist = String(artist_name || '').split(/[,&/]|feat\.|ft\./i)[0].trim();
    try {
        // 1. Check LRCLIB direct
        const queryParams = new URLSearchParams({
            track_name: cleanTitle,
            artist_name: primaryArtist,
        });
        if (duration) {
            queryParams.set('duration', String(Math.round(Number(duration))));
        }
        const resp = await fetch(`${config_1.config.lyrics.lrclibApiUrl}/get?${queryParams.toString()}`);
        if (resp.ok) {
            const data = await resp.json();
            if (data?.syncedLyrics || data?.plainLyrics) {
                const result = {
                    source: 'LRCLIB',
                    syncedLyrics: data.syncedLyrics || null,
                    plainLyrics: data.plainLyrics || null,
                    duration: data.duration,
                };
                lyricsCache.set(cacheKey, result);
                return res.json(result);
            }
        }
        // 2. LRCLIB search fallback
        const searchResp = await fetch(`${config_1.config.lyrics.lrclibApiUrl}/search?q=${encodeURIComponent(`${cleanTitle} ${primaryArtist}`.trim())}`);
        if (searchResp.ok) {
            const hits = await searchResp.json();
            if (Array.isArray(hits) && hits.length > 0) {
                const nt = cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
                const match = hits.find((r) => (r.trackName || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(nt) && r.syncedLyrics) ||
                    hits.find((r) => (r.trackName || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(nt) && r.plainLyrics);
                if (match) {
                    const result = {
                        source: 'LRCLIB-Search',
                        syncedLyrics: match.syncedLyrics || null,
                        plainLyrics: match.plainLyrics || null,
                        duration: match.duration,
                    };
                    lyricsCache.set(cacheKey, result);
                    return res.json(result);
                }
            }
        }
    }
    catch (e) {
        console.warn('LRCLIB upstream error:', e);
    }
    return res.status(404).json({
        source: 'none',
        syncedLyrics: null,
        plainLyrics: null,
        message: 'Lyrics not available yet for this track',
    });
});
