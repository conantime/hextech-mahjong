'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.MAHJONG_DB_PATH || path.join(DATA_DIR, 'mahjong.sqlite');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nickname TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '🀄',
    beans INTEGER NOT NULL DEFAULT 10000,
    wins INTEGER NOT NULL DEFAULT 0,
    games_played INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS match_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    winner_summary TEXT NOT NULL,
    fan_summary TEXT NOT NULL,
    players_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const stmts = {
  findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  findUserById: db.prepare('SELECT id, email, nickname, avatar, beans, wins, games_played, created_at FROM users WHERE id = ?'),
  insertUser: db.prepare(`
    INSERT INTO users (email, nickname, password_hash, avatar, beans)
    VALUES (?, ?, ?, ?, 10000)
  `),
  insertSession: db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at)
    VALUES (?, ?, datetime('now', '+30 days'))
  `),
  findSession: db.prepare(`
    SELECT s.token, u.id, u.email, u.nickname, u.avatar, u.beans, u.wins, u.games_played
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > datetime('now')
  `),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  updateUserStats: db.prepare(`
    UPDATE users
    SET beans = MAX(0, beans + ?),
        wins = wins + ?,
        games_played = games_played + 1
    WHERE id = ?
  `),
  grantReliefBeans: db.prepare(`
    UPDATE users SET beans = 5000 WHERE id = ? AND beans < 1000
  `),
  insertMatchHistory: db.prepare(`
    INSERT INTO match_history (room_code, winner_summary, fan_summary, players_json)
    VALUES (?, ?, ?, ?)
  `),
  recentMatches: db.prepare(`
    SELECT id, room_code, winner_summary, fan_summary, players_json, created_at
    FROM match_history
    ORDER BY id DESC
    LIMIT 15
  `),
  leaderboard: db.prepare(`
    SELECT id, nickname, avatar, beans, wins, games_played
    FROM users
    ORDER BY beans DESC, wins DESC
    LIMIT 20
  `)
};

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    avatar: row.avatar,
    beans: row.beans,
    wins: row.wins,
    gamesPlayed: row.games_played ?? row.gamesPlayed ?? 0
  };
}

module.exports = {
  db,
  stmts,
  sanitizeUser
};
