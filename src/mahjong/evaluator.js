'use strict';

const { TILE_TYPES, getTileType, tilesToCounts } = require('./tiles');

const THIRTEEN_ORPHAN_KEYS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
const TERMINAL_OR_HONOR_SET = new Set(THIRTEEN_ORPHAN_KEYS);

const KNITTED_SUIT_PERMS = [
  [[1, 4, 7], [2, 5, 8], [3, 6, 9]],
  [[1, 4, 7], [3, 6, 9], [2, 5, 8]],
  [[2, 5, 8], [1, 4, 7], [3, 6, 9]],
  [[2, 5, 8], [3, 6, 9], [1, 4, 7]],
  [[3, 6, 9], [1, 4, 7], [2, 5, 8]],
  [[3, 6, 9], [2, 5, 8], [1, 4, 7]]
];

function checkThirteenOrphans(counts) {
  let pairFound = false;
  let total = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0 && !TERMINAL_OR_HONOR_SET.has(i)) return false;
    total += counts[i];
  }
  if (total !== 14) return false;
  for (const k of THIRTEEN_ORPHAN_KEYS) {
    if (counts[k] === 0) return false;
    if (counts[k] === 2) pairFound = true;
    if (counts[k] > 2) return false;
  }
  return pairFound;
}

function checkAllUnrelated(counts) {
  // 全不靠 / 七星不靠: 14 distinct tiles, honors from 27..33, suited tiles from one knitted permutation
  let total = 0;
  let honorCount = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 1) return null;
    total += counts[i];
    if (i >= 27 && counts[i] === 1) honorCount++;
  }
  if (total !== 14) return null;

  for (const perm of KNITTED_SUIT_PERMS) {
    let valid = true;
    for (let s = 0; s < 3; s++) {
      const allowed = new Set(perm[s]);
      for (let n = 1; n <= 9; n++) {
        const key = s * 9 + (n - 1);
        if (counts[key] === 1 && !allowed.has(n)) {
          valid = false;
          break;
        }
      }
      if (!valid) break;
    }
    if (valid) {
      return {
        isSevenStars: honorCount === 7
      };
    }
  }
  return null;
}

function checkSevenPairs(counts) {
  let pairs = 0;
  let luxuries = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] === 0) continue;
    if (counts[i] === 2) {
      pairs += 1;
    } else if (counts[i] === 4) {
      pairs += 2;
      luxuries += 1;
    } else {
      return null;
    }
  }
  if (pairs !== 7) return null;
  return { luxuries };
}

function checkAll258(counts, melds) {
  // 将将胡 (乱将胡): All tiles in hand and melds are suited 2, 5, or 8, and no Chi melds
  for (const m of melds) {
    if (m.type === 'chi') return false;
    for (const t of m.tiles) {
      const tt = getTileType(t.sortKey ?? t.code);
      if (!tt || tt.isHonor || (tt.num !== 2 && tt.num !== 5 && tt.num !== 8)) return false;
    }
  }
  let total = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] === 0) continue;
    total += counts[i];
    const tt = TILE_TYPES[i];
    if (tt.isHonor || (tt.num !== 2 && tt.num !== 5 && tt.num !== 8)) return false;
  }
  return total + melds.length * 3 === 14;
}

function findMeldDecompositions(counts, neededMelds, currentMelds = [], results = []) {
  if (results.length >= 16) return results; // Enough decompositions to find optimal fan
  if (neededMelds === 0) {
    for (let i = 0; i < 34; i++) {
      if (counts[i] !== 0) return results;
    }
    results.push([...currentMelds]);
    return results;
  }

  let first = -1;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0) {
      first = i;
      break;
    }
  }
  if (first === -1) return results;

  // Try Triplet (刻子)
  if (counts[first] >= 3) {
    counts[first] -= 3;
    currentMelds.push({ type: 'ke', key: first });
    findMeldDecompositions(counts, neededMelds - 1, currentMelds, results);
    currentMelds.pop();
    counts[first] += 3;
  }

  // Try Sequence (顺子) - suited tiles only (0..26) and num <= 7
  if (first < 27 && (first % 9) <= 6) {
    if (counts[first + 1] > 0 && counts[first + 2] > 0) {
      counts[first]--;
      counts[first + 1]--;
      counts[first + 2]--;
      currentMelds.push({ type: 'shun', key: first });
      findMeldDecompositions(counts, neededMelds - 1, currentMelds, results);
      currentMelds.pop();
      counts[first]++;
      counts[first + 1]++;
      counts[first + 2]++;
    }
  }

  return results;
}

function findAllStandardWins(counts, neededMelds) {
  const wins = [];
  for (let p = 0; p < 34; p++) {
    if (counts[p] >= 2) {
      counts[p] -= 2;
      const decomps = findMeldDecompositions(counts, neededMelds, [], []);
      for (const melds of decomps) {
        wins.push({ pairKey: p, handMelds: melds });
      }
      counts[p] += 2;
    }
  }
  return wins;
}

function canFormMeldsFast(counts, neededMelds) {
  if (neededMelds === 0) return true;
  let first = -1;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0) {
      first = i;
      break;
    }
  }
  if (first === -1) return false;

  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMeldsFast(counts, neededMelds - 1)) {
      counts[first] += 3;
      return true;
    }
    counts[first] += 3;
  }

  if (first < 27 && (first % 9) <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first]--;
    counts[first + 1]--;
    counts[first + 2]--;
    if (canFormMeldsFast(counts, neededMelds - 1)) {
      counts[first]++;
      counts[first + 1]++;
      counts[first + 2]++;
      return true;
    }
    counts[first]++;
    counts[first + 1]++;
    counts[first + 2]++;
  }
  return false;
}

function canWinFastFromCounts(counts, melds = []) {
  const meldCount = melds.length;
  if (meldCount === 0) {
    if (checkThirteenOrphans(counts)) return true;
    if (checkAllUnrelated(counts)) return true;
    if (checkSevenPairs(counts)) return true;
  }
  if (checkAll258(counts, melds)) return true;

  const neededMelds = 4 - meldCount;
  if (neededMelds < 0) return false;
  for (let p = 0; p < 34; p++) {
    if (counts[p] >= 2) {
      counts[p] -= 2;
      const ok = canFormMeldsFast(counts, neededMelds);
      counts[p] += 2;
      if (ok) return true;
    }
  }
  return false;
}

function canWin(concealedTiles, melds = [], extraTile = null) {
  const tiles = extraTile ? [...concealedTiles, extraTile] : concealedTiles;
  if (tiles.length + melds.length * 3 !== 14) return false;
  const counts = tilesToCounts(tiles);
  return canWinFastFromCounts(counts, melds);
}

/**
 * Evaluate full QQ Mahjong fan breakdown ("什么方式都可以胡").
 * context: {
 *   isSelfDraw, isGangDraw, isRobbingKong, isLastWallTile, isHeavenly, isEarthly,
 *   fortuneBuff, eastWindBonus
 * }
 */
function evaluateWin(concealedTiles, melds = [], winTile = null, context = {}) {
  const allConcealed = winTile ? [...concealedTiles, winTile] : [...concealedTiles];
  if (allConcealed.length + melds.length * 3 !== 14) {
    return null;
  }

  const counts = tilesToCounts(allConcealed);
  const fullCounts = [...counts];
  for (const m of melds) {
    const k = getTileType(m.code || m.tiles[0].code).sortKey;
    if (m.type === 'chi') {
      for (const t of m.tiles) {
        fullCounts[getTileType(t.code).sortKey]++;
      }
    } else if (m.type === 'peng') {
      fullCounts[k] += 3;
    } else if (m.type === 'gang' || m.type === 'angang') {
      fullCounts[k] += 4;
    }
  }

  // Suit & terminal analysis across all tiles
  const suitsPresent = new Set();
  let hasHonors = false;
  let allTerminalsOrHonors = true;
  let noTerminalsOrHonors = true;

  for (let i = 0; i < 34; i++) {
    if (fullCounts[i] === 0) continue;
    const tt = TILE_TYPES[i];
    if (tt.isHonor) {
      hasHonors = true;
      noTerminalsOrHonors = false;
    } else {
      suitsPresent.add(tt.suit);
      if (tt.isTerminal) {
        noTerminalsOrHonors = false;
      } else {
        allTerminalsOrHonors = false;
      }
    }
  }

  const isConcealedHand = melds.every((m) => m.type === 'angang');

  const candidates = [];

  // 1. Thirteen Orphans
  if (melds.length === 0 && checkThirteenOrphans(counts)) {
    candidates.push({
      fans: [{ name: '十三幺', fan: 16 }],
      isStandard: false
    });
  }

  // 2. All Unrelated / Seven Stars
  if (melds.length === 0) {
    const unrelated = checkAllUnrelated(counts);
    if (unrelated) {
      candidates.push({
        fans: [
          unrelated.isSevenStars
            ? { name: '七星不靠', fan: 12 }
            : { name: '全不靠', fan: 8 }
        ],
        isStandard: false
      });
    }
  }

  // 3. Seven Pairs
  if (melds.length === 0) {
    const sp = checkSevenPairs(counts);
    if (sp) {
      const fans = [];
      if (sp.luxuries >= 2) fans.push({ name: '双豪华七对', fan: 12 });
      else if (sp.luxuries === 1) fans.push({ name: '豪华七对', fan: 8 });
      else fans.push({ name: '七小对', fan: 4 });
      candidates.push({ fans, isStandard: false, isSevenPairs: true });
    }
  }

  // 4. Standard 4 melds + 1 pair
  const stdWins = findAllStandardWins(counts, 4 - melds.length);
  for (const sw of stdWins) {
    const fans = [];
    const allMeldObjs = [
      ...sw.handMelds,
      ...melds.map((m) => ({
        type: m.type === 'chi' ? 'shun' : 'ke',
        key: getTileType(m.code || m.tiles[0].code).sortKey
      }))
    ];

    const allTriplets = allMeldObjs.length === 4 && allMeldObjs.every((m) => m.type === 'ke');
    const allSequences = allMeldObjs.length === 4 && allMeldObjs.every((m) => m.type === 'shun') && !hasHonors;

    if (allTriplets) {
      fans.push({ name: '碰碰胡', fan: 3 });
    } else if (allSequences && isConcealedHand) {
      fans.push({ name: '平胡', fan: 1 });
    }

    // Pure Straight (一条龙): 123, 456, 789 of the same suit among sequences
    for (let s = 0; s < 3; s++) {
      const base = s * 9;
      const has123 = allMeldObjs.some((m) => m.type === 'shun' && m.key === base);
      const has456 = allMeldObjs.some((m) => m.type === 'shun' && m.key === base + 3);
      const has789 = allMeldObjs.some((m) => m.type === 'shun' && m.key === base + 6);
      if (has123 && has456 && has789) {
        fans.push({ name: '一条龙', fan: 4 });
        break;
      }
    }

    // Dragon Triplets (箭刻: 中/发/白)
    const dragonNames = { 31: '红中刻', 32: '发财刻', 33: '白板刻' };
    for (const m of allMeldObjs) {
      if (m.type === 'ke' && dragonNames[m.key]) {
        fans.push({ name: dragonNames[m.key], fan: 1 });
      }
    }

    candidates.push({ fans, isStandard: true });
  }

  // 5. Special 乱将胡 (All 2-5-8) even if not standard
  if (checkAll258(counts, melds)) {
    candidates.push({
      fans: [{ name: '将将胡', fan: 6 }],
      isStandard: false
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  // Add global suit/honor/event fans to each candidate and pick highest
  let best = null;

  for (const cand of candidates) {
    const list = [...cand.fans];

    // Suit patterns
    if (suitsPresent.size === 0 && hasHonors) {
      list.push({ name: '字一色', fan: 12 });
    } else if (allTerminalsOrHonors && !hasHonors && suitsPresent.size > 0) {
      list.push({ name: '清幺九', fan: 12 });
    } else if (allTerminalsOrHonors && hasHonors && suitsPresent.size > 0 && !list.some((f) => f.name === '十三幺')) {
      list.push({ name: '混幺九', fan: 6 });
    } else if (suitsPresent.size === 1 && !hasHonors) {
      list.push({ name: '清一色', fan: 6 });
    } else if (suitsPresent.size === 1 && hasHonors) {
      list.push({ name: '混一色', fan: 3 });
    }

    if (noTerminalsOrHonors) {
      list.push({ name: '断幺九', fan: 1 });
    }

    if (isConcealedHand && cand.isStandard) {
      list.push({ name: '门前清', fan: 1 });
    }

    // Kong bonuses
    const gangCount = melds.filter((m) => m.type === 'gang' || m.type === 'angang').length;
    if (gangCount > 0) {
      list.push({ name: `杠牌加成×${gangCount}`, fan: gangCount });
    }

    // Situational event fans
    if (context.isHeavenly) list.push({ name: '天胡', fan: 12 });
    else if (context.isEarthly) list.push({ name: '地胡', fan: 8 });

    if (context.isSelfDraw) {
      list.push({ name: '自摸', fan: 1 });
      if (context.isGangDraw) list.push({ name: '杠上开花', fan: 2 });
      if (context.isLastWallTile) list.push({ name: '妙手回春', fan: 2 });
    } else {
      if (context.isRobbingKong) list.push({ name: '抢杠胡', fan: 2 });
      if (context.isLastWallTile) list.push({ name: '海底捞月', fan: 2 });
    }

    // Hex Skill Buffs
    if (context.fortuneBuff) {
      list.push({ name: '海克斯·鸿运当头', fan: 2 });
    }
    if (context.eastWindBonus) {
      list.push({ name: '海克斯·东风借势', fan: 1 });
    }

    if (list.length === 0) {
      list.push({ name: '大众鸡胡', fan: 1 });
    }

    const totalFan = list.reduce((sum, item) => sum + item.fan, 0);
    // QQ大众平衡倍率: gentle multiplier capped at 32x so games stay balanced
    const multiplier = Math.min(32, Math.max(1, totalFan <= 3 ? totalFan : 3 + (totalFan - 3) * 2));

    if (!best || totalFan > best.totalFan) {
      best = {
        fans: list,
        totalFan,
        multiplier
      };
    }
  }

  return best;
}

/**
 * Given a 13-tile-equivalent hand, return all tile types that complete a win.
 */
function getTingTiles(concealedTiles13, melds = []) {
  if (concealedTiles13.length + melds.length * 3 !== 13) return [];
  const counts = tilesToCounts(concealedTiles13);
  const waits = [];
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 4) continue;
    counts[k]++;
    const ok = canWinFastFromCounts(counts, melds);
    counts[k]--;
    if (ok) {
      waits.push(TILE_TYPES[k].code);
    }
  }
  return waits;
}

/**
 * Given a 14-tile-equivalent hand on the active player's turn,
 * compute map of { [tileCode]: string[] } for discards that leave the player in Ting.
 */
function getDiscardTingHints(concealedTiles14, melds = []) {
  if (concealedTiles14.length + melds.length * 3 !== 14) return {};
  const hints = {};
  const counts = tilesToCounts(concealedTiles14);

  for (let d = 0; d < 34; d++) {
    if (counts[d] === 0) continue;
    counts[d]--;
    const waits = [];
    for (let k = 0; k < 34; k++) {
      if (counts[k] >= 4) continue;
      counts[k]++;
      if (canWinFastFromCounts(counts, melds)) {
        waits.push(TILE_TYPES[k].code);
      }
      counts[k]--;
    }
    counts[d]++;
    if (waits.length > 0) {
      hints[TILE_TYPES[d].code] = waits;
    }
  }
  return hints;
}

/**
 * Find legal Chi combinations from hand for a discarded tile.
 */
function getChiCombinations(concealedTiles, discardedTile) {
  if (!discardedTile || discardedTile.suit === 'z') return [];
  const suit = discardedTile.suit;
  const num = discardedTile.num;

  const findTile = (n) => concealedTiles.find((t) => t.suit === suit && t.num === n);
  const combos = [];

  // [num-2, num-1] + num
  if (num >= 3) {
    const t1 = findTile(num - 2);
    const t2 = findTile(num - 1);
    if (t1 && t2) combos.push([t1, t2]);
  }
  // [num-1, num+1] + num
  if (num >= 2 && num <= 8) {
    const t1 = findTile(num - 1);
    const t2 = findTile(num + 1);
    if (t1 && t2) combos.push([t1, t2]);
  }
  // [num+1, num+2] + num
  if (num <= 7) {
    const t1 = findTile(num + 1);
    const t2 = findTile(num + 2);
    if (t1 && t2) combos.push([t1, t2]);
  }
  return combos;
}

module.exports = {
  canWin,
  evaluateWin,
  getTingTiles,
  getDiscardTingHints,
  getChiCombinations
};
