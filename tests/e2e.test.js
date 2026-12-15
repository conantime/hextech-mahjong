'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const TEST_DB = path.join(__dirname, '..', 'data', 'test_mahjong.sqlite');
try {
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
} catch (_) {}
process.env.MAHJONG_DB_PATH = TEST_DB;

const { getTileType, createDeck } = require('../src/mahjong/tiles');
const { canWin, evaluateWin, getTingTiles, getDiscardTingHints } = require('../src/mahjong/evaluator');
const { SKILL_CARDS } = require('../src/mahjong/skills');
const { MahjongMatch } = require('../src/mahjong/engine');
const { createAppServer } = require('../server');

function makeTiles(codes) {
  return codes.map((c, idx) => {
    const t = getTileType(c);
    assert.ok(t, `Invalid code ${c}`);
    return {
      id: idx + 1,
      code: t.code,
      suit: t.suit,
      num: t.num,
      sortKey: t.sortKey,
      name: t.name
    };
  });
}

function verifyPhysicalDeckIntegrity(match, contextLabel) {
  const allTiles = [...match.wall];
  for (const p of match.players) {
    allTiles.push(...p.hand);
    for (const m of p.melds) allTiles.push(...m.tiles);
    for (const d of p.discards) {
      if (!d.claimed) allTiles.push(d.tile);
    }
  }
  assert.equal(allTiles.length, 136, `[${contextLabel}] Total physical tiles must stay 136, got ${allTiles.length}`);
  const counts = new Map();
  for (const t of allTiles) counts.set(t.code, (counts.get(t.code) || 0) + 1);
  for (const [code, cnt] of counts.entries()) {
    assert.equal(cnt, 4, `[${contextLabel}] Tile ${code} must have 4 copies, got ${cnt}`);
  }
}

async function runTests() {
  console.log('1. Verifying QQ Mahjong Win Evaluator ("什么方式都可以胡")...');
  {
    assert.equal(createDeck().length, 136);

    const chicken = makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z','5z']);
    assert.equal(canWin(chicken), true);
    const evChicken = evaluateWin(chicken.slice(0, 13), [], chicken[13], { isSelfDraw: false });
    assert.ok(evChicken && evChicken.totalFan >= 1);

    const sevenPairs = makeTiles(['1m','1m','3m','3m','5p','5p','8p','8p','2s','2s','2s','2s','6z','6z']);
    assert.equal(canWin(sevenPairs), true);

    const orphans = makeTiles(['1m','9m','1p','9p','1s','9s','1z','2z','3z','4z','5z','6z','7z','7z']);
    assert.equal(canWin(orphans), true);

    const sevenStars = makeTiles(['1m','4m','7m','2p','5p','8p','3s','1z','2z','3z','4z','5z','6z','7z']);
    assert.equal(canWin(sevenStars), true);

    const all258 = makeTiles(['2m','2m','5m','8m','8m','2p','5p','5p','8p','2s','2s','5s','8s','8s']);
    assert.equal(canWin(all258), true);

    const waits = getTingTiles(makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z']));
    assert.deepEqual(waits, ['5z']);
    const hints = getDiscardTingHints(makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z','2z']));
    assert.deepEqual(hints['2z'], ['5z']);
  }
  console.log('   ✓ QQ Mahjong Win Evaluator passed!');

  console.log('2. Verifying Streamlined 1-Screen Hex Draft, Auto-Shield & Zero-Modal Skills...');
  {
    assert.equal(SKILL_CARDS.length, 12);
    for (const sk of SKILL_CARDS) {
      assert.ok(sk.triggerScene && sk.triggerScene.length >= 4, `${sk.id} missing triggerScene`);
      assert.ok(sk.triggerTiming && sk.triggerTiming.length >= 4, `${sk.id} missing triggerTiming`);
      assert.ok(sk.triggerEffect && sk.triggerEffect.length >= 4, `${sk.id} missing triggerEffect`);
    }

    const seats = [0, 1, 2, 3].map((i) => ({
      userId: i + 1,
      nickname: `Player${i}`,
      avatar: '🀄',
      beans: 10000,
      isBot: false
    }));
    const match = new MahjongMatch({ roomCode: 'TEST01', baseScore: 200, seats, fastTimers: false });

    // Verify 3 cards dealt upfront + 1 free reroll per card
    for (let s = 0; s < 4; s++) {
      assert.equal(match.players[s].skills.length, 3);
      const oldId = match.players[s].skills[0].cardId;
      const rr1 = match.rerollHexSkill(s, 0);
      assert.equal(rr1.ok, true);
      assert.notEqual(match.players[s].skills[0].cardId, oldId);
      // 2nd reroll on same slot must be rejected
      assert.equal(match.rerollHexSkill(s, 0).ok, false);
      assert.equal(match.confirmHexDraft(s).ok, true);
    }
    assert.equal(match.phase, 'PLAYING');
    verifyPhysicalDeckIntegrity(match, 'after_draft');

    // Inject deterministic skills to test Automatic 【无懈可击】 Shield + Direct Avatar Casting!
    match.players[0].skills = [
      { instanceId: 'test_sleight', cardId: 'sleight_of_hand', used: false },
      { instanceId: 'test_reversal', cardId: 'polarity_reversal', used: false },
      { instanceId: 'test_swap', cardId: 'hand_swap', used: false }
    ];
    match.players[1].skills = [
      { instanceId: 'test_nullify', cardId: 'nullify', used: false, autoShield: true },
      { instanceId: 'test_harvest', cardId: 'bountiful_harvest', used: false },
      { instanceId: 'test_peek', cardId: 'astral_peek', used: false }
    ];
    match.players[2].skills = [];
    match.players[3].skills = [];

    // Test A: Seat 0 casts 【顺手牵羊】 on Seat 1 (NO giveTileId needed!) -> Seat 1's Auto-Shield shatters it in 0ms!
    const cast1 = match.castSkill(0, 'test_sleight', { targetSeat: 1 });
    assert.equal(cast1.ok, true);
    assert.equal(cast1.nullified, true);
    assert.equal(cast1.bySeat, 1);
    assert.equal(match.players[1].skills[0].used, true, 'Auto-shield must consume nullify card');
    assert.equal(match.subPhase, 'TURN_ACTION', 'Zero modal stall!');
    verifyPhysicalDeckIntegrity(match, 'after_auto_nullify');

    // Test B: Seat 0 casts 【两极反转】 (1-tap!)
    assert.equal(match.turnDir, 1);
    const cast2 = match.castSkill(0, 'test_reversal', { targetSeat: 0 });
    assert.equal(cast2.ok, true);
    assert.equal(match.turnDir, -1);
    assert.equal(match.players[0].hand.length, 14);
    verifyPhysicalDeckIntegrity(match, 'after_polarity_reversal');

    // Test C: Seat 0 casts 【移形换影】 on Seat 2 (NO manual keepTileId needed — auto-keeps 14th tile!)
    const cast3 = match.castSkill(0, 'test_swap', { targetSeat: 2 });
    assert.equal(cast3.ok, true);
    assert.equal(match.players[0].hand.length, 14);
    assert.equal(match.players[2].hand.length, 13);
    assert.equal(match.players[2].swapShield, true);
    verifyPhysicalDeckIntegrity(match, 'after_hand_swap');

    // Test D (Regression): Bot holding an exposed Peng meld + 4th matching tile executes Added Kong (补杠) cleanly!
    const { runBotTurn } = require('../src/mahjong/bot');
    const botSeats = [0, 1, 2, 3].map((i) => ({
      userId: -(i + 1),
      nickname: `Bot${i}`,
      avatar: '🤖',
      beans: 10000,
      isBot: true
    }));
    const botMatch = new MahjongMatch({ roomCode: 'BOTKONG', baseScore: 200, seats: botSeats, fastTimers: true });
    // Set up Seat 0 with 1 Peng of '3m' and a 4th '3m' in hand (11 concealed + 1 Peng = 14 total)
    const threeMTiles = [];
    for (const src of [botMatch.wall, ...botMatch.players.map((p) => p.hand)]) {
      for (let i = src.length - 1; i >= 0 && threeMTiles.length < 4; i--) {
        if (src[i].code === '3m') threeMTiles.push(src.splice(i, 1)[0]);
      }
    }
    assert.equal(threeMTiles.length, 4);
    while (botMatch.players[0].hand.length < 10) {
      botMatch.players[0].hand.push(botMatch.wall.pop());
    }
    while (botMatch.players[0].hand.length > 10) {
      botMatch.wall.push(botMatch.players[0].hand.pop());
    }
    botMatch.players[0].melds = [{ type: 'peng', code: '3m', tiles: threeMTiles.slice(0, 3), fromSeat: 1 }];
    botMatch.players[0].hand.push(threeMTiles[3]);
    botMatch.currentTurn = 0;
    botMatch.subPhase = 'TURN_ACTION';

    runBotTurn(botMatch, 0);
    assert.equal(botMatch.players[0].melds[0].type === 'gang' || botMatch.subPhase === 'ROBBING_KONG_WINDOW', true);
    verifyPhysicalDeckIntegrity(botMatch, 'after_bot_added_kong');
    botMatch.destroy();

    // Test E (Full Match Simulation Stress Test): Run 8 complete 4-bot games start-to-SETTLEMENT!
    for (let g = 0; g < 8; g++) {
      await new Promise((resolve, reject) => {
        const sim = new MahjongMatch({
          roomCode: `SIM${g}`,
          baseScore: 200,
          seats: botSeats,
          fastTimers: true
        });
        const timeout = setTimeout(() => {
          sim.destroy();
          reject(new Error(`Simulated match ${g} timed out`));
        }, 5000);
        sim.on('finished', (st) => {
          clearTimeout(timeout);
          assert.ok(st && Array.isArray(st.players));
          sim.destroy();
          resolve();
        });
      });
    }

    match.destroy();
  }
  console.log('   ✓ Streamlined 1-Screen Draft, Auto-Shield, Bot Added-Kong & 8-Match Stress Test passed!');

  console.log('3. Running 4-Player Live HTTP Auth + WebSocket Matchmaking & Invite Room E2E test...');
  {
    const { server, lobby } = createAppServer({ fastTimers: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsBase = `ws://127.0.0.1:${port}/ws`;

    const accounts = [];
    for (let i = 1; i <= 4; i++) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `e2e_v2_${i}@qq.com`,
          nickname: `海克斯雀士${i}`,
          password: 'password123',
          avatar: '🀄'
        })
      }).then((r) => r.json());
      assert.equal(res.ok, true);
      accounts.push(res);
    }

    const clients = await Promise.all(
      accounts.map(
        (acc) =>
          new Promise((resolve, reject) => {
            const ws = new WebSocket(`${wsBase}?token=${acc.token}`);
            const inbox = [];
            ws.onmessage = (ev) => {
              const msg = JSON.parse(ev.data);
              inbox.push(msg);
              if (msg.type === 'welcome') resolve({ ws, inbox, user: acc.user });
            };
            ws.onerror = reject;
          })
      )
    );

    const waitForMsg = (client, predicate, timeoutMs = 4000) =>
      new Promise((resolve, reject) => {
        const existing = client.inbox.find(predicate);
        if (existing) return resolve(existing);
        const start = Date.now();
        const timer = setInterval(() => {
          const found = client.inbox.find(predicate);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > timeoutMs) {
            clearInterval(timer);
            reject(new Error('Timeout waiting for WS message'));
          }
        }, 20);
      });

    clients[0].ws.send(JSON.stringify({ type: 'create_room', name: '极简海克斯局', baseScore: 200 }));
    const hostRoomMsg = await waitForMsg(clients[0], (m) => m.type === 'room_state');
    const inviteCode = hostRoomMsg.room.roomCode;

    for (let i = 1; i < 4; i++) {
      clients[i].inbox.length = 0;
      clients[i].ws.send(JSON.stringify({ type: 'join_room', roomCode: inviteCode }));
      await waitForMsg(clients[i], (m) => m.type === 'room_state' && m.room.roomCode === inviteCode);
    }

    clients.forEach((c) => (c.inbox.length = 0));
    clients[0].ws.send(JSON.stringify({ type: 'room_start' }));

    await waitForMsg(
      clients[0],
      (m) => m.type === 'room_state' && m.room.match?.phase === 'HEX_DRAFT'
    );

    // Player 0 rerolls slot 1, then all 4 players click confirm!
    clients[0].inbox.length = 0;
    clients[0].ws.send(JSON.stringify({ type: 'hex_reroll', slotIndex: 1 }));
    await waitForMsg(clients[0], (m) => m.type === 'room_state' && m.event?.type === 'draft_reroll');

    for (const c of clients) {
      c.ws.send(JSON.stringify({ type: 'hex_confirm' }));
    }

    const playingState = await waitForMsg(
      clients[0],
      (m) => m.type === 'room_state' && m.room.match?.phase === 'PLAYING'
    );
    const dealerHand = playingState.room.match.players[0].hand;
    assert.equal(dealerHand.length, 14);

    clients[0].inbox.length = 0;
    clients[0].ws.send(JSON.stringify({ type: 'discard', tileId: dealerHand[0].id }));
    await waitForMsg(clients[0], (m) => m.type === 'room_state');

    for (const c of clients) c.ws.close();
    for (const room of lobby.rooms.values()) {
      if (room.match) room.match.destroy();
    }
    await new Promise((resolve) => server.close(resolve));
    try {
      if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    } catch (_) {}
  }
  console.log('   ✓ 4-Player Live Auth, Reroll Draft & WebSocket E2E test passed!');
  console.log('\n🎉 ALL STREAMLINED HEXTECH TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
