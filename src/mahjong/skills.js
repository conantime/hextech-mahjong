'use strict';

const crypto = require('node:crypto');
const { polarCode, shuffleArray, sortTiles } = require('./tiles');

/**
 * 12 Balanced LoL-Hextech-Style Mahjong Skill Cards
 * Every card strictly carries:
 * - triggerScene (触发场景)
 * - triggerTiming (触发时机)
 * - triggerEffect (触发结果)
 */
const SKILL_CARDS = [
  // ================= 白银海克斯 (Silver Tier) =================
  {
    id: 'nullify',
    name: '无懈可击',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'shield',
    tagline: '海克斯力场护盾 · 万法不侵',
    triggerScene: '场上任意其他玩家发动海克斯技能牌（包含另一张无懈可击）试图影响战局时',
    triggerTiming: '他人施放技能时 · 6秒反制响应窗口（被动即时响应）',
    triggerEffect: '立即抵消并作废当前正在生效的技能牌效果（甚至可反制他人的无懈可击）。',
    counterable: true,
    isReactiveCounter: true,
    targetType: 'counter'
  },
  {
    id: 'astral_peek',
    name: '观星占卜',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'eye',
    tagline: '窥探牌墙天机 · 暗中易牌',
    triggerScene: '牌墙剩余 ≥ 4 张牌，且手牌存在孤张需要提前窥探进张时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动）',
    triggerEffect: '暗中透视牌墙顶端的 4 张暗牌，并可从中任选 1 张与自己手牌中的 1 张牌秘密互换。',
    counterable: false,
    isReactiveCounter: false,
    targetType: 'none' // Opens private 4-tile wall swap sub-prompt
  },
  {
    id: 'graveyard_recall',
    name: '借尸还魂',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'hourglass',
    tagline: '牌河拾遗 · 化腐朽为神奇',
    triggerScene: '全场弃牌河中存在自己急需的关键对子或搭子张（近6张有效弃牌内）',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '从全场最新 6 张未被吃碰杠的弃牌中取回 1 张收入手牌，并将自己 1 张手牌替换放入该弃牌位。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'river_swap'
  },
  {
    id: 'tile_transmute',
    name: '偷梁换柱',
    tier: 'silver',
    tierLabel: '白银海克斯',
    icon: 'alchemy',
    tagline: '海克斯微调 · 邻数变奏',
    triggerScene: '手牌中某张万/筒/条序数牌差一点即可连成顺子或凑成刻子时（牌墙余牌 ≥ 4）',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动）',
    triggerEffect: '指定自己 1 张序数手牌向 +1 或 -1 点数微调，从未知牌墙深处精准置换该同花色邻牌（严守136张真牌守恒）。',
    counterable: false,
    isReactiveCounter: false,
    targetType: 'transmute'
  },

  // ================= 黄金海克斯 (Gold Tier) =================
  {
    id: 'sleight_of_hand',
    name: '顺手牵羊',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'hand',
    tagline: '探囊取物 · 塞废换宝',
    triggerScene: '观察到某位对手牌势极顺（暗牌 ≥ 2 张），或自身急需处理危险生张时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '随机从指定对手暗牌中牵走 1 张收入囊中，同时将你选定的 1 张手牌悄悄塞回给该对手。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'opponent_and_give_tile'
  },
  {
    id: 'silence_discard',
    name: '釜底抽薪',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'lock',
    tagline: '海克斯禁鸣封印 · 断绝吃碰',
    triggerScene: '准备打出关键中张或字牌，担心下家吃牌或他家碰杠加速做大牌时',
    triggerTiming: '自身回合 · 出牌前预先激活（主动发动，可被无懈可击反制）',
    triggerEffect: '本回合你打出的下一张牌附带【禁鸣】封印：其他三家均无法对其「吃、碰、明杠」（仍可正常胡牌）。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'none'
  },
  {
    id: 'bountiful_harvest',
    name: '五谷丰登',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'chest',
    tagline: '开仓亮牌 · 双张置换',
    triggerScene: '牌墙剩余 ≥ 6 张，手牌存在两处散张急需大幅提速成型时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '从牌墙翻开 5 张明牌向全场公示；你可最多用 2 张手牌与之自由互换，余牌重新洗回牌墙（高收益但公开选牌情报）。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'none' // Opens harvest swap sub-prompt after counter check
  },
  {
    id: 'borrow_east_wind',
    name: '借东风',
    tier: 'gold',
    tierLabel: '黄金海克斯',
    icon: 'wind',
    tagline: '乘风换牌 · 东风助胡',
    triggerScene: '牌墙剩余 ≥ 6 张，手牌握有多张孤立风字或废牌需要批量重铸时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '将手牌中选定的 1~3 张牌洗回牌墙并从牌墙尾端重摸等量新牌；若本回合直接自摸胡牌，额外获得 +1番【东风借势】。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'multi_tiles_1_3'
  },

  // ================= 棱彩海克斯 (Prismatic Tier) =================
  {
    id: 'polarity_reversal',
    name: '两极反转',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'reversal',
    tagline: '乾坤逆流 · 数牌镜像翻转',
    triggerScene: '需要瞬间颠覆上下家喂牌关系，或将自身/对手的数牌搭子镜像翻转突围时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '① 牌桌行动风向立即两极逆转（顺时针 ↔ 逆时针）；② 将指定玩家（自己或对手）暗牌序数牌按 1↔9、2↔8、3↔7、4↔6 与牌墙真牌镜像置换。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'any_player'
  },
  {
    id: 'hand_swap',
    name: '移形换影',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'swap',
    tagline: '偷天换日 · 玩家牌型互换',
    triggerScene: '牌墙剩余 ≥ 44 张的中前期牌局（终局锁定不可用，确保竞技平衡），看准某家起手天胡苗头时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '保留手牌中选定的 1 张待处理牌，将其余暗牌与目标对手等量暗牌整体互换！目标获得【天命护体】（本局点炮赔付减半）。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'opponent_and_keep_tile'
  },
  {
    id: 'four_wind_carousel',
    name: '乾坤大挪移',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'carousel',
    tagline: '四家轮转 · 乱世洗牌',
    triggerScene: '牌墙剩余 ≥ 40 张，多位对手疑似接近听牌而自身需要搅动全局牌势时',
    triggerTiming: '自身回合 · 摸牌后出牌前（主动发动，可被无懈可击反制）',
    triggerEffect: '全场四名玩家同时从各自暗牌中随机抽出最多 3 张等量手牌，按当前牌桌风向顺次传给下家！',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'none'
  },
  {
    id: 'fortunes_favor',
    name: '鸿运当头',
    tier: 'prismatic',
    tierLabel: '棱彩海克斯',
    icon: 'crown',
    tagline: '海克斯气运加冕 · 精准摸牌与番数暴击',
    triggerScene: '手牌已具备胡牌骨架（一向听或已听牌），准备发起自摸总攻时',
    triggerTiming: '自身回合 · 摸牌后出牌前激活（主动发动，持续3回合，可被无懈可击反制）',
    triggerEffect: '获得 3 回合【鸿运】状态：每次摸牌自动从牌墙顶 2 张中择优摸入进张/胡牌张，且期间胡牌额外 +2番（若期间点炮则赔付 +1番）。',
    counterable: true,
    isReactiveCounter: false,
    targetType: 'none'
  }
];

const SKILL_MAP = new Map(SKILL_CARDS.map((c) => [c.id, c]));

function getSkillById(id) {
  return SKILL_MAP.get(id) || null;
}

/**
 * Generate 3-round LoL Hextech Augment choices for a player:
 * Round 0: 3 distinct Silver cards (with high chance to offer 无懈可击 for interactive counterplay)
 * Round 1: 3 distinct Gold cards
 * Round 2: 3 distinct Prismatic cards
 */
function generateHexDraftRounds() {
  const silvers = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'silver')).slice(0, 3);
  const golds = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'gold')).slice(0, 3);
  const prismatics = shuffleArray(SKILL_CARDS.filter((c) => c.tier === 'prismatic')).slice(0, 3);
  return [
    silvers.map((c) => c.id),
    golds.map((c) => c.id),
    prismatics.map((c) => c.id)
  ];
}

/**
 * Validate whether a player can currently cast a skill card before entering counter window.
 */
function validateSkillCast(match, seat, cardInst, payload = {}) {
  const meta = getSkillById(cardInst.cardId);
  if (!meta) return { ok: false, error: '未知技能牌' };
  if (cardInst.used) return { ok: false, error: '该技能牌本局已使用过' };

  if (meta.isReactiveCounter) {
    return { ok: false, error: '【无懈可击】只能在他人发动技能时的响应窗口中使用' };
  }

  if (match.phase !== 'PLAYING' || match.subPhase !== 'TURN_ACTION' || match.currentTurn !== seat) {
    return { ok: false, error: '当前时机不可发动主动技能（需在自身回合出牌前）' };
  }

  const player = match.players[seat];

  switch (meta.id) {
    case 'astral_peek': {
      if (match.wall.length < 4) return { ok: false, error: '牌墙剩余不足 4 张，无法观星占卜' };
      return { ok: true };
    }
    case 'graveyard_recall': {
      const pool = match.getRecentClaimableDiscards(6);
      if (pool.length === 0) return { ok: false, error: '弃牌河中暂无可拾回的弃牌' };
      const chosen = pool.find((d) => d.discardUid === payload.discardUid);
      if (!chosen) return { ok: false, error: '请选择最近 6 张有效弃牌中的 1 张' };
      const giveTile = player.hand.find((t) => t.id === Number(payload.giveTileId));
      if (!giveTile) return { ok: false, error: '请选择 1 张要替换出去的自身手牌' };
      return { ok: true };
    }
    case 'tile_transmute': {
      if (match.wall.length < 4) return { ok: false, error: '牌墙剩余不足 4 张，无法偷梁换柱' };
      const tile = player.hand.find((t) => t.id === Number(payload.tileId));
      if (!tile || tile.suit === 'z') return { ok: false, error: '请选择手牌中的 1 张序数牌（万/筒/条）' };
      const delta = Number(payload.delta);
      if (delta !== 1 && delta !== -1) return { ok: false, error: '请选择 +1 或 -1 变化方向' };
      const targetNum = tile.num + delta;
      if (targetNum < 1 || targetNum > 9) return { ok: false, error: '序数牌不能超出 1~9 范围' };
      return { ok: true };
    }
    case 'sleight_of_hand': {
      const targetSeat = Number(payload.targetSeat);
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3 || targetSeat === seat) {
        return { ok: false, error: '请选择一名目标对手' };
      }
      if (match.players[targetSeat].hand.length < 2) {
        return { ok: false, error: '目标对手暗牌不足 2 张' };
      }
      const giveTile = player.hand.find((t) => t.id === Number(payload.giveTileId));
      if (!giveTile) return { ok: false, error: '请选择 1 张塞回给对手的手牌' };
      return { ok: true };
    }
    case 'silence_discard': {
      if (player.silenceNextDiscard) return { ok: false, error: '本回合已激活釜底抽薪' };
      return { ok: true };
    }
    case 'bountiful_harvest': {
      if (match.wall.length < 6) return { ok: false, error: '牌墙剩余不足 6 张，无法发动五谷丰登' };
      return { ok: true };
    }
    case 'borrow_east_wind': {
      if (match.wall.length < 6) return { ok: false, error: '牌墙剩余不足 6 张，无法借东风' };
      const ids = Array.isArray(payload.tileIds) ? [...new Set(payload.tileIds.map(Number))] : [];
      if (ids.length < 1 || ids.length > 3) return { ok: false, error: '请选择 1~3 张需要重铸的手牌' };
      for (const id of ids) {
        if (!player.hand.some((t) => t.id === id)) {
          return { ok: false, error: '所选牌不在你的手牌中' };
        }
      }
      return { ok: true };
    }
    case 'polarity_reversal': {
      const targetSeat = Number(payload.targetSeat);
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3) {
        return { ok: false, error: '请选择两极反转的目标玩家（可选自己或对手）' };
      }
      return { ok: true };
    }
    case 'hand_swap': {
      if (match.wall.length < 44) {
        return { ok: false, error: '【移形换影】仅限牌墙剩余 ≥ 44 张的中前期使用，当前已进入终局保护期' };
      }
      const targetSeat = Number(payload.targetSeat);
      if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat > 3 || targetSeat === seat) {
        return { ok: false, error: '请选择一名互换牌型的目标对手' };
      }
      if (player.hand.length < 2 || match.players[targetSeat].hand.length < 2) {
        return { ok: false, error: '双方暗牌数量不足，无法互换' };
      }
      const keepTile = player.hand.find((t) => t.id === Number(payload.keepTileId));
      if (!keepTile) {
        return { ok: false, error: '请先选择 1 张保留在手中的牌，其余暗牌将与对手等量互换' };
      }
      return { ok: true };
    }
    case 'four_wind_carousel': {
      if (match.wall.length < 40) {
        return { ok: false, error: '【乾坤大挪移】需在牌墙剩余 ≥ 40 张时发动' };
      }
      if (match.players.some((p) => p.hand.length < 1)) {
        return { ok: false, error: '场上存在无暗牌玩家，无法轮转' };
      }
      return { ok: true };
    }
    case 'fortunes_favor': {
      return { ok: true };
    }
    default:
      return { ok: false, error: '暂不支持的技能' };
  }
}

/**
 * Execute resolved skill effect (after passing any 【无懈可击】 counter window).
 */
function executeSkillEffect(match, seat, cardInst, payload = {}) {
  const player = match.players[seat];
  const meta = getSkillById(cardInst.cardId);

  switch (meta.id) {
    case 'astral_peek': {
      const peekTiles = match.wall.slice(0, 4);
      match.subPhase = 'SKILL_SUBPROMPT';
      match.skillPrompt = {
        type: 'astral_peek',
        seat,
        peekTiles
      };
      return {
        summary: `🔮 【${player.nickname}】发动【观星占卜】，正在窥探牌墙顶端 4 张天机牌...`,
        needsSubPrompt: true
      };
    }

    case 'graveyard_recall': {
      const targetInfo = match.findClaimableDiscard(payload.discardUid);
      const giveIdx = player.hand.findIndex((t) => t.id === Number(payload.giveTileId));
      if (!targetInfo || giveIdx === -1) {
        return { summary: `⏳ 【${player.nickname}】的【借尸还魂】目标已失效` };
      }
      const giveTile = player.hand[giveIdx];
      const takenTile = targetInfo.entry.tile;
      targetInfo.entry.tile = giveTile;
      targetInfo.entry.swappedBySkill = true;
      player.hand.splice(giveIdx, 1, takenTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = takenTile.id;
      return {
        summary: `🕯️ 【${player.nickname}】发动【借尸还魂】，从牌河取回【${takenTile.name}】，并以【${giveTile.name}】替入牌河！`
      };
    }

    case 'tile_transmute': {
      const idx = player.hand.findIndex((t) => t.id === Number(payload.tileId));
      if (idx === -1) return { summary: '目标手牌不存在' };
      const oldTile = player.hand[idx];
      const desiredCode = `${oldTile.num + Number(payload.delta)}${oldTile.suit}`;
      let wallIdx = match.wall.findIndex((w) => w.code === desiredCode);
      let fallbackUsed = false;
      if (wallIdx === -1) {
        // Fallback: try opposite neighbor or any same-suit tile in wall to keep 136-tile integrity
        const altNum = oldTile.num - Number(payload.delta);
        if (altNum >= 1 && altNum <= 9) {
          wallIdx = match.wall.findIndex((w) => w.code === `${altNum}${oldTile.suit}`);
        }
        if (wallIdx === -1) {
          wallIdx = match.wall.findIndex((w) => w.suit === oldTile.suit && w.code !== oldTile.code);
        }
        fallbackUsed = true;
      }
      if (wallIdx === -1) {
        return {
          summary: `⚙️ 【${player.nickname}】发动【偷梁换柱】，但牌墙中同花色真牌已耗尽，原牌保留。`
        };
      }
      const newTile = match.wall[wallIdx];
      match.wall[wallIdx] = oldTile;
      shuffleArray(match.wall);
      player.hand.splice(idx, 1, newTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = newTile.id;
      return {
        summary: `⚙️ 【${player.nickname}】发动【偷梁换柱】，以未知牌墙真牌成功重铸了 1 张${oldTile.suit === 'm' ? '万子' : oldTile.suit === 'p' ? '筒子' : '条子'}手牌！`,
        privateNote: fallbackUsed
          ? `牌墙中目标邻牌已尽，已为你置换同花色【${newTile.name}】`
          : `成功将【${oldTile.name}】置换为【${newTile.name}】！`
      };
    }

    case 'sleight_of_hand': {
      const targetSeat = Number(payload.targetSeat);
      const target = match.players[targetSeat];
      const giveIdx = player.hand.findIndex((t) => t.id === Number(payload.giveTileId));
      if (!target || target.hand.length === 0 || giveIdx === -1) {
        return { summary: '顺手牵羊目标无效' };
      }
      const giveTile = player.hand.splice(giveIdx, 1)[0];
      const stealIdx = crypto.randomInt(0, target.hand.length);
      const stolenTile = target.hand.splice(stealIdx, 1)[0];

      player.hand.push(stolenTile);
      player.hand = sortTiles(player.hand);
      player.lastDrawnTileId = stolenTile.id;

      target.hand.push(giveTile);
      target.hand = sortTiles(target.hand);

      return {
        summary: `🦊 【${player.nickname}】对【${target.nickname}】发动【顺手牵羊】，摸走 1 张暗牌并塞回 1 张暗牌！`,
        privateBySeat: {
          [seat]: `你从【${target.nickname}】手中顺走了【${stolenTile.name}】，并塞给对方【${giveTile.name}】！`,
          [targetSeat]: `【${player.nickname}】顺走了你的【${stolenTile.name}】，并塞给你一张【${giveTile.name}】！`
        }
      };
    }

    case 'silence_discard': {
      player.silenceNextDiscard = true;
      return {
        summary: `🔒 【${player.nickname}】激活【釜底抽薪】！本回合打出的下一张牌将禁止全场吃、碰、明杠！`
      };
    }

    case 'bountiful_harvest': {
      const revealCount = Math.min(5, match.wall.length);
      const revealedTiles = match.wall.splice(0, revealCount);
      match.subPhase = 'SKILL_SUBPROMPT';
      match.skillPrompt = {
        type: 'bountiful_harvest',
        seat,
        revealedTiles
      };
      return {
        summary: `🌾 【${player.nickname}】发动【五谷丰登】，翻开 ${revealCount} 张明牌：${revealedTiles.map((t) => t.name).join('、')}！`,
        needsSubPrompt: true
      };
    }

    case 'borrow_east_wind': {
      const ids = Array.isArray(payload.tileIds) ? [...new Set(payload.tileIds.map(Number))].slice(0, 3) : [];
      const removed = [];
      for (const id of ids) {
        const idx = player.hand.findIndex((t) => t.id === id);
        if (idx !== -1) {
          removed.push(player.hand.splice(idx, 1)[0]);
        }
      }
      const count = removed.length;
      if (count > 0) {
        match.wall.push(...removed);
        shuffleArray(match.wall);
        const drawn = match.wall.splice(-count, count);
        player.hand.push(...drawn);
        player.hand = sortTiles(player.hand);
        player.lastDrawnTileId = drawn[drawn.length - 1]?.id ?? null;
        player.eastWindTurnBonus = true;
      }
      return {
        summary: `🌪️ 【${player.nickname}】发动【借东风】，将 ${count} 张手牌洗入牌墙重铸新牌，并获得本回合【东风借势 +1番】！`
      };
    }

    case 'polarity_reversal': {
      const targetSeat = Number(payload.targetSeat);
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
        summary: `☯️ 【${player.nickname}】发动棱彩海克斯【两极反转】！牌桌风向逆转为【${dirText}】，且【${target.nickname}】手牌中 ${flippedCount} 张序数牌发生两极镜像翻转！`
      };
    }

    case 'hand_swap': {
      const targetSeat = Number(payload.targetSeat);
      const target = match.players[targetSeat];
      const keepIdx = player.hand.findIndex((t) => t.id === Number(payload.keepTileId));
      const keptTile = keepIdx !== -1 ? player.hand.splice(keepIdx, 1)[0] : player.hand.pop();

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
        summary: `🌌 【${player.nickname}】对【${target.nickname}】发动棱彩海克斯【移形换影】，双方整整互换了 ${swapCount} 张暗牌！【${target.nickname}】获得【天命护体】减伤护盾！`
      };
    }

    case 'four_wind_carousel': {
      const minLen = Math.min(3, ...match.players.map((p) => p.hand.length));
      if (minLen <= 0) {
        return { summary: '场上暗牌不足，乾坤大挪移未能轮转' };
      }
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
        summary: `🌀 【${player.nickname}】发动棱彩海克斯【乾坤大挪移】！四家同时向${match.turnDir === 1 ? '下家' : '逆向下家'}轮转传递了 ${minLen} 张手牌！`
      };
    }

    case 'fortunes_favor': {
      player.fortuneTurns = 3;
      return {
        summary: `👑 【${player.nickname}】加冕棱彩海克斯【鸿运当头】（持续3回合）！后续摸牌择优进张且胡牌额外 +2番！`
      };
    }

    default:
      return { summary: '技能已结算' };
  }
}

module.exports = {
  SKILL_CARDS,
  SKILL_MAP,
  getSkillById,
  generateHexDraftRounds,
  validateSkillCast,
  executeSkillEffect
};
