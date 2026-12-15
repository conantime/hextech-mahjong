'use strict';

const crypto = require('node:crypto');
const { stmts, sanitizeUser } = require('./db');
const { MahjongMatch } = require('./mahjong/engine');
const { SKILL_CARDS } = require('./mahjong/skills');

const BOT_PROFILES = [
  { nickname: '海克斯雀姬·阿狸', avatar: '🦊' },
  { nickname: '疾风牌圣·亚索', avatar: '⚡' },
  { nickname: '暴走雀神·金克丝', avatar: '🔥' },
  { nickname: '戏命国手·烬', avatar: '👑' },
  { nickname: '天命熊猫·阿宝', avatar: '🐼' },
  { nickname: '龙魂宗师·敖兴', avatar: '🐉' }
];

class LobbyManager {
  constructor({ fastTimers = false } = {}) {
    this.fastTimers = fastTimers;
    this.connectionsByUser = new Map(); // userId -> Set<WSConnection>
    this.onlineUsers = new Map(); // userId -> user object
    this.rooms = new Map(); // roomCode -> Room
    this.userRoomMap = new Map(); // userId -> roomCode
    this.matchQueue = []; // Array<{ userId, joinedAt }>
    this.lobbyChat = [
      {
        id: 1,
        system: true,
        sender: '雀阁司仪',
        avatar: '🀄',
        text: '欢迎来到【海克斯欢乐雀阁】！每局可抽取 3 张海克斯技能牌，万般牌型皆可成胡！',
        time: new Date().toTimeString().slice(0, 5)
      }
    ];
    this.chatSeq = 2;
    this.botIdSeq = -1;
  }

  // ================= CONNECTION & PRESENCE =================
  attachConnection(conn, user) {
    conn.user = user;
    this.onlineUsers.set(user.id, user);
    if (!this.connectionsByUser.has(user.id)) {
      this.connectionsByUser.set(user.id, new Set());
    }
    this.connectionsByUser.get(user.id).add(conn);

    // Check if user is already in a room
    const activeRoomCode = this.userRoomMap.get(user.id);
    if (activeRoomCode) {
      const room = this.rooms.get(activeRoomCode);
      if (room) {
        const seatObj = room.seats.find((s) => s && s.userId === user.id);
        if (seatObj) seatObj.online = true;
        if (room.match) {
          const mp = room.match.players.find((p) => p.userId === user.id);
          if (mp) mp.online = true;
        }
      }
    }

    conn.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (_) {
        return;
      }
      try {
        this.handleMessage(conn, msg);
      } catch (err) {
        console.error('[LobbyManager] handleMessage error:', err);
      }
    });

    conn.on('close', () => {
      this.detachConnection(conn);
    });

    // Send initial bootstrap payload
    this.sendToConn(conn, {
      type: 'welcome',
      user: this.refreshUserFromDb(user.id),
      skillCatalog: SKILL_CARDS,
      lobby: this.getLobbySnapshot(user.id)
    });

    if (activeRoomCode && this.rooms.has(activeRoomCode)) {
      this.sendRoomStateToUser(activeRoomCode, user.id);
    }

    this.broadcastLobbyState();
  }

  detachConnection(conn) {
    const user = conn.user;
    if (!user) return;
    const set = this.connectionsByUser.get(user.id);
    if (set) {
      set.delete(conn);
      if (set.size === 0) {
        this.connectionsByUser.delete(user.id);
        this.onlineUsers.delete(user.id);
        this.removeFromQueue(user.id, false);

        const roomCode = this.userRoomMap.get(user.id);
        if (roomCode) {
          const room = this.rooms.get(roomCode);
          if (room) {
            if (!room.match) {
              // Waiting room: keep seat for 45s or remove if empty? Wait: if they just refreshed, brief grace period!
              const seatIdx = room.seats.findIndex((s) => s && s.userId === user.id);
              if (seatIdx !== -1) {
                room.seats[seatIdx].online = false;
              }
              this._scheduleWaitingDisconnectCleanup(roomCode, user.id);
            } else {
              const mp = room.match.players.find((p) => p.userId === user.id);
              if (mp) mp.online = false;
            }
            this.broadcastRoomState(roomCode);
          }
        }
        this.broadcastLobbyState();
      }
    }
  }

  _scheduleWaitingDisconnectCleanup(roomCode, userId) {
    const timer = setTimeout(() => {
      if (this.connectionsByUser.has(userId)) return; // Reconnected!
      const room = this.rooms.get(roomCode);
      if (!room || room.match) return;
      this.leaveRoom(userId);
    }, 15000);
    timer.unref?.();
  }

  refreshUserFromDb(userId) {
    if (userId < 0) return null;
    const row = stmts.findUserById.get(userId);
    const clean = sanitizeUser(row);
    if (clean && this.onlineUsers.has(userId)) {
      this.onlineUsers.set(userId, clean);
    }
    return clean;
  }

  sendToConn(conn, payload) {
    conn.send(payload);
  }

  sendToUser(userId, payload) {
    const conns = this.connectionsByUser.get(userId);
    if (!conns) return;
    const json = JSON.stringify(payload);
    for (const c of conns) c.send(json);
  }

  broadcastAll(payload) {
    const json = JSON.stringify(payload);
    for (const conns of this.connectionsByUser.values()) {
      for (const c of conns) c.send(json);
    }
  }

  broadcastLobbyState() {
    for (const [userId, conns] of this.connectionsByUser.entries()) {
      const snap = JSON.stringify({
        type: 'lobby_update',
        lobby: this.getLobbySnapshot(userId)
      });
      for (const c of conns) c.send(snap);
    }
  }

  getLobbySnapshot(viewerUserId = null) {
    const publicRooms = [];
    for (const room of this.rooms.values()) {
      if (room.isPrivate) continue;
      const seatedCount = room.seats.filter(Boolean).length;
      const host = room.seats.find((s) => s && s.userId === room.hostId) || room.seats.find(Boolean);
      publicRooms.push({
        roomCode: room.roomCode,
        name: room.name,
        baseScore: room.baseScore,
        hostName: host ? host.nickname : '雀阁房主',
        hostAvatar: host ? host.avatar : '🀄',
        playerCount: seatedCount,
        status: room.match && room.match.phase !== 'SETTLEMENT' ? 'playing' : 'waiting',
        createdAt: room.createdAt
      });
    }

    const inQueue = viewerUserId ? this.matchQueue.some((q) => q.userId === viewerUserId) : false;

    return {
      onlineCount: this.onlineUsers.size,
      onlinePlayers: Array.from(this.onlineUsers.values()).slice(0, 30).map((u) => ({
        id: u.id,
        nickname: u.nickname,
        avatar: u.avatar,
        beans: u.beans,
        wins: u.wins,
        inRoom: this.userRoomMap.has(u.id)
      })),
      queueCount: this.matchQueue.length,
      inQueue,
      activeRoomCode: viewerUserId ? (this.userRoomMap.get(viewerUserId) || null) : null,
      rooms: publicRooms,
      chat: this.lobbyChat.slice(-30),
      leaderboard: stmts.leaderboard.all().map((r) => ({
        id: r.id,
        nickname: r.nickname,
        avatar: r.avatar,
        beans: r.beans,
        wins: r.wins,
        gamesPlayed: r.games_played
      })),
      recentMatches: stmts.recentMatches.all().map((m) => ({
        id: m.id,
        roomCode: m.room_code,
        winnerSummary: m.winner_summary,
        fanSummary: m.fan_summary,
        createdAt: m.created_at
      }))
    };
  }

  // ================= MESSAGE ROUTER =================
  handleMessage(conn, msg) {
    const user = this.refreshUserFromDb(conn.user.id) || conn.user;
    conn.user = user;

    switch (msg.type) {
      case 'lobby_chat':
        return this.handleLobbyChat(user, msg.text);

      case 'matchmaking_join':
        return this.joinMatchmaking(user, msg.baseScore);

      case 'matchmaking_leave':
        return this.removeFromQueue(user.id, true);

      case 'matchmaking_fill_bots':
        return this.fillBotsFromQueue(user);

      case 'create_room':
        return this.createRoom(user, msg);

      case 'join_room':
        return this.joinRoom(user, msg.roomCode);

      case 'leave_room':
        return this.leaveRoom(user.id);

      case 'room_ready':
        return this.toggleRoomReady(user.id, msg.ready);

      case 'room_add_bot':
        return this.addBotToRoom(user.id, msg.seat);

      case 'room_remove_seat':
        return this.removeSeatFromRoom(user.id, msg.seat);

      case 'room_start':
        return this.startRoomMatch(user.id);

      case 'room_rematch':
        return this.rematchRoom(user.id);

      case 'room_chat':
        return this.handleRoomChat(user, msg.text);

      // ----- In-Match Actions -----
      case 'hex_reroll':
        return this.forwardMatchAction(user.id, (match, seat) => match.rerollHexSkill(seat, msg.slotIndex));

      case 'hex_confirm':
        return this.forwardMatchAction(user.id, (match, seat) => match.confirmHexDraft(seat));

      case 'toggle_nullify':
        return this.forwardMatchAction(user.id, (match, seat) => match.toggleNullifyShield(seat, msg.instanceId));

      case 'astral_swap':
        return this.forwardMatchAction(user.id, (match, seat) =>
          match.swapAstralPeekTile(seat, msg.wallTileId, msg.handTileId)
        );

      case 'discard':
        return this.forwardMatchAction(user.id, (match, seat) => match.discardTile(seat, msg.tileId));

      case 'self_hu':
        return this.forwardMatchAction(user.id, (match, seat) => match.declareSelfHu(seat));

      case 'concealed_gang':
        return this.forwardMatchAction(user.id, (match, seat) => match.declareConcealedGang(seat, msg.code));

      case 'added_gang':
        return this.forwardMatchAction(user.id, (match, seat) => match.declareAddedGang(seat, msg.code));

      case 'claim':
        return this.forwardMatchAction(user.id, (match, seat) => match.submitClaim(seat, msg.action, msg.extra));

      case 'robbing_kong':
        return this.forwardMatchAction(user.id, (match, seat) => match.respondRobbingKong(seat, msg.action));

      case 'cast_skill':
        return this.forwardMatchAction(user.id, (match, seat) =>
          match.castSkill(seat, msg.instanceId, msg.payload)
        );

      default:
        break;
    }
  }

  // ================= CHAT =================
  handleLobbyChat(user, text) {
    const clean = String(text || '').trim().slice(0, 140);
    if (!clean) return;
    const entry = {
      id: this.chatSeq++,
      system: false,
      sender: user.nickname,
      avatar: user.avatar,
      text: clean,
      time: new Date().toTimeString().slice(0, 5)
    };
    this.lobbyChat.push(entry);
    if (this.lobbyChat.length > 60) this.lobbyChat.shift();
    this.broadcastAll({ type: 'lobby_chat_msg', entry });
  }

  // ================= MATCHMAKING =================
  joinMatchmaking(user, baseScore = 200) {
    if (this.userRoomMap.has(user.id)) {
      this.sendToUser(user.id, { type: 'toast', level: 'warn', text: '你当前已在房间中' });
      return;
    }
    if (!this.matchQueue.some((q) => q.userId === user.id)) {
      this.matchQueue.push({
        userId: user.id,
        baseScore: [100, 200, 500].includes(Number(baseScore)) ? Number(baseScore) : 200,
        joinedAt: Date.now()
      });
    }

    if (this.matchQueue.length >= 4) {
      const batch = this.matchQueue.splice(0, 4);
      const users = batch.map((b) => this.refreshUserFromDb(b.userId) || this.onlineUsers.get(b.userId)).filter(Boolean);
      if (users.length === 4) {
        this._launchMatchedRoom(users, batch[0].baseScore);
        return;
      }
    }

    this.broadcastLobbyState();
  }

  removeFromQueue(userId, broadcast = true) {
    const idx = this.matchQueue.findIndex((q) => q.userId === userId);
    if (idx !== -1) {
      this.matchQueue.splice(idx, 1);
      if (broadcast) this.broadcastLobbyState();
    }
  }

  fillBotsFromQueue(user) {
    const idx = this.matchQueue.findIndex((q) => q.userId === user.id);
    if (idx === -1) return;
    // Take up to 4 queued humans including requester and fill remainder with AI bots
    const batch = this.matchQueue.splice(0, Math.min(4, this.matchQueue.length));
    const humans = batch.map((b) => this.refreshUserFromDb(b.userId) || this.onlineUsers.get(b.userId)).filter(Boolean);
    if (humans.length === 0) return;
    this._launchMatchedRoom(humans, batch[0].baseScore, true);
  }

  _launchMatchedRoom(humanUsers, baseScore = 200, fillWithBots = false) {
    const roomCode = this._generateRoomCode();
    const seats = [null, null, null, null];
    humanUsers.slice(0, 4).forEach((u, i) => {
      seats[i] = {
        userId: u.id,
        nickname: u.nickname,
        avatar: u.avatar,
        beans: u.beans,
        isBot: false,
        ready: true,
        online: true
      };
      this.userRoomMap.set(u.id, roomCode);
    });

    if (fillWithBots) {
      let botCursor = 0;
      for (let i = 0; i < 4; i++) {
        if (!seats[i]) {
          const prof = BOT_PROFILES[botCursor++ % BOT_PROFILES.length];
          seats[i] = {
            userId: this.botIdSeq--,
            nickname: prof.nickname,
            avatar: prof.avatar,
            beans: 12000,
            isBot: true,
            ready: true,
            online: true
          };
        }
      }
    }

    const room = {
      roomCode,
      name: '快速匹配对局',
      baseScore,
      isPrivate: false,
      hostId: humanUsers[0].id,
      dealerSeat: 0,
      seats,
      chat: [],
      match: null,
      createdAt: Date.now()
    };

    this.rooms.set(roomCode, room);
    this._startMatchInRoom(room);
    this.broadcastLobbyState();
  }

  // ================= ROOMS & INVITE LINKS =================
  _generateRoomCode() {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    while (true) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += chars[crypto.randomInt(0, chars.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
  }

  getRoomPreview(roomCode) {
    const clean = String(roomCode || '').trim().toUpperCase();
    const room = this.rooms.get(clean);
    if (!room) return null;
    const host = room.seats.find((s) => s && s.userId === room.hostId) || room.seats.find(Boolean);
    return {
      roomCode: room.roomCode,
      name: room.name,
      baseScore: room.baseScore,
      hostName: host ? host.nickname : '房主',
      playerCount: room.seats.filter(Boolean).length,
      status: room.match && room.match.phase !== 'SETTLEMENT' ? 'playing' : 'waiting'
    };
  }

  createRoom(user, opts = {}) {
    this.removeFromQueue(user.id, false);
    if (this.userRoomMap.has(user.id)) {
      const existingCode = this.userRoomMap.get(user.id);
      this.sendRoomStateToUser(existingCode, user.id);
      return;
    }

    const roomCode = this._generateRoomCode();
    const cleanName = String(opts.name || `${user.nickname}的雀局`).trim().slice(0, 20) || `${user.nickname}的雀局`;
    const baseScore = [100, 200, 500].includes(Number(opts.baseScore)) ? Number(opts.baseScore) : 200;
    const isPrivate = Boolean(opts.isPrivate);

    const room = {
      roomCode,
      name: cleanName,
      baseScore,
      isPrivate,
      hostId: user.id,
      dealerSeat: 0,
      seats: [
        {
          userId: user.id,
          nickname: user.nickname,
          avatar: user.avatar,
          beans: user.beans,
          isBot: false,
          ready: true,
          online: true
        },
        null,
        null,
        null
      ],
      chat: [
        {
          id: 1,
          system: true,
          sender: '房间提示',
          avatar: '🔗',
          text: `房间 #${roomCode} 创建成功！复制右上角邀请链接发送给好友，满 4 人即可开局（也可添加AI陪练补位）。`,
          time: new Date().toTimeString().slice(0, 5)
        }
      ],
      match: null,
      createdAt: Date.now()
    };

    this.rooms.set(roomCode, room);
    this.userRoomMap.set(user.id, roomCode);
    this.broadcastRoomState(roomCode);
    this.broadcastLobbyState();
  }

  joinRoom(user, rawCode) {
    const roomCode = String(rawCode || '').trim().toUpperCase();
    if (!roomCode) {
      this.sendToUser(user.id, { type: 'toast', level: 'error', text: '请输入 6 位房间邀请码' });
      return;
    }

    const room = this.rooms.get(roomCode);
    if (!room) {
      this.sendToUser(user.id, { type: 'room_join_failed', roomCode, error: `房间 #${roomCode} 不存在或已解散` });
      return;
    }

    this.removeFromQueue(user.id, false);

    // If user is already seated in this room, just reconnect/sync
    const existingSeat = room.seats.findIndex((s) => s && s.userId === user.id);
    if (existingSeat !== -1) {
      room.seats[existingSeat].online = true;
      this.sendRoomStateToUser(roomCode, user.id);
      return;
    }

    // Leave any old waiting room first if switching via invite link
    const prevRoomCode = this.userRoomMap.get(user.id);
    if (prevRoomCode && prevRoomCode !== roomCode) {
      const prevRoom = this.rooms.get(prevRoomCode);
      if (prevRoom && prevRoom.match && prevRoom.match.phase !== 'SETTLEMENT') {
        this.sendToUser(user.id, {
          type: 'toast',
          level: 'warn',
          text: `你正在房间 #${prevRoomCode} 进行对局中，请先完成当前对局`
        });
        this.sendRoomStateToUser(prevRoomCode, user.id);
        return;
      }
      this.leaveRoom(user.id);
    }

    if (room.match && room.match.phase !== 'SETTLEMENT') {
      this.sendToUser(user.id, { type: 'room_join_failed', roomCode, error: `房间 #${roomCode} 牌局已经开始` });
      return;
    }

    // If room is in SETTLEMENT and has a bot seat, allow real human friend joining via invite link to replace a bot!
    let emptyIdx = room.seats.findIndex((s) => s === null);
    if (emptyIdx === -1 && (!room.match || room.match.phase === 'SETTLEMENT')) {
      emptyIdx = room.seats.findIndex((s) => s && s.isBot);
    }

    if (emptyIdx === -1) {
      this.sendToUser(user.id, { type: 'room_join_failed', roomCode, error: `房间 #${roomCode} 已满员 (4/4)` });
      return;
    }

    if (room.match && room.match.phase === 'SETTLEMENT') {
      room.match.destroy();
      room.match = null;
    }

    room.seats[emptyIdx] = {
      userId: user.id,
      nickname: user.nickname,
      avatar: user.avatar,
      beans: user.beans,
      isBot: false,
      ready: true,
      online: true
    };
    this.userRoomMap.set(user.id, roomCode);

    room.chat.push({
      id: room.chat.length + 1,
      system: true,
      sender: '系统',
      avatar: '🎉',
      text: `雀士【${user.nickname}】入座${['东', '南', '西', '北'][emptyIdx]}风位！`,
      time: new Date().toTimeString().slice(0, 5)
    });

    this.broadcastRoomState(roomCode);
    this.broadcastLobbyState();
  }

  leaveRoom(userId) {
    const roomCode = this.userRoomMap.get(userId);
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    this.userRoomMap.delete(userId);
    if (!room) return;

    const seatIdx = room.seats.findIndex((s) => s && s.userId === userId);
    if (seatIdx === -1) return;

    const leavingName = room.seats[seatIdx].nickname;

    if (room.match && room.match.phase !== 'SETTLEMENT') {
      // Replace leaving human mid-match with AI takeover so the other 3 players can finish smoothly!
      const mp = room.match.players[seatIdx];
      mp.isBot = true;
      mp.nickname = `${leavingName}(托管)`;
      room.seats[seatIdx] = {
        userId: this.botIdSeq--,
        nickname: mp.nickname,
        avatar: mp.avatar,
        beans: mp.beans,
        isBot: true,
        ready: true,
        online: true
      };
      room.match._addLog(`🤖 【${leavingName}】离开牌桌，已由海克斯AI接管代打。`);
      // Check if any humans remain in room
      const anyHumans = room.seats.some((s) => s && !s.isBot);
      if (!anyHumans) {
        room.match.destroy();
        this.rooms.delete(roomCode);
      } else {
        if (room.hostId === userId) {
          const nextHuman = room.seats.find((s) => s && !s.isBot);
          if (nextHuman) room.hostId = nextHuman.userId;
        }
        // Trigger bot immediately if it was their turn or prompt
        if (room.match.phase === 'HEX_DRAFT') {
          room.match.confirmHexDraft(seatIdx);
        } else if (room.match.subPhase === 'TURN_ACTION' && room.match.currentTurn === seatIdx) {
          const { runBotTurn } = require('./mahjong/bot');
          runBotTurn(room.match, seatIdx);
        } else if (room.match.subPhase === 'CLAIM_WINDOW' && room.match.claimState?.optionsBySeat[seatIdx]) {
          const { runBotClaim } = require('./mahjong/bot');
          runBotClaim(room.match, seatIdx);
        }
        this.broadcastRoomState(roomCode);
      }
    } else {
      if (room.match) {
        room.match.destroy();
        room.match = null;
      }
      room.seats[seatIdx] = null;
      const remainingHumans = room.seats.filter((s) => s && !s.isBot);
      if (remainingHumans.length === 0) {
        this.rooms.delete(roomCode);
      } else {
        if (room.hostId === userId) {
          room.hostId = remainingHumans[0].userId;
          remainingHumans[0].ready = true;
        }
        this.broadcastRoomState(roomCode);
      }
    }

    this.sendToUser(userId, { type: 'left_room', roomCode });
    this.broadcastLobbyState();
  }

  toggleRoomReady(userId, ready) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room || room.match) return;
    const seat = room.seats.find((s) => s && s.userId === userId);
    if (!seat) return;
    seat.ready = room.hostId === userId ? true : Boolean(ready);
    this.broadcastRoomState(roomCode);
  }

  addBotToRoom(userId, targetSeat) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room) return;
    if (room.hostId !== userId) {
      this.sendToUser(userId, { type: 'toast', level: 'warn', text: '只有房主可以添加AI陪练' });
      return;
    }
    if (room.match && room.match.phase !== 'SETTLEMENT') return;
    if (room.match) {
      room.match.destroy();
      room.match = null;
    }

    let idx = Number.isInteger(Number(targetSeat)) ? Number(targetSeat) : room.seats.findIndex((s) => s === null);
    if (idx < 0 || idx > 3 || room.seats[idx] !== null) {
      idx = room.seats.findIndex((s) => s === null);
    }
    if (idx === -1) return;

    const usedNames = new Set(room.seats.filter(Boolean).map((s) => s.nickname));
    const prof = BOT_PROFILES.find((b) => !usedNames.has(b.nickname)) || BOT_PROFILES[idx];

    room.seats[idx] = {
      userId: this.botIdSeq--,
      nickname: prof.nickname,
      avatar: prof.avatar,
      beans: 12000,
      isBot: true,
      ready: true,
      online: true
    };
    this.broadcastRoomState(roomCode);
    this.broadcastLobbyState();
  }

  removeSeatFromRoom(userId, targetSeat) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room || (room.match && room.match.phase !== 'SETTLEMENT')) return;
    if (room.hostId !== userId) return;

    const idx = Number(targetSeat);
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
    const target = room.seats[idx];
    if (!target || target.userId === userId) return;

    if (room.match) {
      room.match.destroy();
      room.match = null;
    }
    room.seats[idx] = null;
    if (!target.isBot) {
      this.userRoomMap.delete(target.userId);
      this.sendToUser(target.userId, { type: 'left_room', roomCode, kicked: true });
    }
    this.broadcastRoomState(roomCode);
    this.broadcastLobbyState();
  }

  startRoomMatch(userId) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room) return;
    if (room.hostId !== userId) {
      this.sendToUser(userId, { type: 'toast', level: 'warn', text: '等待房主开始游戏' });
      return;
    }
    if (room.match && room.match.phase !== 'SETTLEMENT') return;

    const filled = room.seats.filter(Boolean);
    if (filled.length < 4) {
      this.sendToUser(userId, {
        type: 'toast',
        level: 'warn',
        text: `还差 ${4 - filled.length} 名玩家满 4 人开局（可邀请好友或点击“补齐AI陪练”）`
      });
      return;
    }
    if (room.seats.some((s) => !s.ready && s.userId !== room.hostId)) {
      this.sendToUser(userId, { type: 'toast', level: 'warn', text: '还有玩家尚未准备' });
      return;
    }

    this._startMatchInRoom(room);
    this.broadcastLobbyState();
  }

  rematchRoom(userId) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room || !room.match || room.match.phase !== 'SETTLEMENT') return;

    const filled = room.seats.filter(Boolean);
    if (filled.length < 4) {
      room.match.destroy();
      room.match = null;
      this.broadcastRoomState(roomCode);
      return;
    }

    room.dealerSeat = (room.dealerSeat + 1) % 4;
    this._startMatchInRoom(room);
    this.broadcastLobbyState();
  }

  _startMatchInRoom(room) {
    if (room.match) {
      room.match.destroy();
      room.match = null;
    }

    // Sync latest beans from SQLite for human seats
    for (const s of room.seats) {
      if (s && !s.isBot) {
        const fresh = this.refreshUserFromDb(s.userId);
        if (fresh) s.beans = fresh.beans;
      }
    }

    const match = new MahjongMatch({
      roomCode: room.roomCode,
      baseScore: room.baseScore,
      dealerSeat: room.dealerSeat,
      seats: room.seats,
      fastTimers: this.fastTimers
    });

    room.match = match;

    match.on('update', (extraEvent) => {
      this.broadcastRoomState(room.roomCode, extraEvent);
    });

    match.on('finished', (settlement) => {
      this._persistSettlement(room, settlement);
    });

    this.broadcastRoomState(room.roomCode, { type: 'match_started' });
  }

  _persistSettlement(room, settlement) {
    const winnerSeats = new Set((settlement.winners || []).map((w) => w.seat));

    for (const pl of settlement.players) {
      const seatObj = room.seats[pl.seat];
      if (seatObj) seatObj.beans = pl.beans;

      if (!pl.isBot && pl.userId > 0) {
        const won = winnerSeats.has(pl.seat) ? 1 : 0;
        stmts.updateUserStats.run(pl.beanDelta, won, pl.userId);
        const updatedUser = this.refreshUserFromDb(pl.userId);
        if (updatedUser) {
          if (seatObj) seatObj.beans = updatedUser.beans;
          this.sendToUser(pl.userId, { type: 'user_updated', user: updatedUser });
        }
      }
    }

    const winnerSummary = settlement.isDraw
      ? '荒庄流局'
      : settlement.winners.map((w) => `${w.nickname}(${w.totalFan}番)`).join('、');
    const fanSummary = settlement.isDraw
      ? '查叫结算'
      : settlement.winners.map((w) => w.fans.map((f) => f.name).join('·')).join(' / ');

    stmts.insertMatchHistory.run(
      room.roomCode,
      winnerSummary,
      fanSummary,
      JSON.stringify(
        settlement.players.map((p) => ({
          nickname: p.nickname,
          beanDelta: p.beanDelta,
          usedSkills: p.usedSkills
        }))
      )
    );

    if (!settlement.isDraw && settlement.winners.some((w) => w.totalFan >= 4)) {
      const top = settlement.winners[0];
      const msg = {
        id: this.chatSeq++,
        system: true,
        sender: '雀阁捷报',
        avatar: '🏆',
        text: `恭喜雀士【${top.nickname}】在房间 #${room.roomCode} 胡出【${top.fans.map((f) => f.name).join('·')}】（${top.totalFan}番）！`,
        time: new Date().toTimeString().slice(0, 5)
      };
      this.lobbyChat.push(msg);
      this.broadcastAll({ type: 'lobby_chat_msg', entry: msg });
    }

    this.broadcastLobbyState();
  }

  handleRoomChat(user, text) {
    const roomCode = this.userRoomMap.get(user.id);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room) return;
    const clean = String(text || '').trim().slice(0, 120);
    if (!clean) return;
    const seatIdx = room.seats.findIndex((s) => s && s.userId === user.id);
    const entry = {
      id: room.chat.length + 1,
      system: false,
      seat: seatIdx,
      sender: user.nickname,
      avatar: user.avatar,
      text: clean,
      time: new Date().toTimeString().slice(0, 5)
    };
    room.chat.push(entry);
    if (room.chat.length > 50) room.chat.shift();
    for (const s of room.seats) {
      if (s && !s.isBot) {
        this.sendToUser(s.userId, { type: 'room_chat_msg', entry });
      }
    }
  }

  forwardMatchAction(userId, fn) {
    const roomCode = this.userRoomMap.get(userId);
    const room = roomCode && this.rooms.get(roomCode);
    if (!room || !room.match) return;
    const seat = room.seats.findIndex((s) => s && s.userId === userId);
    if (seat === -1) return;

    const res = fn(room.match, seat);
    if (res && !res.ok && res.error) {
      this.sendToUser(userId, { type: 'toast', level: 'warn', text: res.error });
    }
  }

  serializeRoomForUser(room, userId) {
    const viewerSeat = room.seats.findIndex((s) => s && s.userId === userId);
    return {
      roomCode: room.roomCode,
      name: room.name,
      baseScore: room.baseScore,
      isPrivate: room.isPrivate,
      hostId: room.hostId,
      viewerSeat,
      seats: room.seats,
      chat: room.chat.slice(-25),
      match: room.match ? room.match.getStateForSeat(viewerSeat) : null
    };
  }

  sendRoomStateToUser(roomCode, userId, extraEvent = null) {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const viewerSeat = room.seats.findIndex((s) => s && s.userId === userId);
    let privateToast = null;
    if (extraEvent) {
      if (extraEvent.privateNote && extraEvent.seat === viewerSeat) {
        privateToast = extraEvent.privateNote;
      } else if (extraEvent.privateBySeat && extraEvent.privateBySeat[viewerSeat]) {
        privateToast = extraEvent.privateBySeat[viewerSeat];
      }
    }
    this.sendToUser(userId, {
      type: 'room_state',
      room: this.serializeRoomForUser(room, userId),
      event: extraEvent
        ? {
            type: extraEvent.type,
            seat: extraEvent.seat,
            bySeat: extraEvent.bySeat,
            casterSeat: extraEvent.casterSeat,
            slotIndex: extraEvent.slotIndex,
            skillId: extraEvent.skillId,
            skillName: extraEvent.skillName,
            tier: extraEvent.tier,
            meldType: extraEvent.meldType,
            summary: extraEvent.summary,
            vfx: extraEvent.vfx || null,
            privateToast
          }
        : null
    });
  }

  broadcastRoomState(roomCode, extraEvent = null) {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    for (const s of room.seats) {
      if (s && !s.isBot) {
        this.sendRoomStateToUser(roomCode, s.userId, extraEvent);
      }
    }
  }
}

module.exports = { LobbyManager };
