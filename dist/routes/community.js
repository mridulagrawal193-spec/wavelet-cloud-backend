"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.communityRouter = void 0;
const express_1 = require("express");
const persistentDb_1 = require("../services/persistentDb");
const authMiddleware_1 = require("../middleware/authMiddleware");
const securityService_1 = require("../services/securityService");
exports.communityRouter = (0, express_1.Router)();
function formatComment(c, viewerId) {
    return {
        id: c.id,
        trackId: c.trackId,
        userId: c.userId,
        authorName: c.authorName,
        text: c.text,
        moodTag: c.moodTag,
        lyricTimeMs: c.lyricTimeMs,
        likesCount: c.likedByUserIds.length,
        viewerLiked: Boolean(viewerId && c.likedByUserIds.includes(viewerId)),
        createdAt: c.createdAt,
    };
}
/**
 * GET /api/community/comments/:trackId
 * Fetch Vibe Wall lyric memories & stories for any track.
 */
exports.communityRouter.get('/comments/:trackId', authMiddleware_1.optionalAuth, (req, res) => {
    const trackId = String(req.params.trackId || '').trim();
    const list = persistentDb_1.persistentDb.getTrackComments(trackId);
    return res.json({
        trackId,
        comments: list.map((c) => formatComment(c, req.auth?.sub)),
    });
});
/**
 * POST /api/community/comments/:trackId
 * Post a sanitized lyric memory / Vibe Wall note (requires verified/signed session).
 */
exports.communityRouter.post('/comments/:trackId', authMiddleware_1.requireAuth, (req, res) => {
    const trackId = String(req.params.trackId || '').trim();
    const { text, moodTag = 'Vibe', lyricTimeMs } = req.body || {};
    const sanitized = String(text || '')
        .replace(/[<>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 280);
    if (sanitized.length < 2) {
        return res.status(400).json({ error: 'Comment must be at least 2 characters.' });
    }
    const user = persistentDb_1.persistentDb.getUserById(req.auth.sub);
    const newComment = {
        id: (0, securityService_1.generateSecureId)('vbc', 8),
        trackId,
        userId: req.auth.sub,
        authorName: user?.displayName || 'Wavelet Listener',
        text: sanitized,
        moodTag: String(moodTag || 'Vibe').replace(/[<>]/g, '').slice(0, 28),
        lyricTimeMs: typeof lyricTimeMs === 'number' && Number.isFinite(lyricTimeMs) && lyricTimeMs >= 0 && lyricTimeMs <= 3600000
            ? Math.round(lyricTimeMs)
            : undefined,
        likedByUserIds: [],
        createdAt: Date.now(),
    };
    persistentDb_1.persistentDb.addTrackComment(newComment);
    return res.status(201).json({
        success: true,
        comment: formatComment(newComment, req.auth.sub),
    });
});
/**
 * POST /api/community/comments/:trackId/:commentId/like
 */
exports.communityRouter.post('/comments/:trackId/:commentId/like', authMiddleware_1.requireAuth, (req, res) => {
    const trackId = String(req.params.trackId || '').trim();
    const commentId = String(req.params.commentId || '').trim();
    const updated = persistentDb_1.persistentDb.toggleCommentLike(trackId, commentId, req.auth.sub);
    if (!updated) {
        return res.status(404).json({ error: 'Comment not found.' });
    }
    return res.json({
        success: true,
        comment: formatComment(updated, req.auth.sub),
    });
});
/**
 * GET /api/community/streak
 */
exports.communityRouter.get('/streak', authMiddleware_1.requireAuth, (req, res) => {
    const data = persistentDb_1.persistentDb.getUserData(req.auth.sub);
    return res.json({
        streak: {
            count: data.streak?.count || 0,
            lastListenDate: data.streak?.lastListenDate || '',
            totalMinutes: data.streak?.totalMinutes || 0,
            losslessCredits: data.streak?.losslessCredits || 0,
        },
    });
});
/**
 * POST /api/community/streak/ping
 * Updates consecutive daily listening streak + awards Lossless Studio credits cleanly.
 */
exports.communityRouter.post('/streak/ping', authMiddleware_1.requireAuth, (req, res) => {
    const userId = req.auth.sub;
    const deltaMin = Math.min(30, Math.max(1, Number(req.body?.minutesDelta) || 1));
    const todayStr = String(req.body?.localDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const existing = persistentDb_1.persistentDb.getUserData(userId);
    const prevStreak = existing.streak || { count: 0, lastListenDate: '', totalMinutes: 0, losslessCredits: 0 };
    let nextCount = prevStreak.count || 0;
    let nextCredits = prevStreak.losslessCredits || 0;
    if (!prevStreak.lastListenDate) {
        nextCount = 1;
        nextCredits += 2;
    }
    else if (prevStreak.lastListenDate !== todayStr) {
        const prevDate = new Date(`${prevStreak.lastListenDate}T00:00:00Z`).getTime();
        const curDate = new Date(`${todayStr}T00:00:00Z`).getTime();
        const diffDays = Math.round((curDate - prevDate) / (24 * 60 * 60 * 1000));
        if (diffDays === 1) {
            nextCount += 1;
            nextCredits += nextCount % 7 === 0 ? 5 : 1;
        }
        else if (diffDays > 1 || Number.isNaN(diffDays)) {
            nextCount = 1;
            nextCredits += 1;
        }
    }
    const updated = persistentDb_1.persistentDb.upsertUserData(userId, {
        streak: {
            count: nextCount,
            lastListenDate: todayStr,
            totalMinutes: (prevStreak.totalMinutes || 0) + deltaMin,
            losslessCredits: nextCredits,
        },
    });
    return res.json({
        success: true,
        streak: updated.streak,
    });
});
