'use strict';

const { canWin } = require('./evaluator');
const { pickWeakestTiles } = require('./skills');

function tryBotCastSkill(match, seat) {
  const p = match.players[seat];
  const unused = p.skills.filter((s) => !s.used && s.cardId !== 'nullify');
  if (unused.length === 0) return false;
  if (Math.random() > 0.34) return false;

  const cardInst = unused[0];
  const worst = pickWeakestTiles(p.hand, 1)[0];
  const opponents = [0, 1, 2, 3].filter((s) => s !== seat && match.players[s].hand.length >= 3);

  switch (cardInst.cardId) {
    case 'fortunes_favor':
    case 'silence_discard':
    case 'bountiful_harvest':
    case 'borrow_east_wind':
    case 'four_wind_carousel': {
      return match.castSkill(seat, cardInst.instanceId, {}).ok;
    }
    case 'sleight_of_hand':
    case 'hand_swap': {
      if (opponents.length > 0) {
        const targetSeat = opponents[Math.floor(Math.random() * opponents.length)];
        return match.castSkill(seat, cardInst.instanceId, {
          targetSeat,
          selectedTileId: worst?.id
        }).ok;
      }
      return false;
    }
    case 'polarity_reversal': {
      const targetSeat = opponents.length > 0 ? opponents[0] : seat;
      return match.castSkill(seat, cardInst.instanceId, { targetSeat }).ok;
    }
    case 'graveyard_recall': {
      if (match.getRecentClaimableDiscards(1).length > 0) {
        return match.castSkill(seat, cardInst.instanceId, { selectedTileId: worst?.id }).ok;
      }
      return false;
    }
    case 'tile_transmute': {
      const suited = p.hand.find((t) => t.suit !== 'z');
      if (suited) {
        const delta = suited.num <= 5 ? 1 : -1;
        return match.castSkill(seat, cardInst.instanceId, { tileId: suited.id, delta }).ok;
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

  if (canWin(p.hand, p.melds)) {
    match.declareSelfHu(seat);
    return;
  }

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
        match.declareAddedGang(seat, code);
        return;
      }
    }
  }

  if (tryBotCastSkill(match, seat)) {
    // Notice castSkill is now instant (0 sub-phases!), so check if we won or continue to discard after brief beat!
    if (match.phase !== 'PLAYING' || match.currentTurn !== seat) return;
    if (canWin(p.hand, p.melds)) {
      match.declareSelfHu(seat);
      return;
    }
  }

  const discard = pickWeakestTiles(p.hand, 1)[0] || p.hand[p.hand.length - 1];
  match.discardTile(seat, discard.id);
}

function runBotClaim(match, seat) {
  if (match.phase !== 'PLAYING' || match.subPhase !== 'CLAIM_WINDOW' || !match.claimState) return;
  const opts = match.claimState.optionsBySeat[seat];
  if (!opts || match.claimState.responses[seat]) return;

  if (opts.canHu) return match.submitClaim(seat, 'hu');
  if (opts.canGang) return match.submitClaim(seat, 'gang');
  if (opts.canPeng && Math.random() < 0.72) return match.submitClaim(seat, 'peng');
  if (opts.chiCombos.length > 0 && Math.random() < 0.45) {
    const pair = opts.chiCombos[0];
    return match.submitClaim(seat, 'chi', { tileIds: [pair[0].id, pair[1].id] });
  }
  match.submitClaim(seat, 'pass');
}

function runBotRobbingKong(match, seat) {
  if (match.subPhase !== 'ROBBING_KONG_WINDOW') return;
  match.respondRobbingKong(seat, 'hu');
}

module.exports = {
  runBotTurn,
  runBotClaim,
  runBotRobbingKong
};
