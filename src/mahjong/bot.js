'use strict';

const { canWin } = require('./evaluator');

/**
 * Smart AI Bot for QQ Mahjong + Hextech Skill Cards
 */
function evaluateTileKeepValue(hand, tile) {
  let val = 0;
  for (const other of hand) {
    if (other.id === tile.id) continue;
    if (other.code === tile.code) {
      val += 15; // Pair / Triplet potential
    } else if (tile.suit !== 'z' && other.suit === tile.suit) {
      const diff = Math.abs(other.num - tile.num);
      if (diff === 1) val += 8; // Adjacent sequence
      else if (diff === 2) val += 4; // Kanchan wait
      else val += 0.5;
    }
  }
  if (tile.suit !== 'z' && tile.num >= 3 && tile.num <= 7) {
    val += 2; // Middle tiles connect easier
  }
  return val;
}

function chooseWorstTile(hand) {
  let worst = hand[0];
  let minVal = Infinity;
  for (const t of hand) {
    const v = evaluateTileKeepValue(hand, t);
    if (v < minVal) {
      minVal = v;
      worst = t;
    }
  }
  return worst;
}

function runBotDraft(match, seat) {
  if (match.phase !== 'HEX_DRAFT') return;
  const p = match.players[seat];
  if (!p || p.draftStep >= 3) return;

  // Prefer iconic interactive cards when available
  const priority = [
    'nullify',
    'sleight_of_hand',
    'polarity_reversal',
    'hand_swap',
    'fortunes_favor',
    'borrow_east_wind',
    'bountiful_harvest',
    'silence_discard',
    'astral_peek'
  ];

  while (p.draftStep < 3 && match.phase === 'HEX_DRAFT') {
    const choices = p.draftRounds[p.draftStep];
    const picked = priority.find((id) => choices.includes(id)) || choices[0];
    match.pickHexSkill(seat, picked);
  }
}

function tryBotCastSkill(match, seat) {
  const p = match.players[seat];
  const unused = p.skills.filter((s) => !s.used && s.cardId !== 'nullify');
  if (unused.length === 0) return false;
  // ~32% tactical probability per turn so bots use their 3 skills across the match organically
  if (Math.random() > 0.35) return false;

  const cardInst = unused[0];
  const worst = chooseWorstTile(p.hand);
  const opponents = [0, 1, 2, 3].filter((s) => s !== seat && match.players[s].hand.length >= 3);

  switch (cardInst.cardId) {
    case 'fortunes_favor':
    case 'silence_discard': {
      const res = match.castSkill(seat, cardInst.instanceId, {});
      return res.ok;
    }
    case 'four_wind_carousel': {
      if (match.wall.length >= 40) {
        return match.castSkill(seat, cardInst.instanceId, {}).ok;
      }
      return false;
    }
    case 'sleight_of_hand': {
      if (opponents.length > 0 && worst) {
        const targetSeat = opponents[Math.floor(Math.random() * opponents.length)];
        return match.castSkill(seat, cardInst.instanceId, {
          targetSeat,
          giveTileId: worst.id
        }).ok;
      }
      return false;
    }
    case 'polarity_reversal': {
      const targetSeat = opponents.length > 0 ? opponents[0] : seat;
      return match.castSkill(seat, cardInst.instanceId, { targetSeat }).ok;
    }
    case 'borrow_east_wind': {
      if (match.wall.length >= 6 && worst) {
        return match.castSkill(seat, cardInst.instanceId, { tileIds: [worst.id] }).ok;
      }
      return false;
    }
    case 'astral_peek':
    case 'bountiful_harvest': {
      if (match.wall.length >= 6) {
        return match.castSkill(seat, cardInst.instanceId, {}).ok;
      }
      return false;
    }
    default:
      return false;
  }
}

function runBotTurn(match, seat) {
  if (match.phase !== 'PLAYING' || match.subPhase !== 'TURN_ACTION' || match.currentTurn !== seat) {
    return;
  }
  const p = match.players[seat];

  // 1. Always Self-Hu if winning!
  if (canWin(p.hand, p.melds)) {
    match.declareSelfHu(seat);
    return;
  }

  // 2. Concealed Gang if available
  if (match.wall.length > 0) {
    const counts = new Map();
    for (const t of p.hand) counts.set(t.code, (counts.get(t.code) || 0) + 1);
    for (const [code, cnt] of counts.entries()) {
      if (cnt === 4) {
        match.declareConcealedGang(seat, code);
        return;
      }
    }
    for (const m of p.melds) {
      if (m.type === 'peng' && counts.get(m.code) >= 1) {
        match.declareAddedGang(seat, m.code);
        return;
      }
    }
  }

  // 3. Consider casting a Hex Skill Card
  if (tryBotCastSkill(match, seat)) {
    return; // Engine will re-trigger runBotTurn after skill / counter window finishes!
  }

  // 4. Discard lowest-synergy tile
  const discard = chooseWorstTile(p.hand);
  match.discardTile(seat, discard.id);
}

function runBotClaim(match, seat) {
  if (match.phase !== 'PLAYING' || match.subPhase !== 'CLAIM_WINDOW' || !match.claimState) return;
  const opts = match.claimState.optionsBySeat[seat];
  if (!opts || match.claimState.responses[seat]) return;

  if (opts.canHu) {
    match.submitClaim(seat, 'hu');
    return;
  }
  if (opts.canGang) {
    match.submitClaim(seat, 'gang');
    return;
  }
  if (opts.canPeng && Math.random() < 0.72) {
    match.submitClaim(seat, 'peng');
    return;
  }
  if (opts.chiCombos.length > 0 && Math.random() < 0.45) {
    const pair = opts.chiCombos[0];
    match.submitClaim(seat, 'chi', { tileIds: [pair[0].id, pair[1].id] });
    return;
  }
  match.submitClaim(seat, 'pass');
}

function runBotRobbingKong(match, seat) {
  if (match.subPhase !== 'ROBBING_KONG_WINDOW') return;
  match.respondRobbingKong(seat, 'hu');
}

function runBotCounter(match, seat) {
  if (match.subPhase !== 'SKILL_COUNTER_WINDOW' || !match.pendingSkill) return;
  const ps = match.pendingSkill;
  // Counter if directly targeted, or 50% chance against enemy Prismatic skill
  const isTargeted = ps.targetSeat === seat;
  const isEnemyPrismatic = ps.casterSeat !== seat && ps.meta.tier === 'prismatic' && ps.counterChain.length % 2 === 0;
  const isProtectingOwnSkill = ps.casterSeat === seat && ps.counterChain.length % 2 === 1;

  if (isTargeted || isProtectingOwnSkill || (isEnemyPrismatic && Math.random() < 0.5)) {
    match.respondSkillCounter(seat, 'nullify');
  } else {
    match.respondSkillCounter(seat, 'pass');
  }
}

function runBotSubPrompt(match, seat) {
  if (match.subPhase !== 'SKILL_SUBPROMPT' || !match.skillPrompt) return;
  const sp = match.skillPrompt;
  const p = match.players[seat];
  const worst = chooseWorstTile(p.hand);

  if (sp.type === 'astral_peek' && sp.peekTiles.length > 0 && worst) {
    match.resolveSkillSubPrompt(seat, {
      wallTileId: sp.peekTiles[0].id,
      handTileId: worst.id
    });
    return;
  }
  if (sp.type === 'bountiful_harvest' && sp.revealedTiles.length > 0 && worst) {
    match.resolveSkillSubPrompt(seat, {
      swaps: [{ revealedTileId: sp.revealedTiles[0].id, handTileId: worst.id }]
    });
    return;
  }
  match.resolveSkillSubPrompt(seat, {});
}

module.exports = {
  runBotDraft,
  runBotTurn,
  runBotClaim,
  runBotRobbingKong,
  runBotCounter,
  runBotSubPrompt
};
