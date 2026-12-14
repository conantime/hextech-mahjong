'use strict';

(function () {
  const state = {
    token: null,
    tabIsolated: sessionStorage.getItem('hm_tab_isolated') === '1',
    user: null,
    avatars: ['🀄', '🐉', '🦊', '🐼', '🐯', '⚡', '🔮', '👑', '🌸', '🔥'],
    selectedAvatar: '🀄',
    skills: [],
    skillMap: new Map(),
    ws: null,
    pendingInviteRoom: null,
    lobby: null,
    room: null,
    matchBaseScore: 200,
    createRoomScore: 200,
    selectedTileId: null,
    codexTier: 'all',
    countdownEndAt: 0,
    activeSkillModal: null,
    lastDiscardFlashUntil: 0,
    currentTingHints: {},
    isMyTurnActive: false
  };

  // ================= UTILITIES =================
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(text, level = 'info') {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast-msg ${level === 'error' || level === 'warn' ? 'error' : ''}`;
    el.textContent = text;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  function getSavedToken() {
    const sess = sessionStorage.getItem('hm_token');
    if (sess) return sess;
    if (state.tabIsolated) return null;
    return localStorage.getItem('hm_token');
  }

  function saveToken(token) {
    state.token = token;
    sessionStorage.setItem('hm_token', token);
    if (!state.tabIsolated) {
      localStorage.setItem('hm_token', token);
    }
  }

  function clearToken(onlyThisTab = false) {
    state.token = null;
    sessionStorage.removeItem('hm_token');
    if (onlyThisTab) {
      state.tabIsolated = true;
      sessionStorage.setItem('hm_tab_isolated', '1');
    } else {
      localStorage.removeItem('hm_token');
    }
  }

  function switchView(viewId) {
    document.querySelectorAll('.view-screen').forEach((el) => {
      el.classList.toggle('active', el.id === viewId);
    });
  }

  function getInviteUrl(roomCode) {
    const url = new URL(window.location.href);
    url.search = `?room=${encodeURIComponent(roomCode)}`;
    return url.toString();
  }

  async function copyText(text, okMsg = '链接已复制到剪贴板！') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
        return;
      }
    } catch (_) {}
    const input = document.createElement('input');
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
    showToast(okMsg);
  }

  // ================= INITIALIZATION & URL INVITE DETECTION =================
  async function init() {
    // Check URL ?room=XXXXXX
    const params = new URLSearchParams(window.location.search);
    const invitedRoom = (params.get('room') || '').trim().toUpperCase();
    if (invitedRoom) {
      state.pendingInviteRoom = invitedRoom;
      updateInviteBanner(invitedRoom);
    }

    renderAuthShowcaseTiles();
    bindUIEvents();
    updateSoundButtons();

    try {
      const cfgRes = await fetch('/api/config').then((r) => r.json());
      if (cfgRes.ok) {
        state.avatars = cfgRes.avatars || state.avatars;
        state.skills = cfgRes.skills || [];
        state.skillMap = new Map(state.skills.map((s) => [s.id, s]));
      }
    } catch (_) {}

    renderAvatarPicker();

    // Check existing session token
    const token = getSavedToken();
    if (token) {
      try {
        const meRes = await fetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${token}` }
        }).then((r) => r.json());
        if (meRes.ok && meRes.user) {
          state.token = token;
          state.user = meRes.user;
          enterLobbyAndConnect();
          return;
        }
      } catch (_) {}
      clearToken(true);
    }

    switchView('view-auth');
  }

  async function updateInviteBanner(roomCode) {
    const banner = $('auth-invite-banner');
    const codeLabel = $('invite-room-code-label');
    const metaEl = $('invite-room-meta');
    if (!banner) return;
    codeLabel.textContent = `#${roomCode}`;
    banner.classList.remove('hidden');

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}`).then((r) => r.json());
      if (res.ok && res.room) {
        metaEl.textContent = `房主【${res.room.hostName}】创建的「${res.room.name}」（当前 ${res.room.playerCount}/4 人 · 底分 ${res.room.baseScore}豆）— 注册或登录后自动入座！`;
      }
    } catch (_) {}
  }

  function renderAuthShowcaseTiles() {
    const box = $('auth-tile-showcase');
    if (!box) return;
    const sampleCodes = ['1m', '9m', '1p', '1s', '5z', '6z', '7z'];
    box.innerHTML = sampleCodes
      .map(
        (code, idx) => `
        <div class="mj-tile" style="transform: rotate(${(idx - 3) * 2.5}deg) translateY(${Math.abs(idx - 3) * 2}px)">
          ${window.TilesUI.getTileSVG(code)}
        </div>
      `
      )
      .join('');
  }

  function renderAvatarPicker() {
    const picker = $('avatar-picker');
    if (!picker) return;
    picker.innerHTML = state.avatars
      .map(
        (av) => `
        <button type="button" class="avatar-choice ${av === state.selectedAvatar ? 'selected' : ''}" data-avatar="${esc(av)}">
          ${esc(av)}
        </button>
      `
      )
      .join('');
    picker.querySelectorAll('.avatar-choice').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedAvatar = btn.dataset.avatar;
        renderAvatarPicker();
      });
    });
  }

  // ================= WEBSOCKET CONNECTION =================
  function enterLobbyAndConnect() {
    updateTopUserBar();
    if (!state.room) {
      switchView('view-lobby');
    }
    connectWebSocket();
  }

  function connectWebSocket() {
    if (state.ws) {
      try {
        state.ws.onclose = null;
        state.ws.close();
      } catch (_) {}
      state.ws = null;
    }
    if (!state.token) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(state.token)}`;
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      handleServerMessage(msg);
    };

    ws.onclose = () => {
      if (state.token && state.ws === ws) {
        setTimeout(() => {
          if (state.token && state.ws === ws) connectWebSocket();
        }, 1800);
      }
    };
  }

  function wsSend(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'auth_error': {
        clearToken(true);
        switchView('view-auth');
        showToast(msg.error || '登录已失效', 'error');
        break;
      }

      case 'welcome': {
        if (msg.user) {
          state.user = msg.user;
          updateTopUserBar();
        }
        if (Array.isArray(msg.skillCatalog)) {
          state.skills = msg.skillCatalog;
          state.skillMap = new Map(state.skills.map((s) => [s.id, s]));
        }
        if (msg.lobby) {
          state.lobby = msg.lobby;
          renderLobby();
        }
        // Auto-join pending invite link room!
        if (state.pendingInviteRoom) {
          const code = state.pendingInviteRoom;
          state.pendingInviteRoom = null;
          wsSend({ type: 'join_room', roomCode: code });
        }
        break;
      }

      case 'user_updated': {
        state.user = msg.user;
        updateTopUserBar();
        break;
      }

      case 'lobby_update': {
        state.lobby = msg.lobby;
        renderLobby();
        break;
      }

      case 'lobby_chat_msg': {
        if (state.lobby) {
          state.lobby.chat.push(msg.entry);
          renderChatLog($('lobby-chat-log'), state.lobby.chat);
        }
        break;
      }

      case 'room_join_failed': {
        showToast(msg.error || '加入房间失败', 'error');
        cleanUrlSearch();
        break;
      }

      case 'left_room': {
        state.room = null;
        state.selectedTileId = null;
        cleanUrlSearch();
        if (msg.kicked) showToast('你已被房主移出包厢', 'warn');
        switchView('view-lobby');
        break;
      }

      case 'room_chat_msg': {
        if (state.room) {
          state.room.chat.push(msg.entry);
          renderChatLog($('waiting-chat-log'), state.room.chat);
          if (state.room.match) {
            renderBattleLogs();
          }
        }
        break;
      }

      case 'room_state': {
        const prevPhase = state.room?.match?.phase;
        state.room = msg.room;
        syncUrlWithRoom(msg.room.roomCode);

        if (msg.event) {
          handleMatchFX(msg.event, prevPhase);
        }

        if (state.room.match) {
          switchView('view-game');
          renderGameArena();
        } else {
          switchView('view-room');
          renderWaitingRoom();
        }
        break;
      }

      case 'toast': {
        showToast(msg.text, msg.level);
        break;
      }

      default:
        break;
    }
  }

  function syncUrlWithRoom(roomCode) {
    if (!roomCode) return;
    const nextUrl = `${window.location.pathname}?room=${encodeURIComponent(roomCode)}`;
    if (window.location.search !== `?room=${encodeURIComponent(roomCode)}`) {
      window.history.replaceState({}, '', nextUrl);
    }
  }

  function cleanUrlSearch() {
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  function handleMatchFX(ev) {
    if (ev.privateToast) {
      showToast(ev.privateToast);
    }
    if (ev.type === 'discard') {
      state.lastDiscardFlashUntil = Date.now() + 2400;
      window.MahjongAudio.playTileDiscard();
    } else if (ev.type === 'meld') {
      window.MahjongAudio.playMeld();
      const map = { chi: '吃', peng: '碰', gang: '杠', angang: '暗杠' };
      triggerTableSeal(map[ev.meldType] || '鸣牌', state.room?.match?.players[ev.seat]?.nickname || '');
    } else if (ev.type === 'skill_cast_pending' || ev.type === 'skill_resolved') {
      window.MahjongAudio.playHexSkill();
      if (ev.skillName) {
        triggerTableSeal(ev.skillName, state.room?.match?.players[ev.seat]?.nickname || '海克斯科技');
      }
    } else if (ev.type === 'skill_countered' || ev.type === 'skill_nullified') {
      window.MahjongAudio.playHexSkill();
      triggerTableSeal('无懈可击', '技能效果反制！');
    } else if (ev.type === 'settlement') {
      window.MahjongAudio.playWin();
    }
  }

  let sealTimer = null;
  function triggerTableSeal(mainText, subText) {
    const el = $('table-seal-fx');
    if (!el) return;
    el.innerHTML = `
      <div class="seal-fx-main">${esc(mainText)}</div>
      ${subText ? `<div class="seal-fx-sub">${esc(subText)}</div>` : ''}
    `;
    el.classList.remove('hidden');
    if (sealTimer) clearTimeout(sealTimer);
    sealTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 1750);
  }

  // ================= RENDER: USER HEADER & LOBBY =================
  function updateTopUserBar() {
    if (!state.user) return;
    $('nav-user-avatar').textContent = state.user.avatar || '🀄';
    $('nav-user-name').textContent = state.user.nickname;
    $('nav-user-email').textContent = state.user.email;
    $('nav-user-beans').textContent = Number(state.user.beans || 0).toLocaleString();
    $('btn-relief-beans').classList.toggle('hidden', (state.user.beans || 0) >= 1000);
  }

  function renderLobby() {
    const lob = state.lobby;
    if (!lob) return;

    $('stat-online-count').textContent = lob.onlineCount;
    $('stat-room-count').textContent = lob.rooms.length;

    // Matchmaking queue state
    const inQ = lob.inQueue;
    $('queue-status-box').classList.toggle('hidden', !inQ);
    $('btn-matchmake-bots').classList.toggle('hidden', !inQ);
    $('queue-count-num').textContent = `${Math.min(4, Math.max(1, lob.queueCount))}/4`;
    $('btn-matchmake-toggle').innerHTML = inQ
      ? '<span>✕ 取消匹配队列</span>'
      : '<span>⚡ 开始快速匹配</span>';

    // Public Rooms Hall
    const roomsBox = $('rooms-list');
    if (lob.rooms.length === 0) {
      roomsBox.innerHTML = `
        <div class="empty-hall-state">
          <div style="font-size:2rem;margin-bottom:8px;">🀄</div>
          <div>大厅暂无等待中的公开包厢</div>
          <div style="font-size:0.78rem;margin-top:4px;">点击左侧「创建专属麻将房间」或开启「四人快速匹配」立即组局！</div>
        </div>
      `;
    } else {
      roomsBox.innerHTML = lob.rooms
        .map((r) => {
          const pips = [0, 1, 2, 3]
            .map((i) => `<span class="seat-pip ${i < r.playerCount ? 'filled' : ''}"></span>`)
            .join('');
          const canJoin = r.status === 'waiting' && r.playerCount < 4;
          return `
            <div class="room-row-card">
              <div>
                <div class="room-row-title">
                  <span>${esc(r.hostAvatar)} ${esc(r.name)}</span>
                  <span class="room-code-pill">#${esc(r.roomCode)}</span>
                  <span class="score-pill">底分 ${r.baseScore}豆</span>
                </div>
                <div class="room-row-sub">
                  <span>房主：${esc(r.hostName)}</span>
                  <span>席位：<span class="seat-pips">${pips}</span> ${r.playerCount}/4</span>
                  <span>状态：${r.status === 'playing' ? '🔥 对局激战中' : '🟢 等候入座'}</span>
                </div>
              </div>
              <div>
                <button type="button" class="${canJoin ? 'btn-hex-primary' : 'btn-hex-ghost'} btn-join-room" data-code="${esc(r.roomCode)}" ${!canJoin ? 'disabled' : ''}>
                  ${canJoin ? '立即入座' : r.status === 'playing' ? '牌局进行中' : '已满员'}
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      roomsBox.querySelectorAll('.btn-join-room').forEach((btn) => {
        btn.addEventListener('click', () => {
          window.MahjongAudio.playClick();
          wsSend({ type: 'join_room', roomCode: btn.dataset.code });
        });
      });
    }

    // Recent Matches Ticker
    const recentBox = $('recent-matches-list');
    if (!lob.recentMatches || lob.recentMatches.length === 0) {
      recentBox.innerHTML = `<div style="color:var(--text-muted);font-size:0.8rem;padding:10px;">虚位以待，首局雀神即将诞生...</div>`;
    } else {
      recentBox.innerHTML = lob.recentMatches
        .map(
          (m) => `
          <div class="match-record-item">
            <div>
              <strong>#${esc(m.roomCode)}</strong> · ${esc(m.winnerSummary)}
            </div>
            <div class="match-record-fan">${esc(m.fanSummary)}</div>
          </div>
        `
        )
        .join('');
    }

    // Online Users & Leaderboard
    $('directory-online').innerHTML = (lob.onlinePlayers || [])
      .map(
        (u) => `
        <div class="dir-row">
          <div class="dir-user">
            <span>${esc(u.avatar)}</span>
            <span>${esc(u.nickname)}</span>
            ${u.inRoom ? '<span class="score-pill">牌桌中</span>' : ''}
          </div>
          <div class="dir-beans">◈ ${Number(u.beans).toLocaleString()}</div>
        </div>
      `
      )
      .join('');

    $('directory-rank').innerHTML = (lob.leaderboard || [])
      .map(
        (u, idx) => `
        <div class="dir-row">
          <div class="dir-user">
            <strong style="color:var(--gold-main);width:20px;">${idx + 1}.</strong>
            <span>${esc(u.avatar)}</span>
            <span>${esc(u.nickname)}</span>
            <span style="color:var(--text-muted);font-size:0.72rem;">(${u.wins}胜)</span>
          </div>
          <div class="dir-beans">◈ ${Number(u.beans).toLocaleString()}</div>
        </div>
      `
      )
      .join('');

    renderChatLog($('lobby-chat-log'), lob.chat || []);
  }

  function renderChatLog(container, messages) {
    if (!container) return;
    container.innerHTML = messages
      .map((m) =>
        m.system
          ? `<div class="chat-item system"><span>${esc(m.avatar)} <strong>${esc(m.sender)}：</strong>${esc(m.text)}</span></div>`
          : `<div class="chat-item"><span class="chat-sender">${esc(m.avatar)} ${esc(m.sender)}:</span><span>${esc(m.text)}</span></div>`
      )
      .join('');
    container.scrollTop = container.scrollHeight;
  }

  // ================= RENDER: WAITING ROOM PAVILION =================
  function renderWaitingRoom() {
    const r = state.room;
    if (!r) return;

    $('waiting-room-title').textContent = r.name;
    $('waiting-room-badge').textContent = `房间号 #${r.roomCode}`;
    $('waiting-room-score').textContent = `底分 ${r.baseScore} 豆`;

    const inviteUrl = getInviteUrl(r.roomCode);
    $('waiting-invite-url').value = inviteUrl;

    const isHost = state.user && r.hostId === state.user.id;
    const winds = ['东', '南', '西', '北'];

    $('waiting-seats-grid').innerHTML = r.seats
      .map((s, idx) => {
        if (!s) {
          return `
            <div class="waiting-seat-card empty">
              <div class="seat-wind-medallion">${winds[idx]}</div>
              <div style="font-size:2rem;opacity:0.35;margin:10px 0;">🀄</div>
              <div style="color:var(--text-muted);font-size:0.84rem;margin-bottom:14px;">空置席位 · 等待入座</div>
              ${
                isHost
                  ? `<button type="button" class="btn-hex-ghost btn-seat-add-bot" data-seat="${idx}">+ 添加AI陪练</button>`
                  : `<span style="font-size:0.75rem;color:var(--text-muted);">可分享链接邀好友</span>`
              }
            </div>
          `;
        }
        const isSeatHost = s.userId === r.hostId;
        const canRemove = isHost && s.userId !== state.user.id;
        return `
          <div class="waiting-seat-card">
            <div class="seat-wind-medallion">${winds[idx]}</div>
            <div class="waiting-avatar">${esc(s.avatar)}</div>
            <div class="waiting-nick">
              ${esc(s.nickname)}
              ${isSeatHost ? '<span class="room-code-pill">房主</span>' : ''}
            </div>
            <div class="waiting-beans">◈ ${Number(s.beans || 0).toLocaleString()} 欢乐豆</div>
            ${
              canRemove
                ? `<button type="button" class="btn-icon-metal btn-remove-seat" data-seat="${idx}" style="font-size:0.72rem;margin-bottom:8px;">移出此席位</button>`
                : ''
            }
            <div class="ready-tag">${isSeatHost ? '👑 房主坐镇' : s.ready ? '✓ 已准备' : '… 未准备'}</div>
          </div>
        `;
      })
      .join('');

    $('waiting-seats-grid').querySelectorAll('.btn-seat-add-bot').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.MahjongAudio.playClick();
        wsSend({ type: 'room_add_bot', seat: Number(btn.dataset.seat) });
      });
    });

    $('waiting-seats-grid').querySelectorAll('.btn-remove-seat').forEach((btn) => {
      btn.addEventListener('click', () => {
        wsSend({ type: 'room_remove_seat', seat: Number(btn.dataset.seat) });
      });
    });

    const mySeat = r.seats[r.viewerSeat];
    const filledCount = r.seats.filter(Boolean).length;
    $('btn-fill-all-bots').classList.toggle('hidden', !isHost || filledCount >= 4);
    $('btn-start-match').classList.toggle('hidden', !isHost);
    $('btn-start-match').innerHTML = `<span>🀄 开始牌局 (${filledCount}/4) · 开启海克斯选牌</span>`;

    const readyBtn = $('btn-toggle-ready');
    if (!isHost && mySeat) {
      readyBtn.classList.remove('hidden');
      readyBtn.textContent = mySeat.ready ? '取消准备' : '准备就绪';
    } else {
      readyBtn.classList.add('hidden');
    }

    renderChatLog($('waiting-chat-log'), r.chat || []);
  }

  // ================= RENDER: 4-PLAYER MAHJONG TABLE =================
  function renderGameArena() {
    const r = state.room;
    const m = r?.match;
    if (!m) return;

    $('game-room-code').textContent = `#${m.roomCode}`;
    $('game-base-score').textContent = `${m.baseScore}豆`;

    // Turn Direction & Polarity Reversal Visuals
    const isRev = m.turnDir === -1;
    const dirPlaque = $('hud-turn-direction');
    dirPlaque.classList.toggle('reversed', isRev);
    dirPlaque.innerHTML = isRev
      ? '<span class="dir-icon">↺</span><span class="dir-text">☯ 两极反转 · 逆时针行牌</span>'
      : '<span class="dir-icon">↻</span><span class="dir-text">顺时针行牌</span>';

    const compass = $('center-compass');
    compass.classList.toggle('reversed', isRev);
    $('compass-wall-count').textContent = m.wallCount;
    $('compass-dir-tag').textContent = isRev ? '逆时针 ↺' : '顺时针 ↻';
    state.countdownEndAt = Date.now() + (m.deadlineMs || 0);
    updateCountdownDisplay();

    const viewerSeat = m.viewerSeat >= 0 ? m.viewerSeat : 0;

    // Map seats relative to viewerSeat: 0=Bottom(Self), 1=Right, 2=Top, 3=Left
    for (let rel = 0; rel < 4; rel++) {
      const absSeat = (viewerSeat + rel) % 4;
      const pl = m.players[absSeat];
      const windEl = $(`compass-wind-${rel}`);
      if (windEl) {
        windEl.textContent = pl.wind;
        windEl.classList.toggle('active', m.currentTurn === absSeat && m.phase === 'PLAYING');
      }
      renderDiscardRiver(rel, pl, m.lastDiscard);
      if (rel > 0) {
        renderOpponentZone(rel, pl, m.currentTurn === absSeat && m.phase === 'PLAYING');
      }
    }

    // Render Self Bottom Zone
    const me = m.players[viewerSeat];
    renderSelfZone(me, m);

    // QQ Mahjong Style Center Big Latest Discard Callout
    renderCenterDiscardCallout(m);

    // Overlays:
    // 1. Hex Draft Overlay
    renderHexDraftOverlay(me, m);

    // 2. Skill Counterplay (【无懈可击】) Banner
    renderCounterOverlay(m);

    // 3. Skill SubPrompt (观星占卜 / 五谷丰登)
    renderSkillSubPromptOverlay(me, m);

    // 4. Settlement Modal
    renderSettlementOverlay(m);

    // 5. Battle logs
    renderBattleLogs();
  }

  function renderCenterDiscardCallout(m) {
    const el = $('center-discard-callout');
    if (!el) return;
    const ld = m.lastDiscard;
    const show =
      ld &&
      !ld.claimed &&
      m.phase === 'PLAYING' &&
      (m.subPhase === 'CLAIM_WINDOW' || Date.now() < state.lastDiscardFlashUntil);

    if (!show) {
      el.classList.add('hidden');
      return;
    }

    const who = m.players[ld.seat];
    el.innerHTML = `
      <div class="callout-who">${esc(who?.wind || '')}·${esc(who?.nickname || '')}</div>
      <div class="mj-tile sm ${ld.silenced ? 'silenced-discard' : ''}">
        ${window.TilesUI.getTileSVG(ld.tile.code)}
      </div>
      <div class="callout-name">${esc(ld.tile.name)}${ld.silenced ? ' · 禁鸣' : ''}</div>
    `;
    el.classList.remove('hidden');

    if (m.subPhase !== 'CLAIM_WINDOW') {
      const remain = state.lastDiscardFlashUntil - Date.now();
      if (remain > 0) {
        setTimeout(() => {
          if (state.room?.match?.subPhase !== 'CLAIM_WINDOW' && Date.now() >= state.lastDiscardFlashUntil) {
            el.classList.add('hidden');
          }
        }, remain + 50);
      }
    }
  }

  function renderDiscardRiver(rel, pl, lastDiscard) {
    const box = $(`river-rel-${rel}`);
    if (!box) return;
    const raw = pl.discards || [];
    if (raw.length === 0) {
      box.innerHTML = '';
      return;
    }

    // Step 1: Stack consecutive identical unclaimed discards (except keep latest table discard distinct on top)
    const grouped = [];
    for (const d of raw) {
      const isTableLatest = Boolean(lastDiscard && lastDiscard.discardUid === d.discardUid && !d.claimed);
      const prev = grouped[grouped.length - 1];
      if (
        prev &&
        !prev.claimed &&
        !d.claimed &&
        !prev.isLatest &&
        !isTableLatest &&
        prev.tile.code === d.tile.code &&
        prev.count < 4
      ) {
        prev.count += 1;
        prev.silenced = prev.silenced || d.silenced;
      } else {
        grouped.push({
          discardUid: d.discardUid,
          tile: d.tile,
          silenced: d.silenced,
          claimed: d.claimed,
          isLatest: isTableLatest,
          count: 1
        });
      }
    }

    // Step 2: Cap visible river slots via 3D physical pile stacking when table tiles get crowded!
    const isPortraitMob = window.innerWidth <= 768 && window.innerHeight >= window.innerWidth;
    const isLandscapeMob = window.innerWidth <= 960 && window.innerHeight <= 540;
    const isSideRiver = rel === 1 || rel === 3;
    const maxSlots = isPortraitMob
      ? (isSideRiver ? 6 : 8)
      : isLandscapeMob
        ? (isSideRiver ? 6 : 10)
        : 14;

    let displayItems = grouped;
    if (grouped.length > maxSlots) {
      const keepTailCount = maxSlots - 1;
      const foldedSlice = grouped.slice(0, grouped.length - keepTailCount);
      const foldedTotalTiles = foldedSlice.reduce((sum, item) => sum + item.count, 0);
      const topFolded = foldedSlice[foldedSlice.length - 1];
      const foldedPile = {
        isFoldedPile: true,
        tile: topFolded.tile,
        count: foldedTotalTiles,
        claimed: false,
        isLatest: false,
        silenced: false
      };
      displayItems = [foldedPile, ...grouped.slice(grouped.length - keepTailCount)];
    }

    box.innerHTML = displayItems
      .map((item) => {
        const stackDepth = item.isFoldedPile ? 3 : Math.min(3, item.count);
        const classes = [
          'mj-tile',
          'xs',
          stackDepth >= 2 ? `river-stack-d${stackDepth}` : '',
          item.isFoldedPile ? 'folded-river-pile' : '',
          item.isLatest ? 'latest-discard' : '',
          item.silenced ? 'silenced-discard' : '',
          item.claimed ? 'claimed-ghost' : ''
        ]
          .filter(Boolean)
          .join(' ');

        const badgeHtml = item.isFoldedPile
          ? `<span class="river-stack-badge pile-badge">叠${item.count}</span>`
          : item.count > 1
            ? `<span class="river-stack-badge">×${item.count}</span>`
            : '';

        const titleText = item.isFoldedPile
          ? `早期已堆叠 ${item.count} 张弃牌（点击查看四家完整牌河）`
          : `${item.tile.name}${item.count > 1 ? ` ×${item.count}` : ''}（点击查看完整牌河）`;

        return `
          <div class="${classes}" title="${esc(titleText)}">
            ${badgeHtml}
            ${window.TilesUI.getTileSVG(item.tile.code)}
          </div>
        `;
      })
      .join('');
  }

  function openDiscardHistoryModal() {
    const m = state.room?.match;
    if (!m) return;
    const overlay = $('overlay-skill-caster');
    const box = $('skill-caster-box');
    box.innerHTML = `
      <div class="modal-head">
        <div>
          <h3>🀄 四家完整牌河明细（按出牌先后排列）</h3>
          <p class="modal-sub">半透明牌代表已被吃/碰/杠/拾走，高亮边框为全场最新弃牌</p>
        </div>
        <button type="button" class="btn-close-x" id="btn-close-river-history">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${m.players
          .map((pl) => {
            const list = pl.discards || [];
            return `
              <div style="padding:10px 12px;border-radius:10px;background:rgba(5,11,17,0.75);border:1px solid rgba(223,177,91,0.2);">
                <div style="font-size:0.82rem;font-weight:700;color:var(--gold-light);margin-bottom:8px;">
                  ${esc(pl.avatar)} ${esc(pl.wind)}家 · ${esc(pl.nickname)}（共弃 ${list.length} 张）
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:4px;">
                  ${
                    list.length === 0
                      ? '<span style="font-size:0.76rem;color:var(--text-muted);">暂无弃牌</span>'
                      : list
                          .map((d) => {
                            const isLatest =
                              m.lastDiscard && m.lastDiscard.discardUid === d.discardUid && !d.claimed;
                            return `
                              <div class="mj-tile xs ${isLatest ? 'latest-discard' : ''} ${d.claimed ? 'claimed-ghost' : ''}" title="${esc(d.tile.name)}">
                                ${window.TilesUI.getTileSVG(d.tile.code)}
                              </div>
                            `;
                          })
                          .join('')
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
    overlay.classList.remove('hidden');
    $('btn-close-river-history').onclick = () => overlay.classList.add('hidden');
  }

  function renderMeldGroupsHTML(melds) {
    if (!melds || melds.length === 0) return '';
    return melds
      .map((meld) => {
        const tilesHtml = meld.tiles
          .map((t) =>
            t.hidden
              ? `<div class="mj-tile-back"></div>`
              : `<div class="mj-tile sm" title="${esc(t.name)}">${window.TilesUI.getTileSVG(t.code)}</div>`
          )
          .join('');
        const tag =
          meld.type === 'gang' ? '<span class="meld-tag">杠</span>' : meld.type === 'angang' ? '<span class="meld-tag">暗杠</span>' : '';
        return `<div class="meld-group meld-${esc(meld.type)}">${tag}${tilesHtml}</div>`;
      })
      .join('');
  }

  function renderBuffBadgesHTML(buffs) {
    if (!buffs) return '';
    const list = [];
    if (buffs.fortuneTurns > 0) list.push(`<span class="buff-chip">👑鸿运×${buffs.fortuneTurns}</span>`);
    if (buffs.silenceNextDiscard) list.push(`<span class="buff-chip">🔒禁鸣蓄力</span>`);
    if (buffs.eastWindTurnBonus) list.push(`<span class="buff-chip">🌪️东风+1番</span>`);
    if (buffs.swapShield) list.push(`<span class="buff-chip">🛡️天命护体</span>`);
    return list.length ? `<div class="buff-badges-row">${list.join('')}</div>` : '';
  }

  function renderOpponentZone(rel, pl, isTurn) {
    const zone = $(`seat-rel-${rel}`);
    if (!zone) return;

    const pips = [0, 1, 2]
      .map((i) => {
        const sk = pl.skills && pl.skills[i];
        const used = sk ? sk.used : i >= pl.skillsCount;
        return `<span class="hex-pip ${used ? 'used' : ''}" title="${used ? '已发动' : '未发动海克斯'}"></span>`;
      })
      .join('');

    const plaqueHtml = `
      <div class="opp-plaque ${isTurn ? 'active-turn' : ''}">
        <div class="opp-avatar">
          <span>${esc(pl.avatar)}</span>
          <span class="opp-wind-tag">${esc(pl.wind)}</span>
        </div>
        <div class="opp-meta">
          <div class="opp-name">${esc(pl.nickname)}</div>
          <div class="opp-sub-stats">
            <span class="opp-beans">◈ ${Number(pl.beans || 0).toLocaleString()}</span>
            <span class="opp-hand-count-pill" title="暗牌张数">🀫 ${pl.handCount}张</span>
          </div>
          <div class="opp-hex-pips" title="海克斯技能剩余 ${pl.unusedSkillsCount}/3">
            ${pips}
            <span style="font-size:0.65rem;color:var(--cyan-light);margin-left:3px;">⚡${pl.unusedSkillsCount}/3</span>
          </div>
          ${renderBuffBadgesHTML(pl.buffs)}
        </div>
      </div>
    `;

    const isSide = rel === 1 || rel === 3;
    let concealedHtml = '';
    const isRevealed = Boolean(pl.hand && Array.isArray(pl.hand));
    if (isRevealed) {
      concealedHtml = pl.hand
        .map((t) => `<div class="mj-tile xs">${window.TilesUI.getTileSVG(t.code)}</div>`)
        .join('');
    } else {
      concealedHtml = new Array(pl.handCount)
        .fill(`<div class="mj-tile-back ${isSide ? 'side' : ''}"></div>`)
        .join('');
    }

    const meldsHtml = renderMeldGroupsHTML(pl.melds);

    if (isSide) {
      zone.innerHTML = `
        ${plaqueHtml}
        <div class="opp-side-stack">
          ${meldsHtml ? `<div class="opp-melds-wrap">${meldsHtml}</div>` : ''}
          <div class="opp-side-backs ${isRevealed ? 'revealed' : 'concealed-only'}">${concealedHtml}</div>
        </div>
      `;
    } else {
      zone.innerHTML = `
        ${plaqueHtml}
        <div class="opp-tiles-row">
          ${meldsHtml ? `<div class="opp-melds-wrap">${meldsHtml}</div>` : ''}
          <div class="opp-top-backs ${isRevealed ? 'revealed' : 'concealed-only'}">${concealedHtml}</div>
        </div>
      `;
    }
  }

  function renderSelfZone(me, m) {
    const isMyTurn = m.phase === 'PLAYING' && m.subPhase === 'TURN_ACTION' && m.currentTurn === me.seat;

    // 1. Self Player Plaque
    const plaque = $('self-player-plaque');
    plaque.className = `self-player-plaque ${isMyTurn ? 'my-turn' : ''}`;
    plaque.innerHTML = `
      <div class="opp-avatar">
        <span>${esc(me.avatar)}</span>
        <span class="opp-wind-tag">${esc(me.wind)}</span>
      </div>
      <div class="opp-meta">
        <div class="opp-name">${esc(me.nickname)} ${isMyTurn ? '<span style="color:#fbbf24;">(你的回合)</span>' : ''}</div>
        <div class="opp-beans">◈ ${Number(me.beans || 0).toLocaleString()} 欢乐豆</div>
        ${renderBuffBadgesHTML(me.buffs)}
      </div>
    `;

    // 2. 3 Hex Skill Cards Dock
    const dock = $('self-hex-dock');
    dock.innerHTML = (me.skills || [])
      .map((inst) => {
        const meta = state.skillMap.get(inst.cardId);
        if (!meta) return '';
        const canCastNow =
          !inst.used &&
          !meta.isReactiveCounter &&
          isMyTurn &&
          !(meta.id === 'hand_swap' && m.wallCount < 44) &&
          !(meta.id === 'four_wind_carousel' && m.wallCount < 40);

        const color =
          meta.tier === 'prismatic' ? '#f0abfc' : meta.tier === 'gold' ? '#facc15' : '#cbd5e1';

        return `
          <button type="button"
            class="hex-mini-card tier-${meta.tier} ${inst.used ? 'used' : ''} ${canCastNow ? 'castable' : ''}"
            data-instance-id="${esc(inst.instanceId)}"
            data-skill-id="${esc(meta.id)}">
            <div class="hex-mini-icon" style="color:${color}">
              ${window.TilesUI.getHexIconSVG(meta.icon)}
            </div>
            <div>
              <div class="hex-mini-title">${esc(meta.name)}</div>
              <div class="hex-mini-sub">${
                inst.used
                  ? '已发动'
                  : meta.isReactiveCounter
                    ? '被动响应反制'
                    : canCastNow
                      ? '⚡ 点击施放'
                      : '点击查看详情'
              }</div>
            </div>
          </button>
        `;
      })
      .join('');

    dock.querySelectorAll('.hex-mini-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.MahjongAudio.playClick();
        openSkillCasterModal(btn.dataset.instanceId, btn.dataset.skillId);
      });
    });

    // 3. Ting Waits Helper Bar
    state.currentTingHints = m.selfActions?.tingHints || {};
    state.isMyTurnActive = isMyTurn;
    updateTingBarAndDiscardCTA(me, m);

    // 4. Action Orbs (胡 / 杠 / 碰 / 吃 / 过)
    renderActionOrbs(m);

    // 5. Self Melds + Dou-Dizhu / QQ-Mahjong Stacked Hand Tiles
    $('self-melds-area').innerHTML = renderMeldGroupsHTML(me.melds);

    const handTiles = me.hand || [];
    if (!handTiles.some((t) => t.id === state.selectedTileId)) {
      state.selectedTileId = null;
    }

    // Put drawn tile on far right if active turn
    const regularTiles = [];
    let drawnTile = null;
    for (const t of handTiles) {
      if (isMyTurn && me.lastDrawnTileId === t.id && !drawnTile) {
        drawnTile = t;
      } else {
        regularTiles.push(t);
      }
    }
    const orderedHand = drawnTile ? [...regularTiles, drawnTile] : regularTiles;
    const tingHints = state.currentTingHints;

    const handArea = $('self-hand-area');
    handArea.innerHTML = orderedHand
      .map((t, idx) => {
        const isSelected = state.selectedTileId === t.id;
        const isDrawnGap = drawnTile && t.id === drawnTile.id && regularTiles.length > 0;
        const hasTingTip = isMyTurn && Boolean(tingHints[t.code]);
        return `
          <div class="mj-tile ${isMyTurn ? 'interactive' : ''} ${isSelected ? 'selected' : ''} ${isDrawnGap ? 'drawn-gap' : ''}"
               style="--stack-z:${idx + 1};"
               data-tile-id="${t.id}"
               data-tile-code="${esc(t.code)}"
               data-tile-name="${esc(t.name)}"
               title="${esc(t.name)}${hasTingTip ? '（打出此牌即可听牌）' : ''}">
            ${window.TilesUI.getTileCornerPipHTML(t.code)}
            ${hasTingTip ? '<span class="ting-tip-badge">听</span>' : ''}
            <span class="swipe-release-badge">松手出牌</span>
            ${window.TilesUI.getTileSVG(t.code)}
          </div>
        `;
      })
      .join('');

    updateTingBarAndDiscardCTA(me, m);
    requestAnimationFrame(applyHandDynamicOverlap);
  }

  function updateTingBarAndDiscardCTA(me, m) {
    const isMyTurn = state.isMyTurnActive;
    const tingHints = state.currentTingHints || {};
    const handTiles = me?.hand || [];
    const selectedObj = handTiles.find((t) => t.id === state.selectedTileId);

    // Update Discard Button Text & Visibility
    const discardBtn = $('btn-confirm-discard');
    if (discardBtn) {
      if (isMyTurn && selectedObj) {
        discardBtn.textContent = `出牌 · ${selectedObj.name}`;
        discardBtn.classList.remove('hidden');
      } else {
        discardBtn.classList.add('hidden');
      }
    }

    // Update Ting Waits Helper Bar
    const tingBar = $('ting-helper-bar');
    if (!tingBar) return;
    let waitsToShow = m?.myTingWaits || [];
    if (isMyTurn && selectedObj && tingHints[selectedObj.code]) {
      waitsToShow = tingHints[selectedObj.code];
    }

    if (waitsToShow.length > 0) {
      tingBar.classList.remove('hidden');
      tingBar.innerHTML = `
        <strong>🀄 听：</strong>
        <div class="ting-waits-tiles">
          ${waitsToShow
            .slice(0, 10)
            .map((code) => `<div class="mj-tile xs">${window.TilesUI.getTileSVG(code)}</div>`)
            .join('')}
          ${waitsToShow.length > 10 ? `<span>等${waitsToShow.length}种</span>` : ''}
        </div>
      `;
    } else {
      tingBar.classList.add('hidden');
    }
  }

  /**
   * Dou-Dizhu / QQ-Mahjong Mobile Dynamic Single-Row Overlapping Stack:
   * Keeps tiles large & thumb-friendly while overlapping smoothly when 10~14 tiles exceed screen width,
   * and spreading back out naturally as the player Chi/Peng/Gangs!
   */
  function applyHandDynamicOverlap() {
    const handArea = $('self-hand-area');
    if (!handArea) return;
    const tiles = Array.from(handArea.querySelectorAll('.mj-tile'));
    if (tiles.length <= 1) {
      handArea.classList.remove('is-overlapped');
      handArea.style.setProperty('--tile-overlap', '4px');
      return;
    }

    const rackRow = handArea.parentElement;
    const meldsEl = $('self-melds-area');
    const isStackedColumn = rackRow && getComputedStyle(rackRow).flexDirection === 'column';
    const meldsWidth =
      !isStackedColumn && meldsEl && meldsEl.children.length > 0 ? meldsEl.offsetWidth + 12 : 0;
    const availW = Math.max(240, (rackRow ? rackRow.clientWidth : window.innerWidth) - meldsWidth - 10);

    const tileW = tiles[0].offsetWidth || 46;
    const hasDrawnGap = tiles.some((el) => el.classList.contains('drawn-gap'));
    const hasSelected = tiles.some((el) => el.classList.contains('selected'));
    const extraSpace = (hasDrawnGap ? 8 : 0) + (hasSelected ? 12 : 0);

    const naturalGap = window.innerWidth <= 768 ? 2 : 4;
    const naturalTotal = tiles.length * tileW + (tiles.length - 1) * naturalGap + extraSpace;

    if (naturalTotal <= availW) {
      handArea.classList.remove('is-overlapped');
      handArea.style.setProperty('--tile-overlap', `${naturalGap}px`);
    } else {
      const step = (availW - tileW - extraSpace) / (tiles.length - 1);
      const overlap = Math.max(-Math.round(tileW * 0.54), Math.floor(step - tileW));
      handArea.classList.add('is-overlapped');
      handArea.style.setProperty('--tile-overlap', `${overlap}px`);
    }
  }

  function selectHandTileInPlace(tileId) {
    state.selectedTileId = tileId;
    const handArea = $('self-hand-area');
    if (handArea) {
      handArea.querySelectorAll('.mj-tile').forEach((el) => {
        el.classList.toggle('selected', Number(el.dataset.tileId) === tileId);
      });
    }
    const m = state.room?.match;
    const me = m ? m.players[m.viewerSeat] : null;
    if (me && m) updateTingBarAndDiscardCTA(me, m);
    applyHandDynamicOverlap();
  }

  /**
   * Unified Mobile Touch & Mouse Gesture Engine on #self-hand-area:
   * 1. Horizontal thumb slide / scrub smoothly previews & selects tiles (斗地主滑动选牌)
   * 2. Swipe / drag upward >= 28px releases to discard immediately (QQ麻将上滑出牌)
   * 3. Tap once to select & expand, tap selected tile again to discard (双击/连点出牌)
   */
  function bindHandTouchGestures() {
    const handArea = $('self-hand-area');
    if (!handArea) return;

    let gesture = null;

    handArea.addEventListener('pointerdown', (e) => {
      if (!state.isMyTurnActive) return;
      const tileEl = e.target.closest('.mj-tile.interactive');
      if (!tileEl) return;

      e.preventDefault();
      try {
        handArea.setPointerCapture(e.pointerId);
      } catch (_) {}

      const tid = Number(tileEl.dataset.tileId);
      const wasAlreadySelected = state.selectedTileId === tid;

      gesture = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        rectMidY: tileEl.getBoundingClientRect().top + tileEl.offsetHeight * 0.55,
        startTileId: tid,
        activeTileId: tid,
        wasAlreadySelected,
        didScrub: false,
        isPullingUp: false
      };

      if (!wasAlreadySelected) {
        window.MahjongAudio.playClick();
        selectHandTileInPlace(tid);
      }
    });

    handArea.addEventListener('pointermove', (e) => {
      if (!gesture || e.pointerId !== gesture.pointerId || !state.isMyTurnActive) return;
      const dx = e.clientX - gesture.startX;
      const dy = e.clientY - gesture.startY;

      // Check Upward Swipe-to-Discard Threshold (QQ麻将上滑出牌)
      if (dy < -26 && Math.abs(dy) > Math.abs(dx) * 0.75) {
        if (!gesture.isPullingUp) {
          gesture.isPullingUp = true;
          handArea.querySelectorAll('.mj-tile').forEach((el) => {
            el.classList.toggle('pulling-discard', Number(el.dataset.tileId) === gesture.activeTileId);
          });
        }
        return;
      }

      if (gesture.isPullingUp) {
        gesture.isPullingUp = false;
        handArea.querySelectorAll('.mj-tile.pulling-discard').forEach((el) => {
          el.classList.remove('pulling-discard');
        });
      }

      // Horizontal Scrub Across Stacked Tiles (斗地主滑动选牌)
      if (Math.abs(dx) > 8) {
        // Temporarily hide pointer-capture distortion by hit-testing against tile bounding boxes!
        const tiles = Array.from(handArea.querySelectorAll('.mj-tile.interactive'));
        let hitTile = null;
        // Iterate from rightmost (highest z-index in stack!) to leftmost
        for (let i = tiles.length - 1; i >= 0; i--) {
          const r = tiles[i].getBoundingClientRect();
          if (e.clientX >= r.left && e.clientX <= r.right) {
            hitTile = tiles[i];
            break;
          }
        }
        if (hitTile) {
          const hitId = Number(hitTile.dataset.tileId);
          if (hitId !== gesture.activeTileId) {
            gesture.didScrub = true;
            gesture.activeTileId = hitId;
            window.MahjongAudio.playClick();
            selectHandTileInPlace(hitId);
          }
        }
      }
    });

    function finishGesture(e, cancelled) {
      if (!gesture || e.pointerId !== gesture.pointerId) return;
      const g = gesture;
      gesture = null;

      handArea.querySelectorAll('.mj-tile.pulling-discard').forEach((el) => {
        el.classList.remove('pulling-discard');
      });

      if (cancelled || !state.isMyTurnActive) return;

      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;

      // 1. Released while pulling upward -> Instant Discard!
      if (g.isPullingUp || (dy < -28 && Math.abs(dy) > Math.abs(dx) * 0.75)) {
        wsSend({ type: 'discard', tileId: g.activeTileId });
        state.selectedTileId = null;
        return;
      }

      // 2. Clean second tap on the already-selected tile -> Instant Discard!
      if (!g.didScrub && g.wasAlreadySelected && Math.hypot(dx, dy) < 14) {
        wsSend({ type: 'discard', tileId: g.startTileId });
        state.selectedTileId = null;
      }
    }

    handArea.addEventListener('pointerup', (e) => finishGesture(e, false));
    handArea.addEventListener('pointercancel', (e) => finishGesture(e, true));
  }

  function renderActionOrbs(m) {
    const bar = $('mahjong-action-bar');
    const buttons = [];

    // Case A: Self Turn Actions (自摸胡 / 暗杠 / 补杠)
    if (m.selfActions) {
      if (m.selfActions.canSelfHu) {
        buttons.push(`<button type="button" class="action-orb orb-hu" data-act="self_hu">胡</button>`);
      }
      for (const code of m.selfActions.concealedGangs || []) {
        buttons.push(
          `<button type="button" class="action-orb orb-gang" data-act="angang" data-code="${esc(code)}" title="暗杠 ${code}">杠</button>`
        );
      }
      for (const code of m.selfActions.addedGangs || []) {
        buttons.push(
          `<button type="button" class="action-orb orb-gang" data-act="addgang" data-code="${esc(code)}" title="补杠 ${code}">杠</button>`
        );
      }
    }

    // Case B: Claim Window on Opponent Discard (点炮胡 / 明杠 / 碰 / 吃 / 过)
    if (m.claimPrompt) {
      if (m.claimPrompt.canHu) {
        buttons.push(`<button type="button" class="action-orb orb-hu" data-act="claim_hu">胡</button>`);
      }
      if (m.claimPrompt.canGang) {
        buttons.push(`<button type="button" class="action-orb orb-gang" data-act="claim_gang">杠</button>`);
      }
      if (m.claimPrompt.canPeng) {
        buttons.push(`<button type="button" class="action-orb orb-peng" data-act="claim_peng">碰</button>`);
      }
      if (m.claimPrompt.chiCombos && m.claimPrompt.chiCombos.length > 0) {
        buttons.push(`<button type="button" class="action-orb orb-chi" data-act="claim_chi">吃</button>`);
      }
      buttons.push(`<button type="button" class="action-orb orb-pass" data-act="claim_pass">过</button>`);
    }

    // Case C: Robbing the Kong (抢杠胡!)
    if (m.robbingKongPrompt) {
      buttons.push(`<button type="button" class="action-orb orb-hu" data-act="rk_hu" title="抢杠胡！">胡</button>`);
      buttons.push(`<button type="button" class="action-orb orb-pass" data-act="rk_pass">过</button>`);
    }

    if (buttons.length === 0) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    bar.classList.remove('hidden');
    bar.innerHTML = buttons.join('');

    bar.querySelectorAll('.action-orb').forEach((orb) => {
      orb.addEventListener('click', () => {
        window.MahjongAudio.playClick();
        const act = orb.dataset.act;
        if (act === 'self_hu') wsSend({ type: 'self_hu' });
        else if (act === 'angang') wsSend({ type: 'concealed_gang', code: orb.dataset.code });
        else if (act === 'addgang') wsSend({ type: 'added_gang', code: orb.dataset.code });
        else if (act === 'claim_hu') wsSend({ type: 'claim', action: 'hu' });
        else if (act === 'claim_gang') wsSend({ type: 'claim', action: 'gang' });
        else if (act === 'claim_peng') wsSend({ type: 'claim', action: 'peng' });
        else if (act === 'claim_pass') wsSend({ type: 'claim', action: 'pass' });
        else if (act === 'claim_chi') handleChiClick(m.claimPrompt);
        else if (act === 'rk_hu') wsSend({ type: 'robbing_kong', action: 'hu' });
        else if (act === 'rk_pass') wsSend({ type: 'robbing_kong', action: 'pass' });
      });
    });
  }

  function handleChiClick(claimPrompt) {
    const combos = claimPrompt.chiCombos || [];
    if (combos.length === 1) {
      wsSend({
        type: 'claim',
        action: 'chi',
        extra: { tileIds: [combos[0][0].id, combos[0][1].id] }
      });
      return;
    }
    // Multiple Chi combinations: show sleek chooser in overlay-skill-caster
    const box = $('skill-caster-box');
    const overlay = $('overlay-skill-caster');
    box.innerHTML = `
      <div class="modal-head">
        <h3>🀄 选择吃牌组合（目标牌：${esc(claimPrompt.tile.name)}）</h3>
        <button type="button" class="btn-close-x" id="btn-close-chi-modal">✕</button>
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;justify-content:center;padding:12px 0;">
        ${combos
          .map(
            (pair, idx) => `
            <button type="button" class="obsidian-card btn-pick-chi-combo" data-idx="${idx}" style="padding:12px 16px;display:flex;gap:6px;align-items:center;">
              <div class="mj-tile sm">${window.TilesUI.getTileSVG(pair[0].code)}</div>
              <div class="mj-tile sm" style="outline:2px solid var(--gold-main);">${window.TilesUI.getTileSVG(claimPrompt.tile.code)}</div>
              <div class="mj-tile sm">${window.TilesUI.getTileSVG(pair[1].code)}</div>
            </button>
          `
          )
          .join('')}
      </div>
    `;
    overlay.classList.remove('hidden');
    $('btn-close-chi-modal').onclick = () => overlay.classList.add('hidden');
    box.querySelectorAll('.btn-pick-chi-combo').forEach((b) => {
      b.addEventListener('click', () => {
        const pair = combos[Number(b.dataset.idx)];
        overlay.classList.add('hidden');
        wsSend({
          type: 'claim',
          action: 'chi',
          extra: { tileIds: [pair[0].id, pair[1].id] }
        });
      });
    });
  }

  // ================= OVERLAYS: HEX DRAFT, COUNTERPLAY, SKILL CASTER, SETTLEMENT =================
  function renderHexDraftOverlay(me, m) {
    const overlay = $('overlay-hex-draft');
    if (m.phase !== 'HEX_DRAFT') {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');

    const roundNames = ['第 1 / 3 轮 · 白银海克斯', '第 2 / 3 轮 · 黄金海克斯', '第 3 / 3 轮 · 棱彩海克斯'];
    $('draft-round-title').textContent =
      me.draftStep < 3 ? `海克斯赋能 · ${roundNames[me.draftStep]}` : '海克斯三卡构筑完毕';

    const row = $('draft-cards-row');
    const waitHint = $('draft-waiting-hint');

    if (me.draftStep >= 3 || !me.currentDraftChoices) {
      row.innerHTML = (me.skills || [])
        .map((inst) => {
          const sk = state.skillMap.get(inst.cardId);
          return sk
            ? window.TilesUI.renderFullHexCardHTML(sk, {
                ctaHtml: `<div class="ready-tag" style="text-align:center;">✓ 已收入本局手牌</div>`
              })
            : '';
        })
        .join('');
      waitHint.classList.remove('hidden');
      return;
    }

    waitHint.classList.add('hidden');
    row.innerHTML = me.currentDraftChoices
      .map((id) => {
        const sk = state.skillMap.get(id);
        if (!sk) return '';
        return window.TilesUI.renderFullHexCardHTML(sk, {
          selectable: true,
          ctaHtml: `<button type="button" class="btn-hex-primary btn-block">选择【${esc(sk.name)}】</button>`
        });
      })
      .join('');

    row.querySelectorAll('.hex-full-card.selectable').forEach((cardEl) => {
      cardEl.addEventListener('click', () => {
        window.MahjongAudio.playHexSkill();
        wsSend({ type: 'hex_pick', cardId: cardEl.dataset.skillId });
      });
    });
  }

  function renderCounterOverlay(m) {
    const overlay = $('overlay-skill-counter');
    const cp = m.counterPrompt;
    if (!cp) {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');

    const chainLen = cp.counterChain?.length || 0;
    let desc = `雀士【${cp.casterName}】发动了海克斯技能【${cp.skillName}】${
      cp.targetName ? `（目标：${cp.targetName}）` : ''
    }！`;
    if (chainLen > 0) {
      const last = cp.counterChain[chainLen - 1];
      desc +=
        chainLen % 2 === 1
          ? ` — 【${last.nickname}】已打出【无懈可击】（可继续反无懈）！`
          : ` — 【${last.nickname}】已反制上一张无懈可击，原技能即将生效！`;
    }
    $('counter-alert-desc').textContent = desc;

    const actions = $('counter-actions-row');
    if (cp.canCounter) {
      actions.innerHTML = `
        <button type="button" id="btn-do-nullify" class="btn-hex-cyan">🛡️ 发动【无懈可击】反制！</button>
        <button type="button" id="btn-pass-nullify" class="btn-hex-ghost">放弃反制</button>
      `;
      $('btn-do-nullify').onclick = () => {
        window.MahjongAudio.playHexSkill();
        wsSend({ type: 'skill_counter', decision: 'nullify' });
      };
      $('btn-pass-nullify').onclick = () => {
        wsSend({ type: 'skill_counter', decision: 'pass' });
      };
    } else {
      actions.innerHTML = `<span style="font-size:0.84rem;color:var(--text-secondary);">等待持有【无懈可击】的雀士响应中...</span>`;
    }
  }

  function openSkillCasterModal(instanceId, skillId) {
    const m = state.room?.match;
    if (!m) return;
    const me = m.players[m.viewerSeat];
    const inst = (me.skills || []).find((s) => s.instanceId === instanceId);
    const meta = state.skillMap.get(skillId);
    if (!inst || !meta) return;

    const isMyTurn = m.phase === 'PLAYING' && m.subPhase === 'TURN_ACTION' && m.currentTurn === me.seat;
    const canCast = !inst.used && !meta.isReactiveCounter && isMyTurn;

    const overlay = $('overlay-skill-caster');
    const box = $('skill-caster-box');

    let configHtml = '';
    if (!canCast) {
      const reason = inst.used
        ? '此海克斯技能牌本局已经发动过了（每张限用1次）。'
        : meta.isReactiveCounter
          ? '【无懈可击】属于被动反制牌：当其他玩家施放海克斯技能时，系统将自动弹出响应按钮供你一键反制！'
          : '请在轮到你自己的回合（摸牌后、出牌前）点击施放此技能。';
      configHtml = `<div class="caster-section"><div class="chat-item system">${esc(reason)}</div></div>`;
    } else {
      configHtml = buildSkillInteractiveInputsHTML(meta, me, m);
    }

    box.innerHTML = `
      <div class="modal-head">
        <h3>⚡ 海克斯技能详情与施放</h3>
        <button type="button" class="btn-close-x" id="btn-close-skill-caster">✕</button>
      </div>
      ${window.TilesUI.renderFullHexCardHTML(meta)}
      ${configHtml}
    `;

    overlay.classList.remove('hidden');
    $('btn-close-skill-caster').onclick = () => overlay.classList.add('hidden');

    if (canCast) {
      bindSkillInteractiveForm(box, overlay, inst, meta, me, m);
    }
  }

  function buildSkillInteractiveInputsHTML(meta, me, m) {
    const opponents = m.players.filter((p) => p.seat !== me.seat);

    switch (meta.targetType) {
      case 'none':
        return `
          <div class="caster-section" style="text-align:right;">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">⚡ 立即发动【${esc(meta.name)}】</button>
          </div>
        `;

      case 'any_player':
        return `
          <div class="caster-section">
            <div class="caster-section-title">1. 选择【两极反转】数牌镜像的目标（同时牌桌顺/逆时针立即翻转）：</div>
            <div class="target-players-grid" id="caster-target-grid">
              ${m.players
                .map(
                  (p, i) => `
                  <button type="button" class="target-player-btn ${i === 0 ? 'selected' : ''}" data-seat="${p.seat}">
                    <span style="font-size:1.3rem;">${esc(p.avatar)}</span>
                    <div>
                      <div style="font-weight:700;font-size:0.84rem;">${esc(p.nickname)} ${p.seat === me.seat ? '(自己)' : ''}</div>
                      <div style="font-size:0.72rem;color:var(--text-muted);">暗牌 ${p.handCount} 张</div>
                    </div>
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">☯ 确认发动【两极反转】</button>
          </div>
        `;

      case 'opponent_and_give_tile':
      case 'opponent_and_keep_tile': {
        const isSwap = meta.id === 'hand_swap';
        if (isSwap && m.wallCount < 44) {
          return `<div class="caster-section"><div class="form-error">当前牌墙余牌 ${m.wallCount} 张（需 ≥ 44 张中前期方可发动移形换影）</div></div>`;
        }
        return `
          <div class="caster-section">
            <div class="caster-section-title">1. 选择目标对手：</div>
            <div class="target-players-grid" id="caster-target-grid">
              ${opponents
                .map(
                  (p, i) => `
                  <button type="button" class="target-player-btn ${i === 0 ? 'selected' : ''}" data-seat="${p.seat}">
                    <span style="font-size:1.3rem;">${esc(p.avatar)}</span>
                    <div>
                      <div style="font-weight:700;font-size:0.84rem;">${esc(p.nickname)}</div>
                      <div style="font-size:0.72rem;color:var(--text-muted);">暗牌 ${p.handCount} 张</div>
                    </div>
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <div class="caster-section-title">${
              isSwap
                ? '2. 选择 1 张保留在自己手中的牌（其余暗牌将与对手等量整体互换）：'
                : '2. 选择 1 张要塞给对方的手牌（同时随机顺走对方 1 张暗牌）：'
            }</div>
            <div class="tile-picker-row" id="caster-hand-picker">
              ${(me.hand || [])
                .map(
                  (t, i) => `
                  <div class="mj-tile sm interactive ${i === me.hand.length - 1 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                    ${window.TilesUI.getTileSVG(t.code)}
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">⚡ 确认发动【${esc(meta.name)}】</button>
          </div>
        `;
      }

      case 'river_swap': {
        const recents = m.recentClaimableDiscards || [];
        if (recents.length === 0) {
          return `<div class="caster-section"><div class="form-error">当前牌河暂无可拾回的有效弃牌</div></div>`;
        }
        return `
          <div class="caster-section">
            <div class="caster-section-title">1. 从全场最近 6 张弃牌中挑选 1 张取回手牌：</div>
            <div class="tile-picker-row" id="caster-river-picker">
              ${recents
                .map(
                  (d, i) => `
                  <div class="mj-tile sm interactive ${i === 0 ? 'selected' : ''}" data-duid="${d.discardUid}" title="${esc(d.tile.name)}">
                    ${window.TilesUI.getTileSVG(d.tile.code)}
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <div class="caster-section-title">2. 选择自己手牌中 1 张替换放入该弃牌位置：</div>
            <div class="tile-picker-row" id="caster-hand-picker">
              ${(me.hand || [])
                .map(
                  (t, i) => `
                  <div class="mj-tile sm interactive ${i === me.hand.length - 1 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                    ${window.TilesUI.getTileSVG(t.code)}
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">🕯️ 确认发动【借尸还魂】</button>
          </div>
        `;
      }

      case 'transmute': {
        const suited = (me.hand || []).filter((t) => t.suit !== 'z');
        if (suited.length === 0) {
          return `<div class="caster-section"><div class="form-error">手牌中没有可升降点数的序数牌（万/筒/条）</div></div>`;
        }
        return `
          <div class="caster-section">
            <div class="caster-section-title">1. 选择 1 张需要微调点数的序数手牌：</div>
            <div class="tile-picker-row" id="caster-hand-picker">
              ${suited
                .map(
                  (t, i) => `
                  <div class="mj-tile sm interactive ${i === 0 ? 'selected' : ''}" data-tid="${t.id}" data-num="${t.num}" title="${esc(t.name)}">
                    ${window.TilesUI.getTileSVG(t.code)}
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <div class="caster-section-title">2. 选择点数微调方向：</div>
            <div style="display:flex;gap:10px;" id="caster-delta-picker">
              <button type="button" class="tier-chip active" data-delta="-1" style="flex:1;">点数 -1（向小微调）</button>
              <button type="button" class="tier-chip" data-delta="1" style="flex:1;">点数 +1（向大微调）</button>
            </div>
          </div>
          <div class="caster-section">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">⚙️ 确认发动【偷梁换柱】</button>
          </div>
        `;
      }

      case 'multi_tiles_1_3': {
        return `
          <div class="caster-section">
            <div class="caster-section-title">点击选择 1 ~ 3 张想要洗回牌墙重摸的手牌：</div>
            <div class="tile-picker-row" id="caster-multi-picker">
              ${(me.hand || [])
                .map(
                  (t, i) => `
                  <div class="mj-tile sm interactive ${i === me.hand.length - 1 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                    ${window.TilesUI.getTileSVG(t.code)}
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="caster-section">
            <button type="button" id="btn-confirm-cast-skill" class="btn-hex-primary btn-block">🌪️ 确认发动【借东风】重铸手牌</button>
          </div>
        `;
      }

      default:
        return '';
    }
  }

  function bindSkillInteractiveForm(box, overlay, inst, meta) {
    // Target player single-select
    const targetGrid = box.querySelector('#caster-target-grid');
    if (targetGrid) {
      targetGrid.querySelectorAll('.target-player-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          targetGrid.querySelectorAll('.target-player-btn').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
      });
    }

    // Single tile picker
    const handPicker = box.querySelector('#caster-hand-picker');
    if (handPicker) {
      handPicker.querySelectorAll('.mj-tile').forEach((el) => {
        el.addEventListener('click', () => {
          handPicker.querySelectorAll('.mj-tile').forEach((x) => x.classList.remove('selected'));
          el.classList.add('selected');
        });
      });
    }

    const riverPicker = box.querySelector('#caster-river-picker');
    if (riverPicker) {
      riverPicker.querySelectorAll('.mj-tile').forEach((el) => {
        el.addEventListener('click', () => {
          riverPicker.querySelectorAll('.mj-tile').forEach((x) => x.classList.remove('selected'));
          el.classList.add('selected');
        });
      });
    }

    const deltaPicker = box.querySelector('#caster-delta-picker');
    if (deltaPicker) {
      deltaPicker.querySelectorAll('.tier-chip').forEach((el) => {
        el.addEventListener('click', () => {
          deltaPicker.querySelectorAll('.tier-chip').forEach((x) => x.classList.remove('active'));
          el.classList.add('active');
        });
      });
    }

    // Multi tile picker (1..3)
    const multiPicker = box.querySelector('#caster-multi-picker');
    if (multiPicker) {
      multiPicker.querySelectorAll('.mj-tile').forEach((el) => {
        el.addEventListener('click', () => {
          if (el.classList.contains('selected')) {
            el.classList.remove('selected');
          } else {
            const cur = multiPicker.querySelectorAll('.mj-tile.selected').length;
            if (cur >= 3) {
              showToast('最多选择 3 张手牌重铸', 'warn');
              return;
            }
            el.classList.add('selected');
          }
        });
      });
    }

    const confirmBtn = box.querySelector('#btn-confirm-cast-skill');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        const payload = {};
        if (targetGrid) {
          const sel = targetGrid.querySelector('.target-player-btn.selected');
          if (sel) payload.targetSeat = Number(sel.dataset.seat);
        }
        if (handPicker) {
          const sel = handPicker.querySelector('.mj-tile.selected');
          if (sel) {
            const tid = Number(sel.dataset.tid);
            if (meta.id === 'hand_swap') payload.keepTileId = tid;
            else if (meta.id === 'tile_transmute') payload.tileId = tid;
            else payload.giveTileId = tid;
          }
        }
        if (riverPicker) {
          const sel = riverPicker.querySelector('.mj-tile.selected');
          if (sel) payload.discardUid = Number(sel.dataset.duid);
        }
        if (deltaPicker) {
          const sel = deltaPicker.querySelector('.tier-chip.active');
          if (sel) {
            let delta = Number(sel.dataset.delta);
            const tileEl = handPicker?.querySelector('.mj-tile.selected');
            const num = Number(tileEl?.dataset.num || 5);
            if (num === 1 && delta === -1) delta = 1;
            if (num === 9 && delta === 1) delta = -1;
            payload.delta = delta;
          }
        }
        if (multiPicker) {
          const sels = Array.from(multiPicker.querySelectorAll('.mj-tile.selected')).map((el) =>
            Number(el.dataset.tid)
          );
          if (sels.length === 0) {
            showToast('请至少选择 1 张手牌', 'warn');
            return;
          }
          payload.tileIds = sels;
        }

        overlay.classList.add('hidden');
        wsSend({
          type: 'cast_skill',
          instanceId: inst.instanceId,
          payload
        });
      });
    }
  }

  function renderSkillSubPromptOverlay(me, m) {
    const sp = m.skillSubPrompt;
    if (!sp || !sp.isMine) return;

    const overlay = $('overlay-skill-caster');
    const box = $('skill-caster-box');

    if (sp.type === 'astral_peek') {
      box.innerHTML = `
        <div class="modal-head">
          <h3>🔮 【观星占卜】· 牌墙顶端 4 张天机牌（仅你可见）</h3>
        </div>
        <div class="caster-section">
          <div class="caster-section-title">1. 选择 1 张想要秘密换入的牌墙顶牌：</div>
          <div class="tile-picker-row" id="sub-wall-picker">
            ${sp.peekTiles
              .map(
                (t, i) => `
                <div class="mj-tile sm interactive ${i === 0 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                  ${window.TilesUI.getTileSVG(t.code)}
                </div>
              `
              )
              .join('')}
          </div>
        </div>
        <div class="caster-section">
          <div class="caster-section-title">2. 选择 1 张放回牌墙顶的自身手牌：</div>
          <div class="tile-picker-row" id="sub-hand-picker">
            ${(me.hand || [])
              .map(
                (t, i) => `
                <div class="mj-tile sm interactive ${i === me.hand.length - 1 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                  ${window.TilesUI.getTileSVG(t.code)}
                </div>
              `
              )
              .join('')}
          </div>
        </div>
        <div class="caster-section" style="display:flex;gap:10px;">
          <button type="button" id="btn-sub-swap" class="btn-hex-primary" style="flex:1;">确认秘密互换</button>
          <button type="button" id="btn-sub-skip" class="btn-hex-ghost">不换牌直接完成</button>
        </div>
      `;
      overlay.classList.remove('hidden');

      ['sub-wall-picker', 'sub-hand-picker'].forEach((pid) => {
        const pEl = box.querySelector(`#${pid}`);
        pEl.querySelectorAll('.mj-tile').forEach((el) => {
          el.addEventListener('click', () => {
            pEl.querySelectorAll('.mj-tile').forEach((x) => x.classList.remove('selected'));
            el.classList.add('selected');
          });
        });
      });

      $('btn-sub-swap').onclick = () => {
        const w = box.querySelector('#sub-wall-picker .mj-tile.selected');
        const h = box.querySelector('#sub-hand-picker .mj-tile.selected');
        overlay.classList.add('hidden');
        wsSend({
          type: 'skill_subprompt',
          payload: {
            wallTileId: Number(w?.dataset.tid),
            handTileId: Number(h?.dataset.tid)
          }
        });
      };
      $('btn-sub-skip').onclick = () => {
        overlay.classList.add('hidden');
        wsSend({ type: 'skill_subprompt', payload: {} });
      };
    } else if (sp.type === 'bountiful_harvest') {
      box.innerHTML = `
        <div class="modal-head">
          <h3>🌾 【五谷丰登】· 挑选至多 2 张明牌置换手牌</h3>
        </div>
        <div class="caster-section">
          <div class="caster-section-title">1. 点击选择 1~2 张翻开的明牌：</div>
          <div class="tile-picker-row" id="sub-rev-picker">
            ${sp.revealedTiles
              .map(
                (t, i) => `
                <div class="mj-tile sm interactive ${i === 0 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                  ${window.TilesUI.getTileSVG(t.code)}
                </div>
              `
              )
              .join('')}
          </div>
        </div>
        <div class="caster-section">
          <div class="caster-section-title">2. 点击选择等量（1~2 张）要换出的自身手牌：</div>
          <div class="tile-picker-row" id="sub-hand-picker">
            ${(me.hand || [])
              .map(
                (t, i) => `
                <div class="mj-tile sm interactive ${i === me.hand.length - 1 ? 'selected' : ''}" data-tid="${t.id}" title="${esc(t.name)}">
                  ${window.TilesUI.getTileSVG(t.code)}
                </div>
              `
              )
              .join('')}
          </div>
        </div>
        <div class="caster-section" style="display:flex;gap:10px;">
          <button type="button" id="btn-harvest-confirm" class="btn-hex-primary" style="flex:1;">确认置换</button>
          <button type="button" id="btn-harvest-skip" class="btn-hex-ghost">放弃置换</button>
        </div>
      `;
      overlay.classList.remove('hidden');

      ['sub-rev-picker', 'sub-hand-picker'].forEach((pid) => {
        const pEl = box.querySelector(`#${pid}`);
        pEl.querySelectorAll('.mj-tile').forEach((el) => {
          el.addEventListener('click', () => {
            if (el.classList.contains('selected')) el.classList.remove('selected');
            else if (pEl.querySelectorAll('.mj-tile.selected').length < 2) el.classList.add('selected');
          });
        });
      });

      $('btn-harvest-confirm').onclick = () => {
        const revs = Array.from(box.querySelectorAll('#sub-rev-picker .mj-tile.selected')).map((e) =>
          Number(e.dataset.tid)
        );
        const hands = Array.from(box.querySelectorAll('#sub-hand-picker .mj-tile.selected')).map((e) =>
          Number(e.dataset.tid)
        );
        const count = Math.min(revs.length, hands.length);
        const swaps = [];
        for (let i = 0; i < count; i++) {
          swaps.push({ revealedTileId: revs[i], handTileId: hands[i] });
        }
        overlay.classList.add('hidden');
        wsSend({ type: 'skill_subprompt', payload: { swaps } });
      };
      $('btn-harvest-skip').onclick = () => {
        overlay.classList.add('hidden');
        wsSend({ type: 'skill_subprompt', payload: { swaps: [] } });
      };
    }
  }

  function renderSettlementOverlay(m) {
    const overlay = $('overlay-settlement');
    if (m.phase !== 'SETTLEMENT' || !m.settlement) {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');
    $('overlay-skill-caster').classList.add('hidden');
    $('overlay-skill-counter').classList.add('hidden');

    const st = m.settlement;
    const winnerSeats = new Set((st.winners || []).map((w) => w.seat));

    const fansHtml = st.isDraw
      ? `<div class="fan-chips-row"><span class="fan-chip">牌墙摸尽 · 听牌查叫结算</span></div>`
      : st.winners
          .map(
            (w) => `
            <div style="margin-top:6px;">
              <div style="font-size:0.88rem;color:var(--text-secondary);">胡牌雀士：<strong>${esc(w.avatar)} ${esc(w.nickname)}</strong>（共 ${w.totalFan} 番 · ${w.multiplier} 倍）</div>
              <div class="fan-chips-row">
                ${w.fans.map((f) => `<span class="fan-chip">${esc(f.name)} +${f.fan}番</span>`).join('')}
              </div>
            </div>
          `
          )
          .join('');

    $('settlement-box').innerHTML = `
      <div class="settle-banner">
        <span class="settle-stamp">${esc(st.winLabel)}</span>
        <h2 class="settle-title">${
          st.isDraw
            ? '荒庄流局'
            : st.winners.map((w) => `${esc(w.nickname)} 胡牌大捷！`).join(' & ')
        }</h2>
        ${fansHtml}
      </div>

      <div class="settle-players-list">
        ${st.players
          .map((pl) => {
            const isWin = winnerSeats.has(pl.seat);
            const deltaStr = pl.beanDelta >= 0 ? `+${pl.beanDelta}` : `${pl.beanDelta}`;
            const usedNames = (pl.usedSkills || [])
              .map((sid) => state.skillMap.get(sid)?.name || sid)
              .join('、');
            return `
              <div class="settle-player-row ${isWin ? 'winner' : ''}">
                <div class="settle-row-top">
                  <div>
                    <strong>${esc(pl.avatar)} ${esc(pl.nickname)}</strong>
                    <span class="room-code-pill" style="margin-left:6px;">${esc(pl.wind)}风</span>
                    ${isWin ? '<span class="score-pill" style="margin-left:6px;">🏆 胡牌赢家</span>' : ''}
                    ${
                      usedNames
                        ? `<span style="font-size:0.74rem;color:var(--cyan-light);margin-left:10px;">⚡ 本局施放：${esc(usedNames)}</span>`
                        : ''
                    }
                  </div>
                  <div class="${pl.beanDelta >= 0 ? 'delta-pos' : 'delta-neg'}">
                    ${deltaStr} 豆 <span style="font-size:0.75rem;color:var(--text-muted);">（余额 ${Number(pl.beans).toLocaleString()}）</span>
                  </div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                  ${renderMeldGroupsHTML(pl.melds)}
                  <div style="display:flex;gap:3px;flex-wrap:wrap;">
                    ${(pl.hand || [])
                      .map((t) => `<div class="mj-tile xs">${window.TilesUI.getTileSVG(t.code)}</div>`)
                      .join('')}
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <div style="display:flex;gap:12px;justify-content:center;">
        <button type="button" id="btn-settle-rematch" class="btn-hex-primary btn-large">🀄 再战一局（重新抽取3张海克斯）</button>
        <button type="button" id="btn-settle-leave" class="btn-hex-ghost">返回雀阁大厅</button>
      </div>
    `;

    $('btn-settle-rematch').onclick = () => {
      window.MahjongAudio.playClick();
      wsSend({ type: 'room_rematch' });
    };
    $('btn-settle-leave').onclick = () => {
      wsSend({ type: 'leave_room' });
    };
  }

  function renderBattleLogs() {
    const list = $('battle-log-list');
    if (!list || !state.room) return;
    const matchLogs = state.room.match?.logs || [];
    const roomChats = (state.room.chat || []).slice(-10);

    const combined = [
      ...matchLogs.map((l) => `<div class="battle-log-item"><span style="color:var(--text-muted);">[${esc(l.time)}]</span> ${esc(l.text)}</div>`),
      ...roomChats
        .filter((c) => !c.system)
        .map(
          (c) =>
            `<div class="battle-log-item" style="border-left:2px solid var(--cyan-main);"><strong>${esc(c.sender)}：</strong>${esc(c.text)}</div>`
        )
    ];
    list.innerHTML = combined.join('');
    list.scrollTop = list.scrollHeight;
  }

  // ================= HEXTECH SKILL CODEX (12-CARD GALLERY) =================
  function openCodexModal() {
    renderCodexGrid();
    $('modal-codex').classList.remove('hidden');
  }

  function renderCodexGrid() {
    const grid = $('codex-cards-grid');
    if (!grid) return;
    const filtered =
      state.codexTier === 'all'
        ? state.skills
        : state.skills.filter((s) => s.tier === state.codexTier);
    grid.innerHTML = filtered.map((sk) => window.TilesUI.renderFullHexCardHTML(sk)).join('');
  }

  // ================= COUNTDOWN TICKER =================
  function updateCountdownDisplay() {
    const el = $('compass-timer');
    if (!el) return;
    const sec = Math.max(0, Math.ceil((state.countdownEndAt - Date.now()) / 1000));
    el.textContent = sec;
  }
  setInterval(updateCountdownDisplay, 500);
  // Keep free cloud PaaS instances (like Render) awake while players have the game open
  setInterval(() => {
    if (document.visibilityState === 'visible' || state.room) {
      fetch('/api/health').catch(() => {});
    }
  }, 4 * 60 * 1000);

  function updateSoundButtons() {
    const icon = window.MahjongAudio.isEnabled() ? '🔊' : '🔇';
    if ($('btn-toggle-sound')) $('btn-toggle-sound').textContent = icon;
    if ($('btn-game-sound')) $('btn-game-sound').textContent = icon;
  }

  // ================= EVENT BINDINGS =================
  function bindUIEvents() {
    // Auth Tabs
    document.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.auth-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const mode = tab.dataset.authTab;
        $('form-register').classList.toggle('hidden', mode !== 'register');
        $('form-login').classList.toggle('hidden', mode !== 'login');
      });
    });

    // Quick Demo Test Email Filler
    $('btn-quick-demo-fill').addEventListener('click', () => {
      const rand = Math.floor(1000 + Math.random() * 9000);
      const names = ['雀圣阿狸', '国士亚索', '天胡金克丝', '清一色凯特', '海克斯杰斯', '岭上开花薇恩'];
      $('reg-email').value = `player${rand}@qq.com`;
      $('reg-nickname').value = `${names[rand % names.length]}${rand % 100}`;
      $('reg-password').value = '123456';
    });

    // Register Submit
    $('form-register').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('reg-error').classList.add('hidden');
      const body = {
        email: $('reg-email').value.trim(),
        nickname: $('reg-nickname').value.trim(),
        password: $('reg-password').value,
        avatar: state.selectedAvatar
      };
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }).then((r) => r.json());
        if (!res.ok) {
          $('reg-error').textContent = res.error || '注册失败';
          $('reg-error').classList.remove('hidden');
          return;
        }
        saveToken(res.token);
        state.user = res.user;
        showToast(`欢迎入阁，${res.user.nickname}！已赠予 10,000 欢乐豆`);
        enterLobbyAndConnect();
      } catch (err) {
        $('reg-error').textContent = '网络请求失败，请重试';
        $('reg-error').classList.remove('hidden');
      }
    });

    // Login Submit
    $('form-login').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('login-error').classList.add('hidden');
      const body = {
        email: $('login-email').value.trim(),
        password: $('login-password').value
      };
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }).then((r) => r.json());
        if (!res.ok) {
          $('login-error').textContent = res.error || '登录失败';
          $('login-error').classList.remove('hidden');
          return;
        }
        saveToken(res.token);
        state.user = res.user;
        enterLobbyAndConnect();
      } catch (_) {
        $('login-error').textContent = '网络请求失败，请重试';
        $('login-error').classList.remove('hidden');
      }
    });

    // Switch account in current browser tab (multi-tab multiplayer helper!)
    function switchAccountInThisTab() {
      const currentRoomCode = state.room?.roomCode || null;
      if (state.ws) {
        state.ws.onclose = null;
        state.ws.close();
        state.ws = null;
      }
      clearToken(true);
      state.user = null;
      state.room = null;
      if (currentRoomCode) {
        state.pendingInviteRoom = currentRoomCode;
        updateInviteBanner(currentRoomCode);
      }
      switchView('view-auth');
      showToast('已切换为本标签页独立会话，可注册/登录新邮箱账号同桌联机！');
    }

    $('btn-new-tab-account').addEventListener('click', switchAccountInThisTab);
    $('btn-room-switch-acct').addEventListener('click', switchAccountInThisTab);

    // Logout
    $('btn-logout').addEventListener('click', async () => {
      if (state.token) {
        fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${state.token}` }
        }).catch(() => {});
      }
      if (state.ws) {
        state.ws.onclose = null;
        state.ws.close();
        state.ws = null;
      }
      clearToken(false);
      state.user = null;
      state.room = null;
      cleanUrlSearch();
      switchView('view-auth');
    });

    // Relief Joy Beans
    $('btn-relief-beans').addEventListener('click', async () => {
      const res = await fetch('/api/auth/relief', {
        method: 'POST',
        headers: { Authorization: `Bearer ${state.token}` }
      }).then((r) => r.json());
      if (res.ok) {
        state.user = res.user;
        updateTopUserBar();
        showToast('已领取 5,000 欢乐豆雀阁救济金！');
      } else {
        showToast(res.error || '暂不可领取', 'warn');
      }
    });

    // Sound Toggles
    [$('btn-toggle-sound'), $('btn-game-sound')].forEach((b) => {
      b.addEventListener('click', () => {
        window.MahjongAudio.toggle();
        updateSoundButtons();
      });
    });

    // Codex Modal
    [$('btn-open-codex'), $('btn-room-codex'), $('btn-game-codex')].forEach((b) => {
      b.addEventListener('click', () => {
        window.MahjongAudio.playClick();
        openCodexModal();
      });
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $(btn.dataset.closeModal).classList.add('hidden');
      });
    });

    $('codex-filter-tabs').querySelectorAll('.mini-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        $('codex-filter-tabs').querySelectorAll('.mini-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.codexTier = tab.dataset.codexTier;
        renderCodexGrid();
      });
    });

    // Matchmaking Score Selector & Buttons
    $('match-score-selector').querySelectorAll('.tier-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('match-score-selector').querySelectorAll('.tier-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.matchBaseScore = Number(chip.dataset.score);
      });
    });

    $('btn-matchmake-toggle').addEventListener('click', () => {
      window.MahjongAudio.playClick();
      if (state.lobby?.inQueue) {
        wsSend({ type: 'matchmaking_leave' });
      } else {
        wsSend({ type: 'matchmaking_join', baseScore: state.matchBaseScore });
      }
    });

    $('btn-matchmake-bots').addEventListener('click', () => {
      window.MahjongAudio.playClick();
      wsSend({ type: 'matchmaking_fill_bots' });
    });

    // Create Room Modal
    $('btn-open-create-room').addEventListener('click', () => {
      window.MahjongAudio.playClick();
      $('create-room-name').value = state.user ? `${state.user.nickname}的海克斯雀局` : '';
      $('modal-create-room').classList.remove('hidden');
    });

    $('create-room-score').querySelectorAll('.tier-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('create-room-score').querySelectorAll('.tier-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.createRoomScore = Number(chip.dataset.createScore);
      });
    });

    $('form-create-room').addEventListener('submit', (e) => {
      e.preventDefault();
      $('modal-create-room').classList.add('hidden');
      wsSend({
        type: 'create_room',
        name: $('create-room-name').value.trim(),
        baseScore: state.createRoomScore,
        isPrivate: $('create-room-private').checked
      });
    });

    // Join Room by Code
    $('form-join-code').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('input-join-code').value.trim().toUpperCase();
      if (!code) return;
      wsSend({ type: 'join_room', roomCode: code });
      $('input-join-code').value = '';
    });

    // Directory Tabs
    document.querySelectorAll('[data-dir-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('[data-dir-tab]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const isOnline = tab.dataset.dirTab === 'online';
        $('directory-online').classList.toggle('hidden', !isOnline);
        $('directory-rank').classList.toggle('hidden', isOnline);
      });
    });

    // Mobile Lobby Bottom Navigation Tabs
    const mobLobbyNav = $('lobby-mobile-nav');
    if (mobLobbyNav) {
      const lobbyEl = $('view-lobby');
      lobbyEl.dataset.mobTab = 'play';
      mobLobbyNav.querySelectorAll('.mob-nav-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          window.MahjongAudio.playClick();
          mobLobbyNav.querySelectorAll('.mob-nav-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          lobbyEl.dataset.mobTab = btn.dataset.mobLobby;
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
    }

    // Lobby Chat
    $('form-lobby-chat').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('input-lobby-chat').value.trim();
      if (!text) return;
      wsSend({ type: 'lobby_chat', text });
      $('input-lobby-chat').value = '';
    });

    // Waiting Room Controls
    $('btn-leave-waiting-room').addEventListener('click', () => {
      wsSend({ type: 'leave_room' });
    });

    const copyRoomInvite = () => {
      if (!state.room) return;
      copyText(getInviteUrl(state.room.roomCode), `已复制包厢 #${state.room.roomCode} 邀请链接，快发给好友入座吧！`);
    };
    $('btn-copy-invite-link').addEventListener('click', copyRoomInvite);
    $('btn-copy-invite-url-inline').addEventListener('click', copyRoomInvite);
    $('btn-game-copy-link').addEventListener('click', copyRoomInvite);

    $('btn-fill-all-bots').addEventListener('click', () => {
      if (!state.room) return;
      window.MahjongAudio.playClick();
      for (let i = 0; i < 4; i++) {
        if (!state.room.seats[i]) {
          wsSend({ type: 'room_add_bot', seat: i });
        }
      }
    });

    $('btn-toggle-ready').addEventListener('click', () => {
      if (!state.room) return;
      const mySeat = state.room.seats[state.room.viewerSeat];
      wsSend({ type: 'room_ready', ready: !mySeat?.ready });
    });

    $('btn-start-match').addEventListener('click', () => {
      window.MahjongAudio.playClick();
      wsSend({ type: 'room_start' });
    });

    $('waiting-quick-phrases').querySelectorAll('.phrase-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        wsSend({ type: 'room_chat', text: chip.textContent });
      });
    });

    $('form-waiting-chat').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('input-waiting-chat').value.trim();
      if (!text) return;
      wsSend({ type: 'room_chat', text });
      $('input-waiting-chat').value = '';
    });

    // In-Game HUD & Discard Button
    $('btn-confirm-discard').addEventListener('click', () => {
      if (state.selectedTileId !== null) {
        wsSend({ type: 'discard', tileId: state.selectedTileId });
        state.selectedTileId = null;
      }
    });

    $('btn-game-leave').addEventListener('click', () => {
      wsSend({ type: 'leave_room' });
    });

    $('btn-game-log-toggle').addEventListener('click', () => {
      $('battle-log-drawer').classList.toggle('hidden');
    });

    $('btn-close-log-drawer').addEventListener('click', () => {
      $('battle-log-drawer').classList.add('hidden');
    });

    $('form-game-chat').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('input-game-chat').value.trim();
      if (!text) return;
      wsSend({ type: 'room_chat', text });
      $('input-game-chat').value = '';
    });

    // Bind Dou-Dizhu / QQ-Mahjong Touch Gestures & Discard River Full History Inspector
    bindHandTouchGestures();
    ['river-rel-0', 'river-rel-1', 'river-rel-2', 'river-rel-3'].forEach((rid) => {
      const rEl = $(rid);
      if (rEl) {
        rEl.addEventListener('click', () => {
          window.MahjongAudio.playClick();
          openDiscardHistoryModal();
        });
      }
    });
    window.addEventListener('resize', () => {
      requestAnimationFrame(() => {
        applyHandDynamicOverlap();
        if (state.room?.match) renderGameArena();
      });
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
