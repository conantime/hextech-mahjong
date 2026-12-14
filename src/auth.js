'use strict';

const crypto = require('node:crypto');
const { stmts, sanitizeUser } = require('./db');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const AVATARS = ['🀄', '🐉', '🦊', '🐼', '🐯', '⚡', '🔮', '👑', '🌸', '🔥'];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, key] = String(storedHash || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function registerUser({ email, nickname, password, avatar }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanNick = String(nickname || '').trim();
  const rawPass = String(password || '');

  if (!EMAIL_REGEX.test(cleanEmail)) {
    return { ok: false, error: '请输入有效的邮箱地址（如 player@qq.com）' };
  }
  if (cleanNick.length < 2 || cleanNick.length > 16) {
    return { ok: false, error: '玩家昵称需为 2~16 个字符' };
  }
  if (rawPass.length < 6) {
    return { ok: false, error: '登录密码至少需要 6 位字符' };
  }

  const existing = stmts.findUserByEmail.get(cleanEmail);
  if (existing) {
    return { ok: false, error: '该邮箱已注册，请直接登录' };
  }

  const chosenAvatar = AVATARS.includes(avatar)
    ? avatar
    : AVATARS[Math.floor(Math.random() * AVATARS.length)];

  const passHash = hashPassword(rawPass);
  const info = stmts.insertUser.run(cleanEmail, cleanNick, passHash, chosenAvatar);
  const userId = Number(info.lastInsertRowid);
  const token = generateToken();
  stmts.insertSession.run(token, userId);

  const user = sanitizeUser(stmts.findUserById.get(userId));
  return { ok: true, token, user };
}

function loginUser({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPass = String(password || '');

  if (!cleanEmail || !rawPass) {
    return { ok: false, error: '请输入邮箱和密码' };
  }

  const row = stmts.findUserByEmail.get(cleanEmail);
  if (!row || !verifyPassword(rawPass, row.password_hash)) {
    return { ok: false, error: '邮箱或密码不正确' };
  }

  const token = generateToken();
  stmts.insertSession.run(token, row.id);
  const user = sanitizeUser(row);
  return { ok: true, token, user };
}

function getUserByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const row = stmts.findSession.get(token);
  return sanitizeUser(row);
}

function logoutToken(token) {
  if (!token) return;
  stmts.deleteSession.run(token);
}

function claimReliefBeans(userId) {
  const row = stmts.findUserById.get(userId);
  if (!row) return { ok: false, error: '用户不存在' };
  if (row.beans >= 1000) {
    return { ok: false, error: '欢乐豆低于 1000 时才可领取救济金哦' };
  }
  stmts.grantReliefBeans.run(userId);
  return { ok: true, user: sanitizeUser(stmts.findUserById.get(userId)) };
}

module.exports = {
  AVATARS,
  registerUser,
  loginUser,
  getUserByToken,
  logoutToken,
  claimReliefBeans
};
