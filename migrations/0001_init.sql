-- 上班也要打一場 Cloudflare D1 schema（與原空間 schema 等價，合併全部欄位）
CREATE TABLE IF NOT EXISTS battle_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  player_name TEXT NOT NULL,
  winner_char TEXT NOT NULL,
  loser_char TEXT NOT NULL,
  stage TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  arcade_cleared INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS online_rooms (
  code TEXT PRIMARY KEY,
  host_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'lobby',
  mode TEXT NOT NULL DEFAULT 'arena',
  stage_id TEXT NOT NULL DEFAULT '',
  match_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS online_players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  token TEXT NOT NULL,
  slot INTEGER NOT NULL,
  name TEXT NOT NULL,
  char_id TEXT NOT NULL,
  is_ai INTEGER NOT NULL DEFAULT 0,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  face_x REAL NOT NULL DEFAULT 1,
  face_y REAL NOT NULL DEFAULT 0,
  hp INTEGER NOT NULL DEFAULT 100,
  max_hp INTEGER NOT NULL DEFAULT 100,
  atk_seq INTEGER NOT NULL DEFAULT 0,
  atk_kind INTEGER NOT NULL DEFAULT 0,
  atk_x REAL NOT NULL DEFAULT 0,
  atk_y REAL NOT NULL DEFAULT 0,
  atk_dx REAL NOT NULL DEFAULT 1,
  atk_dy REAL NOT NULL DEFAULT 0,
  ko_until INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  last_hit_slot INTEGER NOT NULL DEFAULT -1,
  input TEXT NOT NULL DEFAULT '',
  jump_z REAL NOT NULL DEFAULT 0,
  charred_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS online_players_room_slot
  ON online_players (room_code, slot);
CREATE UNIQUE INDEX IF NOT EXISTS online_players_room_token
  ON online_players (room_code, token);
CREATE TABLE IF NOT EXISTS online_snapshots (
  room_code TEXT PRIMARY KEY,
  seq INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_room_custom (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '盟立',
  code TEXT NOT NULL DEFAULT '3056',
  updated_at INTEGER NOT NULL DEFAULT 0
);
