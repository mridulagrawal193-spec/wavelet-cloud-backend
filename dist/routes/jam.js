"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.jamRouter = void 0;
const express_1 = require("express");
const persistentDb_1 = require("../services/persistentDb");
const authMiddleware_1 = require("../middleware/authMiddleware");
exports.jamRouter = (0, express_1.Router)();
exports.jamRouter.use(authMiddleware_1.optionalAuth);
function getActiveRoomsMap() {
    return persistentDb_1.persistentDb.getAllJamRooms();
}
function getClosedRoomsMap() {
    return persistentDb_1.persistentDb.getClosedJamRooms();
}
function getVibeSpeed(vibe) {
    if (vibe === 'slowed')
        return 0.85;
    if (vibe === 'lofi')
        return 0.92;
    if (vibe === 'acoustic')
        return 0.96;
    return 1.0;
}
function getProjectedRoom(room) {
    const now = Date.now();
    const rate = getVibeSpeed(room.vibe);
    const elapsed = room.isPlaying ? Math.max(0, now - room.lastUpdated) * rate : 0;
    return {
        ...room,
        vibe: room.vibe || 'orig',
        positionMs: Math.max(0, Math.round((room.positionMs || 0) + elapsed)),
        serverTime: now,
    };
}
// Auto-cleanup stale rooms (inactive > 2 hours) & closed tombstones (> 10 minutes)
const cleanupInterval = setInterval(() => {
    const now = Date.now();
    const active = getActiveRoomsMap();
    for (const [code, room] of Object.entries(active)) {
        if (now - room.lastUpdated > 2 * 60 * 60 * 1000) {
            persistentDb_1.persistentDb.deleteJamRoom(code);
        }
    }
    const closed = getClosedRoomsMap();
    for (const [code, closedAt] of Object.entries(closed)) {
        if (now - closedAt > 10 * 60 * 1000) {
            persistentDb_1.persistentDb.clearClosedJam(code);
        }
    }
}, 60000);
if (typeof cleanupInterval.unref === 'function') {
    cleanupInterval.unref();
}
/**
 * Create a new persistent Jam room
 */
exports.jamRouter.post('/create', (req, res) => {
    const { hostId, hostName, avatar, track, positionMs, isPlaying, vibe, roomCode: requestedCode } = req.body || {};
    const active = getActiveRoomsMap();
    const resolvedHostId = (req.auth?.sub && !req.auth.sub.startsWith('usr_guest_'))
        ? req.auth.sub
        : (typeof hostId === 'string' && hostId.trim()) || 'host_' + Math.random().toString(36).substring(2, 8);
    let roomCode = requestedCode && String(requestedCode).trim().length >= 4
        ? String(requestedCode).trim().slice(0, 12)
        : Math.floor(100000 + Math.random() * 900000).toString();
    while (!requestedCode && active[roomCode]) {
        roomCode = Math.floor(100000 + Math.random() * 900000).toString();
    }
    persistentDb_1.persistentDb.clearClosedJam(roomCode);
    const now = Date.now();
    const room = {
        roomCode,
        hostId: resolvedHostId,
        hostName: (typeof hostName === 'string' && hostName.trim().slice(0, 48)) || 'Wavelet Host',
        createdAt: now,
        lastUpdated: now,
        seq: 1,
        epoch: 1,
        closed: false,
        participants: [
            {
                id: resolvedHostId,
                name: (typeof hostName === 'string' && hostName.trim().slice(0, 48)) || 'Host',
                avatar: String(avatar || 'host').slice(0, 24),
                isHost: true,
                lastActive: now,
            },
        ],
        currentTrack: track || null,
        positionMs: Math.max(0, Number(positionMs) || 0),
        isPlaying: Boolean(isPlaying),
        vibe: typeof vibe === 'string' && vibe ? vibe.slice(0, 20) : 'orig',
        liveReactions: [],
        sharedQueue: track ? [track] : [],
    };
    persistentDb_1.persistentDb.setJamRoom(roomCode, room);
    res.status(201).json({
        success: true,
        roomCode,
        hostId: resolvedHostId,
        serverTime: now,
        room: getProjectedRoom(room),
    });
});
/**
 * Join an existing Jam room by code
 */
exports.jamRouter.post('/join', (req, res) => {
    const { roomCode, participantId, participantName, avatar } = req.body || {};
    const cleanCode = String(roomCode || '').trim();
    const closed = getClosedRoomsMap();
    if (closed[cleanCode]) {
        return res.status(404).json({
            success: false,
            closed: true,
            error: 'This Jam session has already been closed by the host.',
        });
    }
    const room = getActiveRoomsMap()[cleanCode];
    if (!room || room.closed) {
        return res.status(404).json({
            success: false,
            closed: Boolean(room?.closed),
            error: `Jam room #${cleanCode} not found. Please verify the 6-digit code.`,
        });
    }
    const now = Date.now();
    const pid = (req.auth?.sub && !req.auth.sub.startsWith('usr_guest_') ? req.auth.sub : String(participantId || '').trim()) ||
        'guest_' + Math.random().toString(36).substring(2, 8);
    const existingIdx = room.participants.findIndex((p) => p.id === pid);
    if (existingIdx >= 0) {
        room.participants[existingIdx].lastActive = now;
        room.participants[existingIdx].name = participantName || room.participants[existingIdx].name;
    }
    else {
        room.participants.push({
            id: pid,
            name: (typeof participantName === 'string' && participantName.trim().slice(0, 48)) || `Friend #${room.participants.length + 1}`,
            avatar: String(avatar || 'listener').slice(0, 24),
            isHost: false,
            lastActive: now,
        });
    }
    persistentDb_1.persistentDb.setJamRoom(cleanCode, room);
    res.json({
        success: true,
        serverTime: now,
        room: getProjectedRoom(room),
    });
});
/**
 * Poll room state in real-time
 */
exports.jamRouter.get('/room/:roomCode', (req, res) => {
    const cleanCode = String(req.params.roomCode || '').trim();
    const closed = getClosedRoomsMap();
    if (closed[cleanCode]) {
        return res.status(404).json({
            success: false,
            closed: true,
            error: 'The host has ended this Wavelet Jam session.',
        });
    }
    const room = getActiveRoomsMap()[cleanCode];
    if (!room || room.closed) {
        return res.status(404).json({ success: false, closed: true, error: 'Room expired or not found' });
    }
    const projected = getProjectedRoom(room);
    res.json({
        success: true,
        serverTime: projected.serverTime,
        room: projected,
    });
});
/**
 * Host syncs playback position, current track, or pause/play state (Host-verified).
 */
exports.jamRouter.post('/sync', (req, res) => {
    const { roomCode, hostId, track, positionMs, isPlaying, vibe, reaction, seq, epoch } = req.body || {};
    const cleanCode = String(roomCode || '').trim();
    const room = getActiveRoomsMap()[cleanCode];
    if (!room || room.closed) {
        return res.status(404).json({ success: false, closed: true, error: 'Room not found' });
    }
    const callerId = String(hostId || req.auth?.sub || '').trim();
    const isStateControlAttempt = track !== undefined || positionMs !== undefined || isPlaying !== undefined || vibe !== undefined;
    if (isStateControlAttempt && (!callerId || callerId !== room.hostId)) {
        return res.status(403).json({
            success: false,
            error: 'Only the Jam host can control playback or track selection.',
        });
    }
    const now = Date.now();
    const inEpoch = Number(epoch);
    const inSeq = Number(seq);
    const isStalePacket = Number.isFinite(inEpoch) &&
        Number.isFinite(inSeq) &&
        (inEpoch < room.epoch || (inEpoch === room.epoch && inSeq <= room.seq));
    if (!isStalePacket && isStateControlAttempt && callerId === room.hostId) {
        if (Number.isFinite(inEpoch))
            room.epoch = inEpoch;
        if (Number.isFinite(inSeq))
            room.seq = inSeq;
        room.lastUpdated = now;
        if (track !== undefined) {
            room.currentTrack = track;
        }
        if (positionMs !== undefined) {
            room.positionMs = Math.max(0, Number(positionMs));
        }
        if (isPlaying !== undefined) {
            room.isPlaying = Boolean(isPlaying);
        }
        if (typeof vibe === 'string' && vibe.trim()) {
            room.vibe = vibe.trim().slice(0, 20);
        }
    }
    if (reaction) {
        room.liveReactions.unshift({
            id: 'rx_' + now,
            emoji: String(reaction.emoji || 'fire').slice(0, 24),
            senderName: String(reaction.senderName || 'Listener').slice(0, 32),
            timestamp: now,
        });
        if (room.liveReactions.length > 15) {
            room.liveReactions.pop();
        }
    }
    persistentDb_1.persistentDb.setJamRoom(cleanCode, room);
    const projected = getProjectedRoom(room);
    res.json({ success: true, serverTime: projected.serverTime, room: projected });
});
/**
 * Host closes the Jam room cleanly (Host-verified)
 */
exports.jamRouter.post('/close', (req, res) => {
    const cleanCode = String(req.body?.roomCode || '').trim();
    if (!cleanCode) {
        return res.status(400).json({ success: false, error: 'roomCode is required' });
    }
    const room = getActiveRoomsMap()[cleanCode];
    if (room) {
        const callerId = String(req.body?.hostId || req.auth?.sub || '').trim();
        if (!callerId || callerId !== room.hostId) {
            return res.status(403).json({
                success: false,
                error: 'Only the host who created this Jam room can close it.',
            });
        }
        room.closed = true;
        room.isPlaying = false;
    }
    persistentDb_1.persistentDb.markJamClosed(cleanCode, Date.now());
    res.json({ success: true, closed: true, roomCode: cleanCode });
});
/**
 * Leave Jam room
 */
exports.jamRouter.post('/leave', (req, res) => {
    const cleanCode = String(req.body?.roomCode || '').trim();
    const participantId = String(req.body?.participantId || req.auth?.sub || '').trim();
    const room = getActiveRoomsMap()[cleanCode];
    if (room) {
        room.participants = room.participants.filter((p) => p.id !== participantId);
        if (room.participants.length === 0 || participantId === room.hostId) {
            persistentDb_1.persistentDb.markJamClosed(cleanCode, Date.now());
        }
        else {
            persistentDb_1.persistentDb.setJamRoom(cleanCode, room);
        }
    }
    res.json({ success: true });
});
