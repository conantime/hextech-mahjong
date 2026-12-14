'use strict';

const { EventEmitter } = require('node:events');
const { createShuffledDeck, sortTiles, getTileType } = require('./tiles');
const {
  canWin,
  evaluateWin,
  getTingTiles,
  getDiscardTingHints,
  getChiCombinations
} = require('./evaluator');
const {
  getSkillById,
  generateHexDraftRounds,
  validateSkillCast,
  executeSkillEffect
} = require('./skills');

const WIND_LABELS = ['东', '南', '西', '北'];

class MahjongMatch extends EventEmitter {
  /**
   * @param {object} opts
   * @param {string} opts.roomCode
   * @param {number} opts.baseScore
   * @param {Array<{userId, nickname, avatar, beans, isBot}>} opts.seats
   * @param {boolean} [opts.fastTimers] - For unit/e2e tests
   */
  constructor({ roomCode, baseScore = 200, seats, dealerSeat = 0, fastTimers = false }) {
    super();
    this.roomCode = roomCode;
    this.baseScore = baseScore;
    this.dealerSeat = dealerSeat;
    this.fastTimers = fastTimers;

    this.phase = 'HEX_DRAFT'; // HEX_DRAFT | PLAYING | SETTLEMENT
    this.subPhase = 'DRAFTING'; // DRAFTING | TURN_ACTION | CLAIM_WINDOW | ROBBING_KONG_WINDOW | SKILL_COUNTER_WINDOW | SKILL_SUBPROMPT | FINISHED
    this.turnDir = 1; // 1: 顺时针 (0->1->2->3), -1: 逆时针 (0->3->2->1)
    this.currentTurn = dealerSeat;
    this.turnCount = 0;
    this.anyMeldOrSkill = false;
    this.discardSeq = 1;
    this.discardTimeline = [];
    this.lastDiscard = null;
    this.logs = [];
    this.actionBanner = null;

    this.claimState = null;
    this.robbingKongState = null;
    this.pendingSkill = null;
    this.skillPrompt = null;
    this.settlement = null;

    this.phaseDeadline = 0;
    this._timer = null;
    this._botTimers = new Set();
    this.destroyed = false;

    const deck = createShuffledDeck();

    this.players = seats.map((s, idx) => {
      const count = idx === dealerSeat ? 14 : 13;
      const hand = sortTiles(deck.splice(0, count));
      return {
        seat: idx,
        wind: WIND_LABELS[(idx - dealerSeat + 4) % 4],
        userId: s.userId,
        nickname: s.nickname,
        avatar: s.avatar || '🀄',
        beans: s.beans ?? 10000,
        isBot: Boolean(s.isBot),
        online: true,
        hand,
        lastDrawnTileId: idx === dealerSeat ? hand[hand.length - 1].id : null,
        melds: [],
        discards: [],
        draftRounds: generateHexDraftRounds(),
        draftStep: 0,
        skills: [], // Max 3 cards per match
        usedSkills: [],
        // Active skill buffs / shields
        silenceNextDiscard: false,
        fortuneTurns: 0,
        fortuneActiveThisTurn: false,
        eastWindTurnBonus: false,
        swapShield: false,
        isGangDraw: false
      };
    });

    this.wall = deck; // Remaining 83 tiles
    this._addLog('⚡ 海克斯赋能阶段开启！每位雀士请从三轮海克斯科技中各选 1 张技能牌（每局仅限 3 张）。');
    this._startDraftPhase();
  }

  destroy() {
    this.destroyed = true;
    this._clearTimer();
    for (const t of this._botTimers) clearTimeout(t);
    this._botTimers.clear();
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  _setTimer(ms, fn) {
    this._clearTimer();
    this.phaseDeadline = Date.now() + ms;
    this._timer = setTimeout(() => {
      this._timer = null;
      if (!this.destroyed) fn();
    }, ms);
  }

  _scheduleBot(ms, fn) {
    const delay = this.fastTimers ? 15 : ms;
    const t = setTimeout(() => {
      this._botTimers.delete(t);
      if (!this.destroyed) fn();
    }, delay);
    this._botTimers.add(t);
  }

  _addLog(text) {
    this.logs.push({
      id: this.logs.length + 1,
      time: new Date().toTimeString().slice(0, 8),
      text
    });
    if (this.logs.length > 60) this.logs.shift();
  }

  _emitUpdate(extraEvent = null) {
    if (this.destroyed) return;
    this.emit('update', extraEvent);
  }

  nextSeat(fromSeat) {
    return (fromSeat + this.turnDir + 4) % 4;
  }

  getRecentClaimableDiscards(limit = 6) {
    const available = [];
    for (let i = this.discardTimeline.length - 1; i >= 0 && available.length < limit; i--) {
      const entry = this.discardTimeline[i];
      if (!entry.claimed) {
        available.push({
          discardUid: entry.discardUid,
          seat: entry.seat,
          tile: entry.tile
        });
      }
    }
    return available;
  }

  findClaimableDiscard(discardUid) {
    const entry = this.discardTimeline.find((d) => d.discardUid === Number(discardUid) && !d.claimed);
    if (!entry) return null;
    return { entry };
  }

  // ================= 1. HEX DRAFT PHASE =================
  _startDraftPhase() {
    const duration = this.fastTimers ? 500 : 25000;
    this._setTimer(duration, () => {
      // Auto-pick remaining draft rounds for any undecided players
      for (const p of this.players) {
        while (p.draftStep < 3) {
          const choices = p.draftRounds[p.draftStep];
          this.pickHexSkill(p.seat, choices[0], true);
        }
      }
    });

    // Trigger AI bot draft picks
    const { runBotDraft } = require('./bot');
    for (const p of this.players) {
      if (p.isBot) {
        this._scheduleBot(350, () => runBotDraft(this, p.seat));
      }
    }
    this._emitUpdate({ type: 'draft_start' });
  }

  pickHexSkill(seat, cardId, isAuto = false) {
    if (this.phase !== 'HEX_DRAFT') return { ok: false, error: '选牌阶段已结束' };
    const p = this.players[seat];
    if (!p || p.draftStep >= 3) return { ok: false, error: '你已完成全部 3 张海克斯技能牌抽取' };

    const choices = p.draftRounds[p.draftStep];
    if (!choices.includes(cardId)) {
      return { ok: false, error: '无效的海克斯技能牌选项' };
    }

    p.skills.push({
      instanceId: `s${seat}_${p.draftStep}_${cardId}`,
      cardId,
      used: false
    });
    p.draftStep += 1;

    if (this.players.every((pl) => pl.draftStep >= 3)) {
      this._beginPlayingPhase();
    } else if (!isAuto) {
      this._emitUpdate({ type: 'draft_progress', seat });
    }
    return { ok: true };
  }

  _beginPlayingPhase() {
    this._clearTimer();
    this.phase = 'PLAYING';
    this.subPhase = 'TURN_ACTION';
    this.currentTurn = this.dealerSeat;
    this.players[this.dealerSeat].fortuneActiveThisTurn = false;
    this._addLog(`🀄 全员海克斯武装完毕！庄家【${this.players[this.dealerSeat].nickname}】（东风位）率先出牌。`);
    this._startTurnActionTimer();
    this._emitUpdate({ type: 'match_playing' });
  }

  // ================= 2. TURN & DRAW LOGIC =================
  _startTurnActionTimer() {
    const p = this.players[this.currentTurn];
    const duration = this.fastTimers ? 800 : 28000;
    this._setTimer(duration, () => {
      this._autoActForCurrentTurn();
    });

    if (p.isBot) {
      const { runBotTurn } = require('./bot');
      this._scheduleBot(650, () => runBotTurn(this, p.seat));
    }
  }

  _autoActForCurrentTurn() {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'TURN_ACTION') return;
    const p = this.players[this.currentTurn];
    if (canWin(p.hand, p.melds)) {
      this.declareSelfHu(p.seat);
      return;
    }
    const discardId = p.lastDrawnTileId && p.hand.some((t) => t.id === p.lastDrawnTileId)
      ? p.lastDrawnTileId
      : p.hand[p.hand.length - 1].id;
    this.discardTile(p.seat, discardId);
  }

  _scoreTileSynergy(hand, candidate) {
    if (canWin(hand, [], candidate)) return 1000;
    let score = 0;
    for (const t of hand) {
      if (t.code === candidate.code) score += 12;
      else if (t.suit !== 'z' && t.suit === candidate.suit) {
        const diff = Math.abs(t.num - candidate.num);
        if (diff === 1) score += 7;
        else if (diff === 2) score += 4;
        else score += 1;
      }
    }
    if (candidate.suit !== 'z' && candidate.num >= 3 && candidate.num <= 7) score += 2;
    return score;
  }

  drawTileForSeat(seat, { fromTail = false, isGangDraw = false } = {}) {
    if (this.wall.length === 0) {
      this._settleExhaustiveDraw();
      return null;
    }

    const p = this.players[seat];
    let tile;

    if (!fromTail && p.fortuneTurns > 0 && this.wall.length >= 2) {
      // 【鸿运当头】择优摸牌: check top 2 wall tiles
      const c0 = this.wall[0];
      const c1 = this.wall[1];
      const win0 = canWin(p.hand, p.melds, c0);
      const win1 = canWin(p.hand, p.melds, c1);
      let pickSecond = false;
      if (!win0 && win1) {
        pickSecond = true;
      } else if (win0 === win1) {
        pickSecond = this._scoreTileSynergy(p.hand, c1) > this._scoreTileSynergy(p.hand, c0);
      }
      tile = pickSecond ? this.wall.splice(1, 1)[0] : this.wall.shift();
      p.fortuneTurns -= 1;
      p.fortuneActiveThisTurn = true;
    } else {
      tile = fromTail ? this.wall.pop() : this.wall.shift();
      p.fortuneActiveThisTurn = p.fortuneTurns > 0;
      if (p.fortuneTurns > 0 && !fromTail) p.fortuneTurns -= 1;
    }

    p.hand.push(tile);
    p.lastDrawnTileId = tile.id;
    p.isGangDraw = isGangDraw;
    this.currentTurn = seat;
    this.subPhase = 'TURN_ACTION';
    this._startTurnActionTimer();
    return tile;
  }

  advanceToNextTurn(afterSeat) {
    this.claimState = null;
    this.turnCount += 1;
    const next = this.nextSeat(afterSeat);
    const drawn = this.drawTileForSeat(next, { fromTail: false, isGangDraw: false });
    if (drawn) {
      this._emitUpdate({ type: 'turn_draw', seat: next });
    }
  }

  // ================= 3. PLAYER SELF ACTIONS =================
  declareSelfHu(seat) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'TURN_ACTION' || this.currentTurn !== seat) {
      return { ok: false, error: '当前不能自摸胡牌' };
    }
    const p = this.players[seat];
    if (!canWin(p.hand, p.melds)) {
      return { ok: false, error: '当前手牌尚未满足胡牌条件' };
    }

    const winTile = (p.lastDrawnTileId && p.hand.find((t) => t.id === p.lastDrawnTileId)) || p.hand[p.hand.length - 1];
    const restHand = p.hand.filter((t) => t.id !== winTile.id);

    const evalRes = evaluateWin(restHand, p.melds, winTile, {
      isSelfDraw: true,
      isGangDraw: p.isGangDraw,
      isLastWallTile: this.wall.length === 0,
      isHeavenly: this.turnCount === 0 && !this.anyMeldOrSkill && seat === this.dealerSeat,
      fortuneBuff: p.fortuneActiveThisTurn || p.fortuneTurns > 0,
      eastWindBonus: p.eastWindTurnBonus
    });

    this._settleWin({
      winType: 'self_draw',
      winners: [{ seat, evalRes, winTile }]
    });
    return { ok: true };
  }

  declareConcealedGang(seat, code) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'TURN_ACTION' || this.currentTurn !== seat) {
      return { ok: false, error: '当前不是你的出牌时机' };
    }
    if (this.wall.length === 0) {
      return { ok: false, error: '海底无牌，无法开杠' };
    }
    const p = this.players[seat];
    const matching = p.hand.filter((t) => t.code === code);
    if (matching.length < 4) {
      return { ok: false, error: '手牌不足 4 张，无法暗杠' };
    }

    const gangTiles = matching.slice(0, 4);
    const idSet = new Set(gangTiles.map((t) => t.id));
    p.hand = sortTiles(p.hand.filter((t) => !idSet.has(t.id)));
    p.melds.push({
      type: 'angang',
      code,
      tiles: gangTiles,
      fromSeat: seat
    });
    this.anyMeldOrSkill = true;
    this.actionBanner = { seat, label: '暗杠', detail: getTileType(code)?.name || code };
    this._addLog(`🀄 【${p.nickname}】暗杠【${getTileType(code)?.name || code}】，从岭上补牌！`);

    const drawn = this.drawTileForSeat(seat, { fromTail: true, isGangDraw: true });
    if (drawn) {
      this._emitUpdate({ type: 'meld', meldType: 'angang', seat, code });
    }
    return { ok: true };
  }

  declareAddedGang(seat, code) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'TURN_ACTION' || this.currentTurn !== seat) {
      return { ok: false, error: '当前不是你的出牌时机' };
    }
    if (this.wall.length === 0) {
      return { ok: false, error: '海底无牌，无法补杠' };
    }
    const p = this.players[seat];
    const meldIdx = p.melds.findIndex((m) => m.type === 'peng' && m.code === code);
    const tileIdx = p.hand.findIndex((t) => t.code === code);
    if (meldIdx === -1 || tileIdx === -1) {
      return { ok: false, error: '不满足补杠条件' };
    }

    const addedTile = p.hand.splice(tileIdx, 1)[0];
    p.hand = sortTiles(p.hand);
    this.anyMeldOrSkill = true;

    // Check 抢杠胡 (Robbing the Kong)
    const eligibleRobbers = [];
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      if (canWin(this.players[s].hand, this.players[s].melds, addedTile)) {
        eligibleRobbers.push(s);
      }
    }

    if (eligibleRobbers.length > 0) {
      this.subPhase = 'ROBBING_KONG_WINDOW';
      this.robbingKongState = {
        gangSeat: seat,
        meldIdx,
        tile: addedTile,
        eligibleSeats: eligibleRobbers,
        responses: {}
      };
      this._addLog(`⚔️ 【${p.nickname}】尝试补杠【${addedTile.name}】，触发抢杠胡判定！`);
      this._setTimer(this.fastTimers ? 500 : 10000, () => {
        for (const s of eligibleRobbers) {
          if (!this.robbingKongState?.responses[s]) {
            this.respondRobbingKong(s, 'pass');
          }
        }
      });
      const { runBotRobbingKong } = require('./bot');
      for (const s of eligibleRobbers) {
        if (this.players[s].isBot) {
          this._scheduleBot(450, () => runBotRobbingKong(this, s));
        }
      }
      this._emitUpdate({ type: 'robbing_kong_prompt', seat, tile: addedTile });
      return { ok: true };
    }

    this._completeAddedGang(seat, meldIdx, addedTile);
    return { ok: true };
  }

  respondRobbingKong(seat, action) {
    if (this.subPhase !== 'ROBBING_KONG_WINDOW' || !this.robbingKongState) {
      return { ok: false, error: '当前不在抢杠窗口' };
    }
    const rk = this.robbingKongState;
    if (!rk.eligibleSeats.includes(seat) || rk.responses[seat]) {
      return { ok: false, error: '无需响应或已响应' };
    }

    rk.responses[seat] = action === 'hu' ? 'hu' : 'pass';
    if (rk.eligibleSeats.every((s) => Boolean(rk.responses[s]))) {
      this._clearTimer();
      const huSeats = rk.eligibleSeats.filter((s) => rk.responses[s] === 'hu');
      if (huSeats.length > 0) {
        const winners = huSeats.map((s) => {
          const pl = this.players[s];
          const evalRes = evaluateWin(pl.hand, pl.melds, rk.tile, {
            isSelfDraw: false,
            isRobbingKong: true,
            fortuneBuff: pl.fortuneActiveThisTurn || pl.fortuneTurns > 0
          });
          return { seat: s, evalRes, winTile: rk.tile };
        });
        this.robbingKongState = null;
        this._settleWin({
          winType: 'robbing_kong',
          fromSeat: rk.gangSeat,
          winners
        });
      } else {
        const { gangSeat, meldIdx, tile } = rk;
        this.robbingKongState = null;
        this._completeAddedGang(gangSeat, meldIdx, tile);
      }
    } else {
      this._emitUpdate();
    }
    return { ok: true };
  }

  _completeAddedGang(seat, meldIdx, addedTile) {
    const p = this.players[seat];
    const meld = p.melds[meldIdx];
    meld.type = 'gang';
    meld.tiles.push(addedTile);
    this.actionBanner = { seat, label: '补杠', detail: addedTile.name };
    this._addLog(`🀄 【${p.nickname}】补杠【${addedTile.name}】，从岭上摸牌！`);
    const drawn = this.drawTileForSeat(seat, { fromTail: true, isGangDraw: true });
    if (drawn) {
      this._emitUpdate({ type: 'meld', meldType: 'gang', seat, code: addedTile.code });
    }
  }

  // ================= 4. DISCARD & CLAIM WINDOW =================
  discardTile(seat, tileId) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'TURN_ACTION' || this.currentTurn !== seat) {
      return { ok: false, error: '当前不是你的出牌回合' };
    }
    const p = this.players[seat];
    const idx = p.hand.findIndex((t) => t.id === Number(tileId));
    if (idx === -1) {
      return { ok: false, error: '手牌中没有该张麻将牌' };
    }

    const tile = p.hand.splice(idx, 1)[0];
    p.hand = sortTiles(p.hand);
    p.lastDrawnTileId = null;
    p.isGangDraw = false;
    p.eastWindTurnBonus = false;
    const silenced = p.silenceNextDiscard;
    p.silenceNextDiscard = false;

    const entry = {
      discardUid: this.discardSeq++,
      seat,
      tile,
      silenced,
      claimed: false
    };
    p.discards.push(entry);
    this.discardTimeline.push(entry);
    this.lastDiscard = entry;

    this._addLog(
      `${p.avatar} 【${p.nickname}】打出【${tile.name}】${silenced ? '（🔒釜底抽薪·禁吃碰杠）' : ''}`
    );

    // Evaluate claims for other 3 seats
    const optionsBySeat = {};
    const nextInDir = this.nextSeat(seat);

    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      const pl = this.players[s];
      const sameCount = pl.hand.filter((t) => t.code === tile.code).length;

      const canHu = canWin(pl.hand, pl.melds, tile);
      const canGang = !silenced && this.wall.length > 0 && sameCount >= 3;
      const canPeng = !silenced && sameCount >= 2;
      const chiCombos = !silenced && s === nextInDir ? getChiCombinations(pl.hand, tile) : [];

      if (canHu || canGang || canPeng || chiCombos.length > 0) {
        optionsBySeat[s] = {
          canHu,
          canGang,
          canPeng,
          chiCombos: chiCombos.map((pair) => pair.map((t) => ({ id: t.id, code: t.code, name: t.name })))
        };
      }
    }

    p.fortuneActiveThisTurn = p.fortuneTurns > 0;

    const eligibleSeats = Object.keys(optionsBySeat).map(Number);
    if (eligibleSeats.length === 0) {
      this.advanceToNextTurn(seat);
      return { ok: true };
    }

    this.subPhase = 'CLAIM_WINDOW';
    this.claimState = {
      fromSeat: seat,
      discardEntry: entry,
      tile,
      optionsBySeat,
      responses: {}
    };

    this._setTimer(this.fastTimers ? 600 : 12000, () => {
      if (this.subPhase !== 'CLAIM_WINDOW' || !this.claimState) return;
      for (const s of Object.keys(this.claimState.optionsBySeat).map(Number)) {
        if (!this.claimState.responses[s]) {
          this.submitClaim(s, 'pass');
        }
      }
    });

    const { runBotClaim } = require('./bot');
    for (const s of eligibleSeats) {
      if (this.players[s].isBot) {
        this._scheduleBot(500, () => runBotClaim(this, s));
      }
    }

    this._emitUpdate({ type: 'discard', seat, tile, silenced });
    return { ok: true };
  }

  submitClaim(seat, action, extra = {}) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'CLAIM_WINDOW' || !this.claimState) {
      return { ok: false, error: '当前没有可响应的吃碰杠胡' };
    }
    const cs = this.claimState;
    const opts = cs.optionsBySeat[seat];
    if (!opts) return { ok: false, error: '你无需响应此弃牌' };
    if (cs.responses[seat]) return { ok: false, error: '你已提交响应' };

    if (action === 'hu' && !opts.canHu) return { ok: false, error: '不满足胡牌条件' };
    if (action === 'gang' && !opts.canGang) return { ok: false, error: '不满足明杠条件' };
    if (action === 'peng' && !opts.canPeng) return { ok: false, error: '不满足碰牌条件' };
    if (action === 'chi' && opts.chiCombos.length === 0) return { ok: false, error: '不满足吃牌条件' };
    if (!['hu', 'gang', 'peng', 'chi', 'pass'].includes(action)) {
      return { ok: false, error: '未知操作' };
    }

    cs.responses[seat] = { action, extra };
    this._tryResolveClaims();
    return { ok: true };
  }

  _tryResolveClaims() {
    const cs = this.claimState;
    if (!cs) return;
    const eligibleSeats = Object.keys(cs.optionsBySeat).map(Number);

    // 1. Wait until all players who CAN Hu have decided (to allow 一炮多响!)
    const undecidedHuSeats = eligibleSeats.filter(
      (s) => cs.optionsBySeat[s].canHu && !cs.responses[s]
    );
    if (undecidedHuSeats.length > 0) {
      this._emitUpdate();
      return;
    }

    // All potential Hu players have responded: check if anyone chose Hu
    const huSeats = eligibleSeats.filter((s) => cs.responses[s]?.action === 'hu');
    if (huSeats.length > 0) {
      this._clearTimer();
      cs.discardEntry.claimed = true;
      const isEarthly = this.turnCount === 0 && !this.anyMeldOrSkill && cs.fromSeat === this.dealerSeat;
      const winners = huSeats.map((s) => {
        const pl = this.players[s];
        const evalRes = evaluateWin(pl.hand, pl.melds, cs.tile, {
          isSelfDraw: false,
          isLastWallTile: this.wall.length === 0,
          isEarthly,
          fortuneBuff: pl.fortuneActiveThisTurn || pl.fortuneTurns > 0
        });
        return { seat: s, evalRes, winTile: cs.tile };
      });
      this.claimState = null;
      this._settleWin({
        winType: 'discard',
        fromSeat: cs.fromSeat,
        winners
      });
      return;
    }

    // 2. No Hu. Check Peng / Gang seats
    const undecidedPengGang = eligibleSeats.filter(
      (s) => (cs.optionsBySeat[s].canPeng || cs.optionsBySeat[s].canGang) && !cs.responses[s]
    );
    if (undecidedPengGang.length > 0) {
      this._emitUpdate();
      return;
    }

    const gangSeat = eligibleSeats.find((s) => cs.responses[s]?.action === 'gang');
    if (gangSeat !== undefined) {
      this._clearTimer();
      this._executeClaimGang(gangSeat, cs);
      return;
    }

    const pengSeat = eligibleSeats.find((s) => cs.responses[s]?.action === 'peng');
    if (pengSeat !== undefined) {
      this._clearTimer();
      this._executeClaimPeng(pengSeat, cs);
      return;
    }

    // 3. Check Chi seats
    const undecidedAny = eligibleSeats.filter((s) => !cs.responses[s]);
    if (undecidedAny.length > 0) {
      this._emitUpdate();
      return;
    }

    const chiSeat = eligibleSeats.find((s) => cs.responses[s]?.action === 'chi');
    if (chiSeat !== undefined) {
      this._clearTimer();
      this._executeClaimChi(chiSeat, cs, cs.responses[chiSeat].extra);
      return;
    }

    // Everyone passed
    this._clearTimer();
    const fromSeat = cs.fromSeat;
    this.claimState = null;
    this.advanceToNextTurn(fromSeat);
  }

  _executeClaimGang(seat, cs) {
    cs.discardEntry.claimed = true;
    const p = this.players[seat];
    const matching = p.hand.filter((t) => t.code === cs.tile.code).slice(0, 3);
    const idSet = new Set(matching.map((t) => t.id));
    p.hand = sortTiles(p.hand.filter((t) => !idSet.has(t.id)));
    p.melds.push({
      type: 'gang',
      code: cs.tile.code,
      tiles: [...matching, cs.tile],
      fromSeat: cs.fromSeat
    });
    this.anyMeldOrSkill = true;
    this.claimState = null;
    this.actionBanner = { seat, label: '杠', detail: cs.tile.name };
    this._addLog(`🀄 【${p.nickname}】明杠【${cs.tile.name}】，从岭上补牌！`);

    const drawn = this.drawTileForSeat(seat, { fromTail: true, isGangDraw: true });
    if (drawn) {
      this._emitUpdate({ type: 'meld', meldType: 'gang', seat, code: cs.tile.code });
    }
  }

  _executeClaimPeng(seat, cs) {
    cs.discardEntry.claimed = true;
    const p = this.players[seat];
    const matching = p.hand.filter((t) => t.code === cs.tile.code).slice(0, 2);
    const idSet = new Set(matching.map((t) => t.id));
    p.hand = sortTiles(p.hand.filter((t) => !idSet.has(t.id)));
    p.melds.push({
      type: 'peng',
      code: cs.tile.code,
      tiles: [...matching, cs.tile],
      fromSeat: cs.fromSeat
    });
    this.anyMeldOrSkill = true;
    this.claimState = null;
    this.currentTurn = seat;
    this.subPhase = 'TURN_ACTION';
    this.actionBanner = { seat, label: '碰', detail: cs.tile.name };
    this._addLog(`🀄 【${p.nickname}】碰了【${cs.tile.name}】！`);
    this._startTurnActionTimer();
    this._emitUpdate({ type: 'meld', meldType: 'peng', seat, code: cs.tile.code });
  }

  _executeClaimChi(seat, cs, extra = {}) {
    cs.discardEntry.claimed = true;
    const p = this.players[seat];
    const combos = cs.optionsBySeat[seat].chiCombos;
    let chosenPair = combos[0];
    if (Array.isArray(extra.tileIds) && extra.tileIds.length === 2) {
      const reqIds = extra.tileIds.map(Number);
      const matchCombo = combos.find(
        (c) => (c[0].id === reqIds[0] && c[1].id === reqIds[1]) || (c[0].id === reqIds[1] && c[1].id === reqIds[0])
      );
      if (matchCombo) chosenPair = matchCombo;
    }

    const idSet = new Set(chosenPair.map((t) => t.id));
    const handPairTiles = p.hand.filter((t) => idSet.has(t.id));
    p.hand = sortTiles(p.hand.filter((t) => !idSet.has(t.id)));
    const meldTiles = sortTiles([...handPairTiles, cs.tile]);

    p.melds.push({
      type: 'chi',
      code: meldTiles[0].code,
      tiles: meldTiles,
      fromSeat: cs.fromSeat
    });
    this.anyMeldOrSkill = true;
    this.claimState = null;
    this.currentTurn = seat;
    this.subPhase = 'TURN_ACTION';
    this.actionBanner = { seat, label: '吃', detail: meldTiles.map((t) => t.name).join('') };
    this._addLog(`🀄 【${p.nickname}】吃牌组成【${meldTiles.map((t) => t.name).join('·')}】！`);
    this._startTurnActionTimer();
    this._emitUpdate({ type: 'meld', meldType: 'chi', seat });
  }

  // ================= 5. HEX SKILL CARDS & 无懈可击 COUNTERPLAY =================
  castSkill(seat, instanceId, payload = {}) {
    const p = this.players[seat];
    if (!p) return { ok: false, error: '无效座位' };
    const cardInst = p.skills.find((s) => s.instanceId === instanceId);
    if (!cardInst) return { ok: false, error: '未持有该海克斯技能牌' };

    const check = validateSkillCast(this, seat, cardInst, payload);
    if (!check.ok) return check;

    const meta = getSkillById(cardInst.cardId);
    cardInst.used = true;
    p.usedSkills.push(meta.id);
    this.anyMeldOrSkill = true;

    let targetSeat = payload?.targetSeat !== undefined ? Number(payload.targetSeat) : null;
    if (!Number.isInteger(targetSeat)) targetSeat = null;

    // Check if any OTHER player holds an unused 【无懈可击】
    const counterHolders = meta.counterable
      ? this.players
          .filter((pl) => pl.seat !== seat && pl.skills.some((sk) => sk.cardId === 'nullify' && !sk.used))
          .map((pl) => pl.seat)
      : [];

    if (counterHolders.length > 0) {
      this.subPhase = 'SKILL_COUNTER_WINDOW';
      this.pendingSkill = {
        casterSeat: seat,
        cardInst,
        meta,
        payload,
        targetSeat,
        counterChain: [],
        lastActorSeat: seat,
        activeResponderSeats: counterHolders,
        passedSeats: []
      };

      const targetText = targetSeat !== null ? `（目标：${this.players[targetSeat].nickname}）` : '';
      this._addLog(`⚡ 【${p.nickname}】发动海克斯技能【${meta.name}】${targetText}！等待【无懈可击】响应...`);
      this._startCounterWindowTimer();
      this._emitUpdate({
        type: 'skill_cast_pending',
        seat,
        skillId: meta.id,
        skillName: meta.name,
        targetSeat
      });
      return { ok: true, pendingCounter: true };
    }

    return this._finalizeSkillExecution(seat, cardInst, meta, payload);
  }

  _startCounterWindowTimer() {
    const ps = this.pendingSkill;
    if (!ps) return;
    this._setTimer(this.fastTimers ? 450 : 6500, () => {
      if (this.subPhase !== 'SKILL_COUNTER_WINDOW' || !this.pendingSkill) return;
      for (const s of [...this.pendingSkill.activeResponderSeats]) {
        if (!this.pendingSkill.passedSeats.includes(s)) {
          this.respondSkillCounter(s, 'pass');
        }
      }
    });

    const { runBotCounter } = require('./bot');
    for (const s of ps.activeResponderSeats) {
      if (this.players[s].isBot) {
        this._scheduleBot(450, () => runBotCounter(this, s));
      }
    }
  }

  respondSkillCounter(seat, decision) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'SKILL_COUNTER_WINDOW' || !this.pendingSkill) {
      return { ok: false, error: '当前不在技能反制响应窗口' };
    }
    const ps = this.pendingSkill;
    if (!ps.activeResponderSeats.includes(seat)) {
      return { ok: false, error: '当前无需你响应无懈可击' };
    }

    if (decision === 'nullify') {
      const p = this.players[seat];
      const nullifyInst = p.skills.find((sk) => sk.cardId === 'nullify' && !sk.used);
      if (!nullifyInst) {
        return { ok: false, error: '你没有可用的【无懈可击】' };
      }

      this._clearTimer();
      nullifyInst.used = true;
      p.usedSkills.push('nullify');
      ps.counterChain.push({ seat, nickname: p.nickname });
      ps.lastActorSeat = seat;

      const isCounteringCounter = ps.counterChain.length > 1;
      this.actionBanner = { seat, label: '无懈可击', detail: isCounteringCounter ? '反制无懈！' : `抵消${ps.meta.name}` };
      this._addLog(
        isCounteringCounter
          ? `🛡️ 【${p.nickname}】打出【无懈可击】反制了上一张无懈可击！【${ps.meta.name}】重新生效中！`
          : `🛡️ 【${p.nickname}】打出【无懈可击】，试图抵消【${ps.meta.name}】！`
      );

      // Check if anyone OTHER than `seat` still holds an unused 【无懈可击】 for counter-counter!
      const nextHolders = this.players
        .filter((pl) => pl.seat !== seat && pl.skills.some((sk) => sk.cardId === 'nullify' && !sk.used))
        .map((pl) => pl.seat);

      if (nextHolders.length > 0) {
        ps.activeResponderSeats = nextHolders;
        ps.passedSeats = [];
        this._startCounterWindowTimer();
        this._emitUpdate({ type: 'skill_countered', seat, chainLength: ps.counterChain.length });
        return { ok: true };
      }

      return this._resolveCounterChain();
    }

    // Pass
    if (!ps.passedSeats.includes(seat)) {
      ps.passedSeats.push(seat);
    }
    if (ps.activeResponderSeats.every((s) => ps.passedSeats.includes(s))) {
      this._clearTimer();
      return this._resolveCounterChain();
    }
    this._emitUpdate();
    return { ok: true };
  }

  _resolveCounterChain() {
    const ps = this.pendingSkill;
    this.pendingSkill = null;

    if (ps.counterChain.length % 2 === 1) {
      // Nullified!
      const lastCounter = ps.counterChain[ps.counterChain.length - 1];
      this._addLog(`✨ 【${lastCounter.nickname}】的【无懈可击】生效！【${this.players[ps.casterSeat].nickname}】的【${ps.meta.name}】已被彻底抵消！`);
      this.subPhase = 'TURN_ACTION';
      this._startTurnActionTimer();
      this._emitUpdate({
        type: 'skill_nullified',
        casterSeat: ps.casterSeat,
        bySeat: lastCounter.seat,
        skillName: ps.meta.name
      });
      return { ok: true, nullified: true };
    }

    return this._finalizeSkillExecution(ps.casterSeat, ps.cardInst, ps.meta, ps.payload);
  }

  _finalizeSkillExecution(seat, cardInst, meta, payload) {
    const res = executeSkillEffect(this, seat, cardInst, payload);
    this.actionBanner = { seat, label: meta.name, detail: meta.tierLabel };
    if (res.summary) {
      this._addLog(res.summary);
    }

    if (res.needsSubPrompt && this.subPhase === 'SKILL_SUBPROMPT') {
      this._setTimer(this.fastTimers ? 500 : 16000, () => {
        this.resolveSkillSubPrompt(seat, {});
      });
      if (this.players[seat].isBot) {
        const { runBotSubPrompt } = require('./bot');
        this._scheduleBot(450, () => runBotSubPrompt(this, seat));
      }
    } else {
      this.subPhase = 'TURN_ACTION';
      this._startTurnActionTimer();
    }

    this._emitUpdate({
      type: 'skill_resolved',
      seat,
      skillId: meta.id,
      skillName: meta.name,
      tier: meta.tier,
      summary: res.summary,
      privateNote: res.privateNote,
      privateBySeat: res.privateBySeat
    });
    return { ok: true };
  }

  resolveSkillSubPrompt(seat, payload = {}) {
    if (this.phase !== 'PLAYING' || this.subPhase !== 'SKILL_SUBPROMPT' || !this.skillPrompt) {
      return { ok: false, error: '当前无待确认的技能选牌' };
    }
    if (this.skillPrompt.seat !== seat) {
      return { ok: false, error: '非当前技能操作者' };
    }

    this._clearTimer();
    const sp = this.skillPrompt;
    const p = this.players[seat];

    if (sp.type === 'astral_peek') {
      if (payload.wallTileId !== undefined && payload.handTileId !== undefined) {
        const wIdx = this.wall.findIndex((t) => t.id === Number(payload.wallTileId));
        const hIdx = p.hand.findIndex((t) => t.id === Number(payload.handTileId));
        if (wIdx !== -1 && wIdx < 4 && hIdx !== -1) {
          const wallTile = this.wall[wIdx];
          this.wall[wIdx] = p.hand[hIdx];
          p.hand[hIdx] = wallTile;
          p.hand = sortTiles(p.hand);
          p.lastDrawnTileId = wallTile.id;
          this._addLog(`🔮 【${p.nickname}】完成【观星占卜】，与牌墙秘密置换了 1 张天机牌！`);
        }
      } else {
        this._addLog(`🔮 【${p.nickname}】完成【观星占卜】，未做换牌。`);
      }
    } else if (sp.type === 'bountiful_harvest') {
      const swaps = Array.isArray(payload.swaps) ? payload.swaps.slice(0, 2) : [];
      const takenNames = [];
      for (const sw of swaps) {
        const rIdx = sp.revealedTiles.findIndex((t) => t.id === Number(sw.revealedTileId));
        const hIdx = p.hand.findIndex((t) => t.id === Number(sw.handTileId));
        if (rIdx !== -1 && hIdx !== -1) {
          const revTile = sp.revealedTiles[rIdx];
          sp.revealedTiles[rIdx] = p.hand[hIdx];
          p.hand[hIdx] = revTile;
          takenNames.push(revTile.name);
          p.lastDrawnTileId = revTile.id;
        }
      }
      p.hand = sortTiles(p.hand);
      this.wall.push(...sp.revealedTiles);
      const { shuffleArray } = require('./tiles');
      shuffleArray(this.wall);
      this._addLog(
        takenNames.length > 0
          ? `🌾 【${p.nickname}】在【五谷丰登】中换入了【${takenNames.join('、')}】，余牌已洗回牌墙！`
          : `🌾 【${p.nickname}】在【五谷丰登】中未换牌，明牌已洗回牌墙。`
      );
    }

    this.skillPrompt = null;
    this.subPhase = 'TURN_ACTION';
    this._startTurnActionTimer();
    this._emitUpdate({ type: 'skill_subprompt_done', seat });
    return { ok: true };
  }

  // ================= 6. SETTLEMENT =================
  _settleWin({ winType, fromSeat = null, winners }) {
    this._clearTimer();
    this.phase = 'SETTLEMENT';
    this.subPhase = 'FINISHED';

    const beanDeltas = [0, 0, 0, 0];
    const winnerDetails = [];

    for (const w of winners) {
      const winner = this.players[w.seat];
      const { fans, totalFan, multiplier } = w.evalRes;

      if (winType === 'self_draw') {
        // Every other player pays baseScore * multiplier
        let totalGain = 0;
        for (let s = 0; s < 4; s++) {
          if (s === w.seat) continue;
          let pay = this.baseScore * multiplier;
          beanDeltas[s] -= pay;
          totalGain += pay;
        }
        beanDeltas[w.seat] += totalGain;
      } else {
        // Discarder / robbed gang player pays
        const loser = this.players[fromSeat];
        let extraRiskFan = (loser.fortuneActiveThisTurn || loser.fortuneTurns > 0) ? 1 : 0;
        let effMult = multiplier + extraRiskFan * 2;
        let pay = this.baseScore * effMult * 2;
        if (loser.swapShield) {
          pay = Math.round(pay * 0.5);
        }
        beanDeltas[fromSeat] -= pay;
        beanDeltas[w.seat] += pay;
      }

      winnerDetails.push({
        seat: w.seat,
        nickname: winner.nickname,
        avatar: winner.avatar,
        winTile: w.winTile,
        fans,
        totalFan,
        multiplier
      });
    }

    for (let s = 0; s < 4; s++) {
      this.players[s].beans = Math.max(0, this.players[s].beans + beanDeltas[s]);
    }

    const winLabel =
      winType === 'self_draw'
        ? '自摸胡牌'
        : winType === 'robbing_kong'
          ? '抢杠胡牌'
          : winners.length > 1
            ? '一炮多响'
            : '点炮胡牌';

    this.settlement = {
      isDraw: false,
      winType,
      winLabel,
      fromSeat,
      winners: winnerDetails,
      beanDeltas,
      players: this.players.map((pl, idx) => ({
        seat: idx,
        userId: pl.userId,
        isBot: pl.isBot,
        nickname: pl.nickname,
        avatar: pl.avatar,
        wind: pl.wind,
        beans: pl.beans,
        beanDelta: beanDeltas[idx],
        hand: pl.hand,
        melds: pl.melds,
        usedSkills: pl.usedSkills
      }))
    };

    const names = winnerDetails.map((w) => `【${w.nickname}】(${w.fans.map((f) => f.name).join('·')} ${w.totalFan}番)`).join('、');
    this._addLog(`🏆 牌局结束！${winLabel}：${names}！`);
    this._emitUpdate({ type: 'settlement', settlement: this.settlement });
    this.emit('finished', this.settlement);
  }

  _settleExhaustiveDraw() {
    this._clearTimer();
    this.phase = 'SETTLEMENT';
    this.subPhase = 'FINISHED';

    // 查叫 (Tenpai bonus)
    const tenpaiSeats = [];
    const nonTenpaiSeats = [];
    for (const p of this.players) {
      const waits = getTingTiles(p.hand, p.melds);
      if (waits.length > 0) tenpaiSeats.push(p.seat);
      else nonTenpaiSeats.push(p.seat);
    }

    const beanDeltas = [0, 0, 0, 0];
    if (tenpaiSeats.length > 0 && nonTenpaiSeats.length > 0) {
      const penaltyPerLoser = this.baseScore * tenpaiSeats.length;
      const gainPerWinner = this.baseScore * nonTenpaiSeats.length;
      for (const s of nonTenpaiSeats) beanDeltas[s] -= penaltyPerLoser;
      for (const s of tenpaiSeats) beanDeltas[s] += gainPerWinner;
    }

    for (let s = 0; s < 4; s++) {
      this.players[s].beans = Math.max(0, this.players[s].beans + beanDeltas[s]);
    }

    this.settlement = {
      isDraw: true,
      winType: 'exhaustive_draw',
      winLabel: '荒庄流局（查叫结算）',
      fromSeat: null,
      winners: [],
      tenpaiSeats,
      beanDeltas,
      players: this.players.map((pl, idx) => ({
        seat: idx,
        userId: pl.userId,
        isBot: pl.isBot,
        nickname: pl.nickname,
        avatar: pl.avatar,
        wind: pl.wind,
        beans: pl.beans,
        beanDelta: beanDeltas[idx],
        hand: pl.hand,
        melds: pl.melds,
        usedSkills: pl.usedSkills
      }))
    };

    this._addLog('🌊 牌墙摸尽，荒庄流局！已按听牌查叫结算欢乐豆。');
    this._emitUpdate({ type: 'settlement', settlement: this.settlement });
    this.emit('finished', this.settlement);
  }

  // ================= 7. PER-VIEWER STATE SERIALIZATION =================
  getStateForSeat(viewerSeat) {
    const isFinished = this.phase === 'SETTLEMENT';
    const me = viewerSeat !== null && viewerSeat >= 0 && viewerSeat < 4 ? this.players[viewerSeat] : null;

    // Self actions if it's viewer's turn
    let selfActions = null;
    if (me && this.phase === 'PLAYING') {
      if (this.subPhase === 'TURN_ACTION' && this.currentTurn === viewerSeat) {
        const counts = new Map();
        for (const t of me.hand) counts.set(t.code, (counts.get(t.code) || 0) + 1);
        const concealedGangs = [];
        if (this.wall.length > 0) {
          for (const [code, cnt] of counts.entries()) {
            if (cnt === 4) concealedGangs.push(code);
          }
        }
        const addedGangs = [];
        if (this.wall.length > 0) {
          for (const m of me.melds) {
            if (m.type === 'peng' && counts.get(m.code) >= 1) {
              addedGangs.push(m.code);
            }
          }
        }
        selfActions = {
          canSelfHu: canWin(me.hand, me.melds),
          concealedGangs,
          addedGangs,
          tingHints: getDiscardTingHints(me.hand, me.melds)
        };
      }
    }

    // Current waiting Tenpai tiles when off-turn (13-tile equivalent)
    const myTingWaits =
      me && this.phase === 'PLAYING' && me.hand.length + me.melds.length * 3 === 13
        ? getTingTiles(me.hand, me.melds)
        : [];

    // Claim prompt for viewer
    let claimPrompt = null;
    if (me && this.subPhase === 'CLAIM_WINDOW' && this.claimState) {
      const opts = this.claimState.optionsBySeat[viewerSeat];
      if (opts && !this.claimState.responses[viewerSeat]) {
        claimPrompt = {
          fromSeat: this.claimState.fromSeat,
          tile: this.claimState.tile,
          ...opts
        };
      }
    }

    // Robbing Kong prompt for viewer
    let robbingKongPrompt = null;
    if (me && this.subPhase === 'ROBBING_KONG_WINDOW' && this.robbingKongState) {
      if (
        this.robbingKongState.eligibleSeats.includes(viewerSeat) &&
        !this.robbingKongState.responses[viewerSeat]
      ) {
        robbingKongPrompt = {
          fromSeat: this.robbingKongState.gangSeat,
          tile: this.robbingKongState.tile
        };
      }
    }

    // Skill Counter (无懈可击) prompt for viewer
    let counterPrompt = null;
    if (this.subPhase === 'SKILL_COUNTER_WINDOW' && this.pendingSkill) {
      const ps = this.pendingSkill;
      const canCounter =
        me &&
        ps.activeResponderSeats.includes(viewerSeat) &&
        !ps.passedSeats.includes(viewerSeat) &&
        me.skills.some((sk) => sk.cardId === 'nullify' && !sk.used);
      counterPrompt = {
        casterSeat: ps.casterSeat,
        casterName: this.players[ps.casterSeat].nickname,
        skillId: ps.meta.id,
        skillName: ps.meta.name,
        skillTier: ps.meta.tier,
        targetSeat: ps.targetSeat,
        targetName: ps.targetSeat !== null ? this.players[ps.targetSeat].nickname : null,
        counterChain: ps.counterChain,
        canCounter
      };
    }

    // Skill Sub-Prompt (观星占卜 private vs 五谷丰登 public)
    let skillSubPrompt = null;
    if (this.subPhase === 'SKILL_SUBPROMPT' && this.skillPrompt) {
      const sp = this.skillPrompt;
      if (sp.type === 'astral_peek') {
        skillSubPrompt = {
          type: 'astral_peek',
          seat: sp.seat,
          isMine: viewerSeat === sp.seat,
          peekTiles: viewerSeat === sp.seat ? sp.peekTiles : []
        };
      } else if (sp.type === 'bountiful_harvest') {
        skillSubPrompt = {
          type: 'bountiful_harvest',
          seat: sp.seat,
          isMine: viewerSeat === sp.seat,
          revealedTiles: sp.revealedTiles
        };
      }
    }

    return {
      roomCode: this.roomCode,
      baseScore: this.baseScore,
      phase: this.phase,
      subPhase: this.subPhase,
      dealerSeat: this.dealerSeat,
      currentTurn: this.currentTurn,
      turnDir: this.turnDir,
      wallCount: this.wall.length,
      viewerSeat,
      deadlineMs: Math.max(0, this.phaseDeadline - Date.now()),
      lastDiscard: this.lastDiscard,
      recentClaimableDiscards: this.getRecentClaimableDiscards(6),
      actionBanner: this.actionBanner,
      logs: this.logs.slice(-20),
      players: this.players.map((pl) => {
        const isViewer = pl.seat === viewerSeat;
        return {
          seat: pl.seat,
          wind: pl.wind,
          userId: pl.userId,
          nickname: pl.nickname,
          avatar: pl.avatar,
          beans: pl.beans,
          isBot: pl.isBot,
          online: pl.online,
          handCount: pl.hand.length,
          hand: isViewer || isFinished ? pl.hand : null,
          lastDrawnTileId: isViewer ? pl.lastDrawnTileId : null,
          melds: pl.melds.map((m) => ({
            type: m.type,
            code: m.code,
            fromSeat: m.fromSeat,
            tiles: m.type === 'angang' && !isViewer && !isFinished
              ? m.tiles.map((_, idx) => (idx === 3 ? m.tiles[3] : { hidden: true }))
              : m.tiles
          })),
          discards: pl.discards,
          draftStep: pl.draftStep,
          currentDraftChoices:
            isViewer && this.phase === 'HEX_DRAFT' && pl.draftStep < 3
              ? pl.draftRounds[pl.draftStep]
              : null,
          skillsCount: pl.skills.length,
          unusedSkillsCount: pl.skills.filter((s) => !s.used).length,
          skills: isViewer || isFinished
            ? pl.skills
            : pl.skills.map((s) => ({
                used: s.used,
                cardId: s.used ? s.cardId : null
              })),
          buffs: {
            silenceNextDiscard: pl.silenceNextDiscard,
            fortuneTurns: pl.fortuneTurns,
            eastWindTurnBonus: pl.eastWindTurnBonus,
            swapShield: pl.swapShield
          }
        };
      }),
      selfActions,
      myTingWaits,
      claimPrompt,
      robbingKongPrompt,
      counterPrompt,
      skillSubPrompt,
      settlement: this.settlement
    };
  }
}

module.exports = { MahjongMatch };
