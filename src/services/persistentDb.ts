import fs from 'fs';
import path from 'path';
import { config } from '../config';

export interface StoredUser {
  id: string;
  displayName: string;
  email?: string;
  phoneNumber?: string;
  passwordHash?: string;
  provider: 'guest' | 'email' | 'phone' | 'firebase' | 'google' | 'apple' | 'login' | 'signup';
  isVerified: boolean;
  planTier: 'free' | 'premium' | 'diamond';
  deviceInstallationId?: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface StoredRefreshSession {
  jti: string;
  userId: string;
  deviceId: string;
  expiresAt: number;
  createdAt: number;
  revokedAt?: number;
}

export interface StoredUserCloudData {
  userId: string;
  likedTrackIds: string[];
  likedTracksMeta: any[];
  playlists: any[];
  recentTrackIds: string[];
  historyTracks: any[];
  preferences: {
    spatialAudio?: boolean;
    equalizerPreset?: string;
    losslessStreaming?: boolean;
    audioQuality?: string;
    crossfadeDurationSec?: number;
  };
  streak: {
    count: number;
    lastListenDate: string;
    totalMinutes?: number;
    losslessCredits?: number;
  };
  updatedAt: number;
}

export interface StoredConsentRecord {
  id: string;
  userId: string;
  privacyVersion: string;
  termsVersion: string;
  acceptedAt: number;
  ipHash: string;
}

export interface StoredCreatorTrack {
  id: string;
  creatorUserId: string;
  creatorName: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  audioUrl: string;
  canvasUrl?: string;
  lrcLyrics?: string;
  duration: number;
  category: string;
  licenseType: 'original' | 'label-licensed' | 'creative-commons';
  rightsAttested: boolean;
  status: 'approved' | 'taken_down';
  takedownReason?: string;
  playCount: number;
  createdAt: number;
}

export interface StoredDmcaNotice {
  id: string;
  targetTrackId: string;
  claimantName: string;
  claimantEmail: string;
  reason: string;
  submittedByUserId?: string;
  status: 'actioned';
  createdAt: number;
}

export interface StoredVibeComment {
  id: string;
  trackId: string;
  userId: string;
  authorName: string;
  text: string;
  moodTag: string;
  lyricTimeMs?: number;
  likedByUserIds: string[];
  createdAt: number;
}

export interface StoredEntitlement {
  userId: string;
  planTier: 'free' | 'premium' | 'diamond';
  provider: 'google_play' | 'apple_iap' | 'razorpay' | 'store_launch_pass';
  transactionId: string;
  receiptHash: string;
  expiresAt: number;
  updatedAt: number;
}

interface DbSnapshot {
  users: Record<string, StoredUser>;
  refreshSessions: Record<string, StoredRefreshSession>;
  userData: Record<string, StoredUserCloudData>;
  jamRooms: Record<string, any>;
  closedJamRooms: Record<string, number>;
  consents: Record<string, StoredConsentRecord>;
  creatorTracks: Record<string, StoredCreatorTrack>;
  dmcaNotices: Record<string, StoredDmcaNotice>;
  vibeComments: Record<string, StoredVibeComment[]>;
  entitlements: Record<string, StoredEntitlement>;
}

const EMPTY_SNAPSHOT = (): DbSnapshot => ({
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
  private dbDir: string;
  private dbFile: string;
  private state: DbSnapshot = EMPTY_SNAPSHOT();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(customDir?: string) {
    this.dbDir = customDir || config.dataDir;
    this.dbFile = path.join(this.dbDir, 'wavelet_store.json');
    this.load();
  }

  public rebindDirectory(customDir: string): void {
    this.flushNow();
    this.dbDir = customDir;
    this.dbFile = path.join(this.dbDir, 'wavelet_store.json');
    this.state = EMPTY_SNAPSHOT();
    this.load();
  }

  public load(): void {
    try {
      if (!fs.existsSync(this.dbDir)) {
        fs.mkdirSync(this.dbDir, { recursive: true });
      }
      if (fs.existsSync(this.dbFile)) {
        const raw = fs.readFileSync(this.dbFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DbSnapshot>;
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
    } catch (err) {
      console.error('[PersistentDb] Failed to load state:', err);
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, 300);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  public flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      if (!fs.existsSync(this.dbDir)) {
        fs.mkdirSync(this.dbDir, { recursive: true });
      }
      const dataStr = JSON.stringify(this.state);
      const tmpFile = `${this.dbFile}.tmp.${process.pid}`;
      try {
        fs.writeFileSync(tmpFile, dataStr, 'utf8');
        fs.renameSync(tmpFile, this.dbFile);
      } catch {
        fs.writeFileSync(this.dbFile, dataStr, 'utf8');
      }
    } catch (err) {
      console.error('[PersistentDb] Atomic flush error:', err);
    }
  }

  // --- Users ---
  public sanitizeUser(user: StoredUser): Omit<StoredUser, 'passwordHash'> {
    const { passwordHash: _omitted, ...safe } = user;
    return safe;
  }

  public getUserById(id: string): StoredUser | undefined {
    return this.state.users[id];
  }

  public findUserByEmail(email: string): StoredUser | undefined {
    const norm = (email || '').trim().toLowerCase();
    if (!norm) return undefined;
    return Object.values(this.state.users).find((u) => u.email?.toLowerCase() === norm);
  }

  public findUserByPhone(phone: string): StoredUser | undefined {
    const digits = (phone || '').replace(/\D/g, '').slice(-10);
    if (!digits || digits.length < 8) return undefined;
    return Object.values(this.state.users).find(
      (u) => (u.phoneNumber || '').replace(/\D/g, '').slice(-10) === digits
    );
  }

  public upsertUser(user: StoredUser, immediate: boolean = true): StoredUser {
    this.state.users[user.id] = user;
    if (immediate) this.flushNow();
    else this.scheduleFlush();
    return user;
  }

  // --- Refresh Sessions ---
  public saveRefreshSession(session: StoredRefreshSession): void {
    this.state.refreshSessions[session.jti] = session;
    this.flushNow();
  }

  public getRefreshSession(jti: string): StoredRefreshSession | undefined {
    return this.state.refreshSessions[jti];
  }

  public revokeRefreshSession(jti: string): void {
    const s = this.state.refreshSessions[jti];
    if (s) {
      s.revokedAt = Date.now();
      this.flushNow();
    }
  }

  public revokeAllUserSessions(userId: string): void {
    const now = Date.now();
    for (const s of Object.values(this.state.refreshSessions)) {
      if (s.userId === userId && !s.revokedAt) {
        s.revokedAt = now;
      }
    }
    this.flushNow();
  }

  // --- User Cloud Data (Likes, Playlists, History, Preferences, Streak) ---
  public getUserData(userId: string): StoredUserCloudData {
    return (
      this.state.userData[userId] || {
        userId,
        likedTrackIds: [],
        likedTracksMeta: [],
        playlists: [],
        recentTrackIds: [],
        historyTracks: [],
        preferences: {},
        streak: { count: 0, lastListenDate: '' },
        updatedAt: Date.now(),
      }
    );
  }

  public upsertUserData(userId: string, patch: Partial<StoredUserCloudData>): StoredUserCloudData {
    const existing = this.getUserData(userId);
    const merged: StoredUserCloudData = {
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
  public recordConsent(consent: StoredConsentRecord): void {
    this.state.consents[consent.id] = consent;
    this.flushNow();
  }

  public getUserConsents(userId: string): StoredConsentRecord[] {
    return Object.values(this.state.consents).filter((c) => c.userId === userId);
  }

  // --- Hard Delete Account (GDPR / India DPDP Right to Erasure) ---
  public deleteUserCompletely(userId: string): boolean {
    const existed = Boolean(this.state.users[userId] || this.state.userData[userId]);
    delete this.state.users[userId];
    delete this.state.userData[userId];
    for (const [jti, s] of Object.entries(this.state.refreshSessions)) {
      if (s.userId === userId) delete this.state.refreshSessions[jti];
    }
    for (const [cid, c] of Object.entries(this.state.consents)) {
      if (c.userId === userId) delete this.state.consents[cid];
    }
    delete this.state.entitlements[userId];
    this.flushNow();
    return existed;
  }

  // --- Creator Studio & Copyright Takedowns ---
  public getAllCreatorTracks(): StoredCreatorTrack[] {
    return Object.values(this.state.creatorTracks).sort((a, b) => b.createdAt - a.createdAt);
  }

  public getCreatorTrack(trackId: string): StoredCreatorTrack | undefined {
    return this.state.creatorTracks[trackId];
  }

  public upsertCreatorTrack(track: StoredCreatorTrack): StoredCreatorTrack {
    this.state.creatorTracks[track.id] = track;
    this.flushNow();
    return track;
  }

  public recordDmcaNotice(notice: StoredDmcaNotice): StoredDmcaNotice {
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
  public getTrackComments(trackId: string): StoredVibeComment[] {
    return this.state.vibeComments[trackId] || [];
  }

  public addTrackComment(comment: StoredVibeComment): StoredVibeComment {
    const existing = this.state.vibeComments[comment.trackId] || [];
    this.state.vibeComments[comment.trackId] = [comment, ...existing].slice(0, 150);
    this.flushNow();
    return comment;
  }

  public toggleCommentLike(trackId: string, commentId: string, userId: string): StoredVibeComment | null {
    const list = this.state.vibeComments[trackId];
    if (!list) return null;
    const item = list.find((c) => c.id === commentId);
    if (!item) return null;
    const idx = item.likedByUserIds.indexOf(userId);
    if (idx >= 0) {
      item.likedByUserIds.splice(idx, 1);
    } else {
      item.likedByUserIds.push(userId);
    }
    this.flushNow();
    return item;
  }

  // --- Subscriptions / Billing Entitlements ---
  public getEntitlement(userId: string): StoredEntitlement | undefined {
    return this.state.entitlements[userId];
  }

  public upsertEntitlement(ent: StoredEntitlement): StoredEntitlement {
    this.state.entitlements[ent.userId] = ent;
    const u = this.state.users[ent.userId];
    if (u) {
      u.planTier = ent.planTier;
    }
    this.flushNow();
    return ent;
  }

  public hasUsedReceiptHash(receiptHash: string, ownerUserId: string): boolean {
    return Object.values(this.state.entitlements).some(
      (e) => e.receiptHash === receiptHash && e.userId !== ownerUserId
    );
  }

  // --- Persistent Jam Rooms ---
  public getAllJamRooms(): Record<string, any> {
    return this.state.jamRooms;
  }

  public setJamRoom(code: string, room: any): void {
    this.state.jamRooms[code] = room;
    this.flushNow();
  }

  public deleteJamRoom(code: string): void {
    delete this.state.jamRooms[code];
    this.flushNow();
  }

  public getClosedJamRooms(): Record<string, number> {
    return this.state.closedJamRooms;
  }

  public markJamClosed(code: string, closedAt: number): void {
    this.state.closedJamRooms[code] = closedAt;
    delete this.state.jamRooms[code];
    this.flushNow();
  }

  public clearClosedJam(code: string): void {
    delete this.state.closedJamRooms[code];
  }
}

export const persistentDb = new PersistentDb();
