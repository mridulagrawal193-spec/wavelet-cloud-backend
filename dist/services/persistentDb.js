"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.persistentDb = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const config_1 = require("../config");
const EMPTY_SNAPSHOT = () => ({
    users: {},
    refreshSessions: {},
    userData: {},
    jamRooms: {},
    closedJamRooms: {},
    consents: {},
    creatorTracks: {},
    dmcaNotices: {},
    vibeComments: {},
    entitlements: {},
});
class PersistentDb {
    dbDir;
    dbFile;
    state = EMPTY_SNAPSHOT();
    flushTimer = null;
    constructor(customDir) {
        this.dbDir = customDir || config_1.config.dataDir;
        this.dbFile = path_1.default.join(this.dbDir, 'wavelet_store.json');
        this.load();
    }
    rebindDirectory(customDir) {
        this.flushNow();
        this.dbDir = customDir;
        this.dbFile = path_1.default.join(this.dbDir, 'wavelet_store.json');
        this.state = EMPTY_SNAPSHOT();
        this.load();
    }
    load() {
        try {
            if (!fs_1.default.existsSync(this.dbDir)) {
                fs_1.default.mkdirSync(this.dbDir, { recursive: true });
            }
            if (fs_1.default.existsSync(this.dbFile)) {
                const raw = fs_1.default.readFileSync(this.dbFile, 'utf8');
                const parsed = JSON.parse(raw);
                this.state = {
                    users: parsed.users || {},
                    refreshSessions: parsed.refreshSessions || {},
                    userData: parsed.userData || {},
                    jamRooms: parsed.jamRooms || {},
                    closedJamRooms: parsed.closedJamRooms || {},
                    consents: parsed.consents || {},
                    creatorTracks: parsed.creatorTracks || {},
                    dmcaNotices: parsed.dmcaNotices || {},
                    vibeComments: parsed.vibeComments || {},
                    entitlements: parsed.entitlements || {},
                };
            }
        }
        catch (err) {
            console.error('[PersistentDb] Failed to load state:', err);
        }
    }
    scheduleFlush() {
        if (this.flushTimer)
            return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flushNow();
        }, 300);
        if (typeof this.flushTimer.unref === 'function') {
            this.flushTimer.unref();
        }
    }
    flushNow() {
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        try {
            if (!fs_1.default.existsSync(this.dbDir)) {
                fs_1.default.mkdirSync(this.dbDir, { recursive: true });
            }
            const dataStr = JSON.stringify(this.state);
            const tmpFile = `${this.dbFile}.tmp.${process.pid}`;
            try {
                fs_1.default.writeFileSync(tmpFile, dataStr, 'utf8');
                fs_1.default.renameSync(tmpFile, this.dbFile);
            }
            catch {
                fs_1.default.writeFileSync(this.dbFile, dataStr, 'utf8');
            }
        }
        catch (err) {
            console.error('[PersistentDb] Atomic flush error:', err);
        }
    }
    // --- Users ---
    sanitizeUser(user) {
        const { passwordHash: _omitted, ...safe } = user;
        return safe;
    }
    getUserById(id) {
        return this.state.users[id];
    }
    findUserByEmail(email) {
        const norm = (email || '').trim().toLowerCase();
        if (!norm)
            return undefined;
        return Object.values(this.state.users).find((u) => u.email?.toLowerCase() === norm);
    }
    findUserByPhone(phone) {
        const digits = (phone || '').replace(/\D/g, '').slice(-10);
        if (!digits || digits.length < 8)
            return undefined;
        return Object.values(this.state.users).find((u) => (u.phoneNumber || '').replace(/\D/g, '').slice(-10) === digits);
    }
    upsertUser(user, immediate = true) {
        this.state.users[user.id] = user;
        if (immediate)
            this.flushNow();
        else
            this.scheduleFlush();
        return user;
    }
    // --- Refresh Sessions ---
    saveRefreshSession(session) {
        this.state.refreshSessions[session.jti] = session;
        this.flushNow();
    }
    getRefreshSession(jti) {
        return this.state.refreshSessions[jti];
    }
    revokeRefreshSession(jti) {
        const s = this.state.refreshSessions[jti];
        if (s) {
            s.revokedAt = Date.now();
            this.flushNow();
        }
    }
    revokeAllUserSessions(userId) {
        const now = Date.now();
        for (const s of Object.values(this.state.refreshSessions)) {
            if (s.userId === userId && !s.revokedAt) {
                s.revokedAt = now;
            }
        }
        this.flushNow();
    }
    // --- User Cloud Data (Likes, Playlists, History, Preferences, Streak) ---
    getUserData(userId) {
        return (this.state.userData[userId] || {
            userId,
            likedTrackIds: [],
            likedTracksMeta: [],
            playlists: [],
            recentTrackIds: [],
            historyTracks: [],
            preferences: {},
            streak: { count: 0, lastListenDate: '' },
            updatedAt: Date.now(),
        });
    }
    upsertUserData(userId, patch) {
        const existing = this.getUserData(userId);
        const merged = {
            ...existing,
            ...patch,
            userId,
            preferences: {
                ...existing.preferences,
                ...(patch.preferences || {}),
            },
            streak: {
                ...existing.streak,
                ...(patch.streak || {}),
            },
            updatedAt: Date.now(),
        };
        this.state.userData[userId] = merged;
        this.flushNow();
        return merged;
    }
    // --- Privacy Consents (DPDP Act 2023) ---
    recordConsent(consent) {
        this.state.consents[consent.id] = consent;
        this.flushNow();
    }
    getUserConsents(userId) {
        return Object.values(this.state.consents).filter((c) => c.userId === userId);
    }
    // --- Hard Delete Account (GDPR / India DPDP Right to Erasure) ---
    deleteUserCompletely(userId) {
        const existed = Boolean(this.state.users[userId] || this.state.userData[userId]);
        delete this.state.users[userId];
        delete this.state.userData[userId];
        for (const [jti, s] of Object.entries(this.state.refreshSessions)) {
            if (s.userId === userId)
                delete this.state.refreshSessions[jti];
        }
        for (const [cid, c] of Object.entries(this.state.consents)) {
            if (c.userId === userId)
                delete this.state.consents[cid];
        }
        delete this.state.entitlements[userId];
        this.flushNow();
        return existed;
    }
    // --- Creator Studio & Copyright Takedowns ---
    getAllCreatorTracks() {
        return Object.values(this.state.creatorTracks).sort((a, b) => b.createdAt - a.createdAt);
    }
    getCreatorTrack(trackId) {
        return this.state.creatorTracks[trackId];
    }
    upsertCreatorTrack(track) {
        this.state.creatorTracks[track.id] = track;
        this.flushNow();
        return track;
    }
    recordDmcaNotice(notice) {
        this.state.dmcaNotices[notice.id] = notice;
        const tr = this.state.creatorTracks[notice.targetTrackId];
        if (tr) {
            tr.status = 'taken_down';
            tr.takedownReason = notice.reason;
        }
        this.flushNow();
        return notice;
    }
    // --- Vibe Wall Comments ---
    getTrackComments(trackId) {
        return this.state.vibeComments[trackId] || [];
    }
    addTrackComment(comment) {
        const existing = this.state.vibeComments[comment.trackId] || [];
        this.state.vibeComments[comment.trackId] = [comment, ...existing].slice(0, 150);
        this.flushNow();
        return comment;
    }
    toggleCommentLike(trackId, commentId, userId) {
        const list = this.state.vibeComments[trackId];
        if (!list)
            return null;
        const item = list.find((c) => c.id === commentId);
        if (!item)
            return null;
        const idx = item.likedByUserIds.indexOf(userId);
        if (idx >= 0) {
            item.likedByUserIds.splice(idx, 1);
        }
        else {
            item.likedByUserIds.push(userId);
        }
        this.flushNow();
        return item;
    }
    // --- Subscriptions / Billing Entitlements ---
    getEntitlement(userId) {
        return this.state.entitlements[userId];
    }
    upsertEntitlement(ent) {
        this.state.entitlements[ent.userId] = ent;
        const u = this.state.users[ent.userId];
        if (u) {
            u.planTier = ent.planTier;
        }
        this.flushNow();
        return ent;
    }
    hasUsedReceiptHash(receiptHash, ownerUserId) {
        return Object.values(this.state.entitlements).some((e) => e.receiptHash === receiptHash && e.userId !== ownerUserId);
    }
    // --- Persistent Jam Rooms ---
    getAllJamRooms() {
        return this.state.jamRooms;
    }
    setJamRoom(code, room) {
        this.state.jamRooms[code] = room;
        this.flushNow();
    }
    deleteJamRoom(code) {
        delete this.state.jamRooms[code];
        this.flushNow();
    }
    getClosedJamRooms() {
        return this.state.closedJamRooms;
    }
    markJamClosed(code, closedAt) {
        this.state.closedJamRooms[code] = closedAt;
        delete this.state.jamRooms[code];
        this.flushNow();
    }
    clearClosedJam(code) {
        delete this.state.closedJamRooms[code];
    }
}
exports.persistentDb = new PersistentDb();
