-- Production PostgreSQL / Supabase Migration Schema for Wavelet Music (Phase 1+)
-- Run this SQL in Supabase SQL Editor or Render Managed Postgres when scaling past 50k+ MAU.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone_number TEXT UNIQUE,
  password_hash TEXT,
  provider TEXT NOT NULL DEFAULT 'email',
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  plan_tier TEXT NOT NULL DEFAULT 'free',
  device_installation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_sessions (
  jti TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_cloud_state (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  liked_track_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  liked_tracks_meta JSONB NOT NULL DEFAULT '[]'::jsonb,
  playlists JSONB NOT NULL DEFAULT '[]'::jsonb,
  recent_track_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  history_tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  streak JSONB NOT NULL DEFAULT '{"count":0,"lastListenDate":""}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS privacy_consents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  privacy_version TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS jam_rooms (
  room_code TEXT PRIMARY KEY,
  host_id TEXT NOT NULL,
  host_name TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 1,
  epoch INTEGER NOT NULL DEFAULT 1,
  is_playing BOOLEAN NOT NULL DEFAULT FALSE,
  position_ms BIGINT NOT NULL DEFAULT 0,
  current_track JSONB,
  participants JSONB NOT NULL DEFAULT '[]'::jsonb,
  shared_queue JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_updated TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone_number);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON refresh_sessions (user_id);

CREATE TABLE IF NOT EXISTS creator_tracks (
  id TEXT PRIMARY KEY,
  creator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_name TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  artwork TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  canvas_url TEXT,
  lrc_lyrics TEXT,
  duration INTEGER NOT NULL DEFAULT 180,
  category TEXT NOT NULL DEFAULT 'hindi',
  license_type TEXT NOT NULL DEFAULT 'original',
  rights_attested BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'approved',
  takedown_reason TEXT,
  play_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dmca_notices (
  id TEXT PRIMARY KEY,
  target_track_id TEXT NOT NULL,
  claimant_name TEXT NOT NULL,
  claimant_email TEXT NOT NULL,
  reason TEXT NOT NULL,
  submitted_by_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'actioned',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vibe_comments (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  text TEXT NOT NULL,
  mood_tag TEXT NOT NULL DEFAULT 'Vibe',
  lyric_time_ms INTEGER,
  liked_by_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS entitlements (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL DEFAULT 'free',
  provider TEXT NOT NULL DEFAULT 'store_launch_pass',
  transaction_id TEXT NOT NULL,
  receipt_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_creator_status ON creator_tracks (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vibe_track ON vibe_comments (track_id, created_at DESC);
