'use strict';

const crypto = require('node:crypto');
const { polarCode, shuffleArray, sortTiles } = require('./tiles');
const { canWin } = require('./evaluator');

/**
 * Helper: score how connected/valuable a tile is inside `hand` (higher = better to keep)
 */
function scoreTileKeep(hand, tile) {
  let val = 0;
  for (const other of hand) {
    if (other.id === tile.id) continue;
    if (other.code === tile.code) val += 16;
    else if (tile.suit !== 'z' && other.suit === tile.suit) {
      const diff = Math.abs(other.num - tile.num);
      if (diff === 1) val += 8;
      else if (diff === 2) val += 4;
      else val += 0.5;
    }
  }
  if (tile.suit !== 'z' && tile.num >= 3 && tile.num <= 7) val += 2;
  return val;
}

function pickWeakestTiles(hand, count = 1) {
  return [...hand]
    .sort((a, b) => scoreTileKeep(hand, a) - scoreTileKeep(hand, b))
    .slice(0, count);
}

/**
 * 12 Balanced LoL-Hextech-Style Mahjong Skill Cards
 * Streamlined micro-tags (<= 16 chars per tag) for instant mobile readability:
 * - triggerScene (触发场景)
 * - triggerTiming (触发时机)
 * - triggerEffect (触发结果)
 * - castMode: 'passive_shield' | 'instant' | 'target_opponent' | 'target_any' | 'tile_delta'
 */
const SKILL_CARDS = [
  // ================= 白银海克斯 (Silver Tier) =================
  {
    id: 'nullify',
    name: '无懈可击',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'shield',
    tagline: '自动力场护盾 · 瞬碎敌方奇谋',
    triggerScene: '对手对你或全场施放技能时',
    triggerTiming: '被技能波及时 · 自动护体触发',
    triggerEffect: '自动震碎并抵消该次技能效果',
    counterable: false,
    isReactiveCounter: true,
    castMode: 'passive_shield'
  },
  {
    id: 'astral_peek',
    name: '观星占卜',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'eye',
    tagline: '星盘透视 · 摸牌先知',
    triggerScene: '牌墙余≥3且急需窥探关键张',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '浮现牌墙顶3张，点选秒换手牌',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'instant'
  },
  {
    id: 'graveyard_recall',
    name: '借尸还魂',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'hourglass',
    tagline: '牌河拾遗 · 秒捡刚弃好牌',
    triggerScene: '桌上刚打出的最新弃牌有用',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '捡回最新弃牌，替出选中废牌',
    counterable: true,
    isGlobalDisrupt: false,
    isReactiveCounter: false,
    castMode: 'instant'
  },
  {
    id: 'tile_transmute',
    name: '偷梁换柱',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'alchemy',
    tagline: '齿轮变奏 · 数牌邻点微调',
    triggerScene: '手中数牌差1点即可连顺成刻',
    triggerTiming: '选中数牌后 · 点牌顶±1瞬变',
    triggerEffect: '与牌墙真牌置换为同花色±1牌',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'tile_delta'
  },

  // ================= 黄金海克斯 (Gold Tier) =================
  {
    id: 'sleight_of_hand',
    name: '顺手牵羊',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'hand',
    tagline: '探囊取物 · 点头像秒换暗牌',
    triggerScene: '对手牌顺 / 己方有废牌要塞',
    triggerTiming: '己方回合 · 点对手头像即放',
    triggerEffect: '抽其1暗牌，将选中废牌塞给TA',
    counterable: true,
    isGlobalDisrupt: false,
    isReactiveCounter: false,
    castMode: 'target_opponent'
  },
  {
    id: 'silence_discard',
    name: '釜底抽薪',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'lock',
    tagline: '禁鸣锁链 · 封锁吃碰明杠',
    triggerScene: '准备打危险生张怕别人吃碰',
    triggerTiming: '己方出牌前 · 一键瞬发',
    triggerEffect: '本巡打出的牌禁全场吃碰明杠',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'instant'
  },
  {
    id: 'bountiful_harvest',
    name: '五谷丰登',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'chest',
    tagline: '开仓亮宝 · 智能择优双换',
    triggerScene: '余牌≥5且手牌散张多需提速',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '翻5张明牌自动为你择优换2张',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'instant'
  },
  {
    id: 'borrow_east_wind',
    name: '借东风',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'wind',
    tagline: '乘风换牌 · 岭上重铸加番',
    triggerScene: '余牌≥4且手握孤立废牌需冲刺',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '重铸2张废牌，本巡自摸+1番',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'instant'
  },

  // ================= 棱彩海克斯 (Prismatic Tier) =================
  {
    id: 'polarity_reversal',
    name: '两极反转',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'reversal',
    tagline: '乾坤逆流 · 风向与数牌翻转',
    triggerScene: '需颠倒上下家或镜像翻转数牌',
    triggerTiming: '己方回合 · 点任意玩家头像',
    triggerEffect: '顺逆风向反转 + 目标数牌1↔9',
    counterable: true,
    isGlobalDisrupt: true,
    isReactiveCounter: false,
    castMode: 'target_any'
  },
  {
    id: 'hand_swap',
    name: '移形换影',
    tier: 'prismatic',
    tierLabel: '黄金/棱彩奇谋 · 棱彩海克斯',
    icon: 'swap',
    tagline: '偷天换日 · 整副暗牌互换',
    triggerScene: '余牌≥44中前期看准对手好牌',
    triggerTiming: '己方回合 · 点对手头像即放',
    triggerEffect: '等量暗牌整体互换(对方获减伤)',
    counterable: true,
    isGlobalDisrupt: false,
    isReactiveCounter: false,
    castMode: 'target_opponent'
  },
  {
    id: 'four_wind_carousel',
    name: '乾坤大挪移',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'carousel',
    tagline: '四风轮转 · 全场暗牌大洗牌',
    triggerScene: '余牌≥40多人在听牌需搅局',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '四家各抽3张暗牌向下家轮转',
    counterable: true,
    isGlobalDisrupt: true,
    isReactiveCounter: false,
    castMode: 'instant'
  },
  {
    id: 'fortunes_favor',
    name: '鸿运当头',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'crown',
    tagline: '气运加冕 · 择优摸牌与番暴击',
    triggerScene: '手牌接近听牌准备发起总攻',
    triggerTiming: '己方回合 · 一键瞬发',
    triggerEffect: '3回合择优摸牌且胡牌+2番',
    counterable: false,
    isReactiveCounter: false,
    castMode: 'instant'
  }
];

// Normalize tierLabel on hand_swap cleanly
SKILL_CARDS.find((c) => c.id === 'hand_swap').tierLabel = '棱彩海克斯';

const SKILL_MAP = new Map(SKILL_CARDS.map((c) => [c.id, c]));

function getSkillById(id) {
  return SKILL_MAP.get(id) || null;
}

/**
 * Single-Screen 3-Card Hextech Loadout + 1 Free Reroll Backup per Slot!
 * Slot 0: Silver | Slot 1: Gold | Slot 2: Prismatic
 */
function generateHexLoadoutWithRerolls(seat) {
  const silvers = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'silver'));
  const golds = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'gold'));
  const prismatics = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'prismatic'));

  const initialIds = [silvers[0].id, golds[0].id, prismatics[0].id];
  const backupIds = [silvers[1].id, golds[1].id, prismatics[1].id];

  const skills = initialIds.map((cardId, idx) => ({
    instanceId: `s${seat}_${idx}_${cardId}`,
    cardId,
    used: false,
    rerolled: false,
    autoShield: cardId === 'nullify'
  }));

  return { skills, backupIds };
}

/**
 * Validate whether a player can currently cast a skill card (zero-modal streamlined checks).
 */
function validateSkillCast(match, seat, cardInst, payload = {}) {
  const meta = getSkillById(cardInst.cardId);
  if (!meta) return { ok: false, error: '未知技能牌' };
  if (cardInst.used) return { ok: false, error: '该技能牌本局已使用过' };

  if (meta.isReactiveCounter) {
    return { ok: false, error: '【无懈可击】为自动护盾，被敌方技能针对时自动触发' };
  }

  if (match.phase !== 'PLAYING' || match.subPhase !== 'TURN_ACTION' || match.currentTurn !== seat) {
    return { ok: false, error: '请在轮到你的回合（出牌前）施放技能' };
  }

  const player = match.players[seat];

  switch (meta.id) {
    case 'astral_peek':
      if (match.wall.length < 3) return { ok: false, error: '牌墙余牌不足 3 张' };
      return { ok: true };

    case 'graveyard_recall': {
      const pool = match.getRecentClaimableDiscards(6);
      if (pool.length === 0) return { ok: false, error: '牌河中暂无可捡回的弃牌' };
      return { ok: true };
    }

    case 'tile_transmute': {
      if (match.wall.length < 2) return { ok: false, error: '牌墙余牌不足' };
      let tile = player.hand.find((t) => t.id === Number(payload.tileId));
      if (!tile) tile = player.hand.find((t) => t.suit !== 'z');
      if (!tile || tile.suit === 'z') return { ok: false, error: '请先点选一张万/筒/条序数手牌' };
      const delta = Number(payload.delta) === -1 ? -1 : 1;
      const nextNum = tile.num + delta;
      if (nextNum < 1 || nextNum > 9) return { ok: false, error: '序数牌不能超出 1~9 范围' };
      return { ok: true };
    }

    case 'sleight_of_hand': {
      const targetSeat = Number(payload.targetSeat);
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3 || targetSeat === seat) {
        return { ok: false, error: '请点击牌桌上的一名目标对手头像' };
      }
      if (match.players[targetSeat].hand.length < 2) {
        return { ok: false, error: '目标对手暗牌不足 2 张' };
      }
      return { ok: true };
    }

    case 'silence_discard':
      if (player.silenceNextDiscard) return { ok: false, error: '本回合已激活禁鸣锁链' };
      return { ok: true };

    case 'bountiful_harvest':
      if (match.wall.length < 5) return { ok: false, error: '牌墙余牌不足 5 张' };
      return { ok: true };

    case 'borrow_east_wind':
      if (match.wall.length < 4) return { ok: false, error: '牌墙余牌不足 4 张' };
      return { ok: true };

    case 'polarity_reversal': {
      const targetSeat = payload.targetSeat !== undefined ? Number(payload.targetSeat) : seat;
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3) {
        return { ok: false, error: '请点击任意一名玩家的头像' };
      }
      return { ok: true };
    }

    case 'hand_swap': {
      if (match.wall.length < 44) {
        return { ok: false, error: '【移形换影】仅限余牌 ≥ 44 张的中前期使用' };
      }
      const targetSeat = Number(payload.targetSeat);
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3 || targetSeat === seat) {
        return { ok: false, error: '请点击牌桌上要互换牌型的对手头像' };
      }
      if (player.hand.length < 2 || match.players[targetSeat].hand.length < 2) {
        return { ok: false, error: '双方暗牌不足，无法互换' };
      }
      return { ok: true };
    }

    case 'four_wind_carousel':
      if (match.wall.length < 40) return { ok: false, error: '【乾坤大挪移】需在余牌 ≥ 40 张时发动' };
      if (match.players.some((p) => p.hand.length < 1)) return { ok: false, error: '存在无暗牌玩家' };
      return { ok: true };

    case 'fortunes_favor':
      return { ok: true };

    default:
      return { ok: false, error: '未知技能' };
  }
}

/**
 * Execute resolved skill effect instantaneously (zero turn-stalling sub-modals!).
 */
function executeSkillEffect(match, seat, cardInst, payload = {}) {
  const player = match.players[seat];
  const meta = getSkillById(cardInst.cardId);

  switch (meta.id) {
    case 'astral_peek': {
      // Non-blocking inline peek: reveals top 3 wall tiles privately above player's Hex dock!
      player.astralPeekIds = match.wall.slice(0, 3).map((t) => t.id);
      return {
        summary: `🔮 【${player.nickname}】发动【观星占卜】，星盘已浮现牌墙顶 3 张天机牌！`,
        vfx: { type: 'astral_peek', fromSeat: seat }
      };
    }

    case 'graveyard_recall': {
      const recents = match.getRecentClaimableDiscards(6);
      const chosenInfo = payload.discardUid
        ? match.findClaimableDiscard(payload.discardUid)
        : match.findClaimableDiscard(recents[0]?.discardUid);
      if (!chosenInfo) return { summary: '牌河暂无有效弃牌' };

      let giveTile = player.hand.find((t) => t.id === Number(payload.giveTileId || payload.selectedTileId));
      if (!giveTile) giveTile = pickWeakestTiles(player.hand, 1)[0];
      const giveIdx = player.hand.findIndex((t) => t.id === giveTile.id);

      const takenTile = chosenInfo.entry.tile;
      chosenInfo.entry.tile = giveTile;
      chosenInfo.entry.swappedBySkill = true;
      player.hand.splice(giveIdx, 1, takenTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = takenTile.id;

      return {
        summary: `🕯️ 【${player.nickname}】发动【借尸还魂】，捡回牌河【${takenTile.name}】，替出【${giveTile.name}】！`,
        privateNote: `已捡回【${takenTile.name}】并替出【${giveTile.name}】`,
        vfx: { type: 'graveyard_recall', fromSeat: chosenInfo.entry.seat, toSeat: seat, tileCode: takenTile.code }
      };
    }

    case 'tile_transmute': {
      let idx = player.hand.findIndex((t) => t.id === Number(payload.tileId));
      if (idx === -1) idx = player.hand.findIndex((t) => t.suit !== 'z');
      if (idx === -1) return { summary: '无可用序数牌' };

      const oldTile = player.hand[idx];
      let delta = Number(payload.delta) === -1 ? -1 : 1;
      if (oldTile.num + delta < 1 || oldTile.num + delta > 9) delta = -delta;
      const desiredCode = `${oldTile.num + delta}${oldTile.suit}`;

      let wallIdx = match.wall.findIndex((w) => w.code === desiredCode);
      if (wallIdx === -1) {
        const altNum = oldTile.num - delta;
        if (altNum >= 1 && altNum <= 9) {
          wallIdx = match.wall.findIndex((w) => w.code === `${altNum}${oldTile.suit}`);
        }
        if (wallIdx === -1) {
          wallIdx = match.wall.findIndex((w) => w.suit === oldTile.suit && w.code !== oldTile.code);
        }
      }
      if (wallIdx === -1) {
        return { summary: `⚙️ 【${player.nickname}】发动【偷梁换柱】，但牌墙同花色真牌已尽。` };
      }

      const newTile = match.wall[wallIdx];
      match.wall[wallIdx] = oldTile;
      shuffleArray(match.wall);
      player.hand.splice(idx, 1, newTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = newTile.id;

      return {
        summary: `⚙️ 【${player.nickname}】发动【偷梁换柱】，重铸了 1 张手牌！`,
        privateNote: `【${oldTile.name}】已微调变为【${newTile.name}】！`,
        vfx: { type: 'tile_transmute', fromSeat: seat, tileId: newTile.id, tileCode: newTile.code }
      };
    }

    case 'sleight_of_hand': {
      const targetSeat = Number(payload.targetSeat);
      const target = match.players[targetSeat];
      let giveTile = player.hand.find((t) => t.id === Number(payload.giveTileId || payload.selectedTileId));
      if (!giveTile) {
        giveTile =
          (player.lastDrawnTileId && player.hand.find((t) => t.id === player.lastDrawnTileId)) ||
          pickWeakestTiles(player.hand, 1)[0];
      }
      const giveIdx = player.hand.findIndex((t) => t.id === giveTile.id);
      player.hand.splice(giveIdx, 1);

      const stealIdx = crypto.randomInt(0, target.hand.length);
      const stolenTile = target.hand.splice(stealIdx, 1)[0];

      player.hand.push(stolenTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = stolenTile.id;

      target.hand.push(giveTile);
      target.hand = sortTiles(target.hand);

      return {
        summary: `🦊 【${player.nickname}】对【${target.nickname}】发动【顺手牵羊】，隔空探囊换牌！`,
        privateBySeat: {
          [seat]: `顺走【${target.nickname}】的【${stolenTile.name}】，塞回【${giveTile.name}】！`,
          [targetSeat]: `【${player.nickname}】顺走了你的【${stolenTile.name}】，塞给你【${giveTile.name}】！`
        },
        vfx: { type: 'sleight_of_hand', fromSeat: seat, toSeat: targetSeat }
      };
    }

    case 'silence_discard': {
      player.silenceNextDiscard = true;
      return {
        summary: `🔒 【${player.nickname}】激活【釜底抽薪】！本巡出牌将封锁全场吃碰明杠！`,
        vfx: { type: 'silence_discard', fromSeat: seat }
      };
    }

    case 'bountiful_harvest': {
      // Instant smart 2-tile upgrade without stalling table in a second modal!
      const revealCount = Math.min(5, match.wall.length);
      const pool = match.wall.splice(0, revealCount);
      const revealedNames = pool.map((t) => t.name).join('、');
      const takenNames = [];

      for (let step = 0; step < 2; step++) {
        const weakest = pickWeakestTiles(player.hand, 1)[0];
        if (!weakest) break;
        const weakScore = scoreTileKeep(player.hand, weakest);
        const restHand = player.hand.filter((t) => t.id !== weakest.id);

        let bestIdx = -1;
        let bestScore = weakScore;
        for (let i = 0; i < pool.length; i++) {
          const cand = pool[i];
          const s = canWin(restHand, player.melds, cand) ? 999 : scoreTileKeep(restHand, cand);
          if (s > bestScore) {
            bestScore = s;
            bestIdx = i;
          }
        }
        if (bestIdx !== -1) {
          const chosen = pool[bestIdx];
          const hIdx = player.hand.findIndex((t) => t.id === weakest.id);
          pool[bestIdx] = weakest;
          player.hand[hIdx] = chosen;
          player.lastDrawnTileId = chosen.id;
          takenNames.push(chosen.name);
        }
      }

      player.hand = sortTiles(player.hand);
      match.wall.push(...pool);
      shuffleArray(match.wall);

      return {
        summary:
          takenNames.length > 0
            ? `🌾 【${player.nickname}】发动【五谷丰登】翻开(${revealedNames})，择优收入【${takenNames.join('、')}】！`
            : `🌾 【${player.nickname}】发动【五谷丰登】翻开(${revealedNames})，手牌已佳未做替换！`,
        privateNote:
          takenNames.length > 0 ? `五谷丰登已自动为你择优换入：${takenNames.join('、')}` : '当前手牌搭子紧密，未替换散张',
        vfx: { type: 'bountiful_harvest', fromSeat: seat }
      };
    }

    case 'borrow_east_wind': {
      let toReforge = [];
      if (Array.isArray(payload.tileIds) && payload.tileIds.length > 0) {
        toReforge = player.hand.filter((t) => payload.tileIds.map(Number).includes(t.id)).slice(0, 3);
      } else if (payload.selectedTileId) {
        const sel = player.hand.find((t) => t.id === Number(payload.selectedTileId));
        const others = pickWeakestTiles(
          player.hand.filter((t) => t.id !== Number(payload.selectedTileId)),
          1
        );
        toReforge = [sel, ...others].filter(Boolean);
      } else {
        toReforge = pickWeakestTiles(player.hand, 2);
      }

      const idSet = new Set(toReforge.map((t) => t.id));
      const removed = player.hand.filter((t) => idSet.has(t.id));
      player.hand = player.hand.filter((t) => !idSet.has(t.id));

      const count = removed.length;
      if (count > 0) {
        match.wall.push(...removed);
        shuffleArray(match.wall);
        const drawn = match.wall.splice(-count, count);
        player.hand.push(...drawn);
        player.hand = sortTiles(player.hand);
        player.lastDrawnTileId = drawn[drawn.length - 1]?.id ?? null;
        player.eastWindTurnBonus = true;
        return {
          summary: `🌪️ 【${player.nickname}】发动【借东风】，乘风重铸 ${count} 张手牌并获本巡【东风+1番】！`,
          privateNote: `已重铸换入：${drawn.map((t) => t.name).join('、')}`,
          vfx: { type: 'borrow_east_wind', fromSeat: seat }
        };
      }
      return { summary: '借东风已完成' };
    }

    case 'polarity_reversal': {
      const targetSeat = payload.targetSeat !== undefined ? Number(payload.targetSeat) : seat;
      const target = match.players[targetSeat];
      match.turnDir *= -1;
      const dirText = match.turnDir === 1 ? '顺时针 ↻' : '逆时针 ↺';

      let flippedCount = 0;
      for (let i = 0; i < target.hand.length; i++) {
        const t = target.hand[i];
        if (t.suit === 'z' || t.num === 5) continue;
        const mirror = polarCode(t.code);
        const wallIdx = match.wall.findIndex((w) => w.code === mirror);
        if (wallIdx !== -1) {
          const mirrorTile = match.wall[wallIdx];
          match.wall[wallIdx] = t;
          target.hand[i] = mirrorTile;
          flippedCount++;
        }
      }
      shuffleArray(match.wall);
      target.hand = sortTiles(target.hand);

      return {
        summary: `☯️ 【${player.nickname}】发动【两极反转】！风向逆转为【${dirText}】，【${target.nickname}】${flippedCount} 张数牌两极翻转！`,
        vfx: { type: 'polarity_reversal', fromSeat: seat, toSeat: targetSeat, turnDir: match.turnDir }
      };
    }

    case 'hand_swap': {
      const targetSeat = Number(payload.targetSeat);
      const target = match.players[targetSeat];

      let keepId = Number(payload.keepTileId || payload.selectedTileId || player.lastDrawnTileId);
      let keepIdx = player.hand.findIndex((t) => t.id === keepId);
      if (keepIdx === -1) keepIdx = player.hand.length - 1;
      const keptTile = player.hand.splice(keepIdx, 1)[0];

      const swapCount = Math.min(player.hand.length, target.hand.length);
      shuffleArray(player.hand);
      shuffleArray(target.hand);

      const fromCaster = player.hand.splice(0, swapCount);
      const fromTarget = target.hand.splice(0, swapCount);

      player.hand.push(...fromTarget, keptTile);
      target.hand.push(...fromCaster);

      player.hand = sortTiles(player.hand);
      target.hand = sortTiles(target.hand);
      player.lastDrawnTileId = keptTile.id;
      target.swapShield = true;

      return {
        summary: `🌌 【${player.nickname}】对【${target.nickname}】发动【移形换影】，瞬间互换 ${swapCount} 张暗牌！`,
        vfx: { type: 'hand_swap', fromSeat: seat, toSeat: targetSeat }
      };
    }

    case 'four_wind_carousel': {
      const minLen = Math.min(3, ...match.players.map((p) => p.hand.length));
      if (minLen <= 0) return { summary: '场上暗牌不足' };
      const parcels = match.players.map((p) => {
        shuffleArray(p.hand);
        return p.hand.splice(0, minLen);
      });
      for (let s = 0; s < 4; s++) {
        const nextSeat = (s + match.turnDir + 4) % 4;
        match.players[nextSeat].hand.push(...parcels[s]);
        match.players[nextSeat].hand = sortTiles(match.players[nextSeat].hand);
      }
      return {
        summary: `🌀 【${player.nickname}】发动【乾坤大挪移】！四家同时轮转传递 ${minLen} 张暗牌！`,
        vfx: { type: 'four_wind_carousel', fromSeat: seat, turnDir: match.turnDir }
      };
    }

    case 'fortunes_favor': {
      player.fortuneTurns = 3;
      return {
        summary: `👑 【${player.nickname}】加冕【鸿运当头】（3回合择优摸牌 + 胡牌+2番）！`,
        vfx: { type: 'fortunes_favor', fromSeat: seat }
      };
    }

    default:
      return { summary: '技能已生效' };
  }
}

module.exports = {
  SKILL_CARDS,
  SKILL_MAP,
  getSkillById,
  generateHexLoadoutWithRerolls,
  validateSkillCast,
  executeSkillEffect,
  pickWeakestTiles
};
