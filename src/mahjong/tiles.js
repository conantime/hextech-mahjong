'use strict';

const crypto = require('node:crypto');

const SUIT_NAMES = {
  m: '万',
  p: '筒',
  s: '条',
  z: '字'
};

const NUM_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_NAMES = ['', '东风', '南风', '西风', '北风', '红中', '发财', '白板'];
const HONOR_SHORT = ['', '东', '南', '西', '北', '中', '发', '白'];

// All 34 canonical tile types (sortKey 0..33)
// 0..8: 1m..9m | 9..17: 1p..9p | 18..26: 1s..9s | 27..33: 1z..7z
const TILE_TYPES = [];

for (const [sIdx, suit] of ['m', 'p', 's'].entries()) {
  for (let num = 1; num <= 9; num++) {
    const sortKey = sIdx * 9 + (num - 1);
    const code = `${num}${suit}`;
    const name = `${NUM_CN[num]}${SUIT_NAMES[suit]}`;
    TILE_TYPES.push({
      sortKey,
      code,
      suit,
      num,
      name,
      shortName: name,
      isHonor: false,
      isTerminal: num === 1 || num === 9
    });
  }
}

for (let num = 1; num <= 7; num++) {
  const sortKey = 27 + (num - 1);
  const code = `${num}z`;
  TILE_TYPES.push({
    sortKey,
    code,
    suit: 'z',
    num,
    name: HONOR_NAMES[num],
    shortName: HONOR_SHORT[num],
    isHonor: true,
    isTerminal: false
  });
}

const CODE_TO_TYPE = new Map(TILE_TYPES.map((t) => [t.code, t]));

function getTileType(codeOrKey) {
  if (typeof codeOrKey === 'number') {
    return TILE_TYPES[codeOrKey] || null;
  }
  return CODE_TO_TYPE.get(codeOrKey) || null;
}

function createDeck() {
  const deck = [];
  let id = 0;
  for (const t of TILE_TYPES) {
    for (let copy = 0; copy < 4; copy++) {
      deck.push({
        id: id++,
        code: t.code,
        suit: t.suit,
        num: t.num,
        sortKey: t.sortKey,
        name: t.name,
        copy
      });
    }
  }
  return deck;
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function createShuffledDeck() {
  return shuffleArray(createDeck());
}

function sortTiles(tiles) {
  return [...tiles].sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id));
}

function polarCode(code) {
  const t = CODE_TO_TYPE.get(code);
  if (!t || t.isHonor) return code;
  const mirrorNum = 10 - t.num;
  return `${mirrorNum}${t.suit}`;
}

function tilesToCounts(tiles) {
  const counts = new Array(34).fill(0);
  for (const t of tiles) {
    const key = typeof t === 'number' ? t : (t.sortKey ?? CODE_TO_TYPE.get(t.code || t)?.sortKey);
    if (key !== undefined) counts[key]++;
  }
  return counts;
}

module.exports = {
  TILE_TYPES,
  CODE_TO_TYPE,
  getTileType,
  createDeck,
  createShuffledDeck,
  shuffleArray,
  sortTiles,
  polarCode,
  tilesToCounts
};
