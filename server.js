'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WSServer } = require('./src/ws');
const {
  AVATARS,
  registerUser,
  loginUser,
  getUserByToken,
  logoutToken,
  claimReliefBeans
} = require('./src/auth');
const { LobbyManager } = require('./src/lobby');
const { SKILL_CARDS } = require('./src/mahjong/skills');

const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf8');
        resolve(str ? JSON.parse(str) : {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function extractBearerToken(req, urlObj) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return urlObj.searchParams.get('token') || '';
}

function createAppServer({ fastTimers = false } = {}) {
  const lobby = new LobbyManager({ fastTimers });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // ---------- REST API ----------
    if (pathname.startsWith('/api/')) {
      try {
        if (req.method === 'GET' && pathname === '/api/health') {
          return sendJson(res, 200, { ok: true, status: 'up', ts: Date.now() });
        }

        if (req.method === 'GET' && pathname === '/api/config') {
          return sendJson(res, 200, {
            ok: true,
            avatars: AVATARS,
            skills: SKILL_CARDS
          });
        }

        if (req.method === 'POST' && pathname === '/api/auth/register') {
          const body = await readJsonBody(req);
          const result = registerUser(body);
          return sendJson(res, result.ok ? 200 : 400, result);
        }

        if (req.method === 'POST' && pathname === '/api/auth/login') {
          const body = await readJsonBody(req);
          const result = loginUser(body);
          return sendJson(res, result.ok ? 200 : 400, result);
        }

        if (req.method === 'GET' && pathname === '/api/auth/me') {
          const token = extractBearerToken(req, urlObj);
          const user = getUserByToken(token);
          if (!user) return sendJson(res, 401, { ok: false, error: '登录已过期，请重新登录' });
          return sendJson(res, 200, { ok: true, user });
        }

        if (req.method === 'POST' && pathname === '/api/auth/logout') {
          const token = extractBearerToken(req, urlObj);
          logoutToken(token);
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && pathname === '/api/auth/relief') {
          const token = extractBearerToken(req, urlObj);
          const user = getUserByToken(token);
          if (!user) return sendJson(res, 401, { ok: false, error: '未登录' });
          const result = claimReliefBeans(user.id);
          if (result.ok) {
            lobby.refreshUserFromDb(user.id);
            lobby.broadcastLobbyState();
          }
          return sendJson(res, result.ok ? 200 : 400, result);
        }

        if (req.method === 'GET' && pathname.startsWith('/api/rooms/')) {
          const code = pathname.split('/').pop();
          const preview = lobby.getRoomPreview(code);
          if (!preview) {
            return sendJson(res, 404, { ok: false, error: '房间不存在或已结束' });
          }
          return sendJson(res, 200, { ok: true, room: preview });
        }

        return sendJson(res, 404, { ok: false, error: 'Not Found' });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message || '请求错误' });
      }
    }

    // ---------- STATIC FILES & SPA FALLBACK ----------
    let safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    if (safePath === '/' || safePath === '\\') {
      safePath = '/index.html';
    }
    let filePath = path.join(PUBLIC_DIR, safePath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    fs.readFile(filePath, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-cache'
      });
      res.end(buf);
    });
  });

  const wss = new WSServer(server, '/ws');
  wss.on('connection', (conn, req, urlObj) => {
    const token = urlObj.searchParams.get('token');
    const user = getUserByToken(token);
    if (!user) {
      conn.send({ type: 'auth_error', error: '会话无效，请重新登录' });
      conn.close(4001, 'Unauthorized');
      return;
    }
    lobby.attachConnection(conn, user);
  });

  return { server, wss, lobby };
}

if (require.main === module) {
  process.on('uncaughtException', (err) => {
    console.error('[UncaughtException]', err);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[UnhandledRejection]', reason);
  });

  const PORT = Number(process.env.PORT || 3000);
  const { server } = createAppServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`🀄 海克斯欢乐雀阁已启动: http://localhost:${PORT}`);
  });
}

module.exports = { createAppServer };
