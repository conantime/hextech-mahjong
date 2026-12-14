'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

// Isolate test database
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
    for (const m of p.melds) {
      allTiles.push(...m.tiles);
    }
    for (const d of p.discards) {
      if (!d.claimed) allTiles.push(d.tile);
    }
  }
  if (match.skillPrompt?.revealedTiles) {
    allTiles.push(...match.skillPrompt.revealedTiles);
  }
  assert.equal(allTiles.length, 136, `[${contextLabel}] Total physical tiles must stay 136, got ${allTiles.length}`);
  const counts = new Map();
  for (const t of allTiles) {
    counts.set(t.code, (counts.get(t.code) || 0) + 1);
  }
  for (const [code, cnt] of counts.entries()) {
    assert.equal(cnt, 4, `[${contextLabel}] Tile ${code} must have 4 copies, got ${cnt}`);
  }
}

async function runTests() {
  console.log('1. Verifying QQ Mahjong Win Evaluator ("什么方式都可以胡")...');
  {
    assert.equal(createDeck().length, 136);

    // Chicken / Basic Mixed Hand (鸡胡)
    const chicken = makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z','5z']);
    assert.equal(canWin(chicken), true);
    const evChicken = evaluateWin(chicken.slice(0, 13), [], chicken[13], { isSelfDraw: false });
    assert.ok(evChicken && evChicken.totalFan >= 1);

    // Seven Pairs & Luxury Seven Pairs (七小对 / 豪华七对)
    const sevenPairs = makeTiles(['1m','1m','3m','3m','5p','5p','8p','8p','2s','2s','2s','2s','6z','6z']);
    assert.equal(canWin(sevenPairs), true);
    const evSP = evaluateWin(sevenPairs.slice(0, 13), [], sevenPairs[13], { isSelfDraw: true });
    assert.ok(evSP.fans.some((f) => f.name === '豪华七对'));

    // Thirteen Orphans (十三幺)
    const orphans = makeTiles(['1m','9m','1p','9p','1s','9s','1z','2z','3z','4z','5z','6z','7z','7z']);
    assert.equal(canWin(orphans), true);
    const evOrphans = evaluateWin(orphans.slice(0, 13), [], orphans[13]);
    assert.ok(evOrphans.fans.some((f) => f.name === '十三幺'));

    // Seven Stars Unrelated (七星不靠)
    const sevenStars = makeTiles(['1m','4m','7m','2p','5p','8p','3s','1z','2z','3z','4z','5z','6z','7z']);
    assert.equal(canWin(sevenStars), true);
    const evStars = evaluateWin(sevenStars.slice(0, 13), [], sevenStars[13]);
    assert.ok(evStars.fans.some((f) => f.name === '七星不靠'));

    // All 2-5-8 (将将胡)
    const all258 = makeTiles(['2m','2m','5m','8m','8m','2p','5p','5p','8p','2s','2s','5s','8s','8s']);
    assert.equal(canWin(all258), true);

    // Ting waits & Discard Ting Hints
    const waits = getTingTiles(makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z']));
    assert.deepEqual(waits, ['5z']);
    const hints = getDiscardTingHints(makeTiles(['1m','2m','3m','4p','5p','6p','7s','8s','9s','1z','1z','1z','5z','2z']));
    assert.deepEqual(hints['2z'], ['5z']);
  }
  console.log('   ✓ QQ Mahjong Win Evaluator passed!');

  console.log('2. Verifying all 12 Hex Skill Cards metadata & mechanics + 136-tile conservation...');
  {
    assert.equal(SKILL_CARDS.length, 12);
    for (const sk of SKILL_CARDS) {
      assert.ok(sk.triggerScene && sk.triggerScene.length > 5, `${sk.id} missing triggerScene`);
      assert.ok(sk.triggerTiming && sk.triggerTiming.length > 5, `${sk.id} missing triggerTiming`);
      assert.ok(sk.triggerEffect && sk.triggerEffect.length > 5, `${sk.id} missing triggerEffect`);
    }

    const seats = [0, 1, 2, 3].map((i) => ({
      userId: i + 1,
      nickname: `Player${i}`,
      avatar: '🀄',
      beans: 10000,
      isBot: false
    }));
    const match = new MahjongMatch({ roomCode: 'TEST01', baseScore: 200, seats, fastTimers: false });

    // Complete 3-round Hex draft -> verify strictly 3 cards per player
    for (let s = 0; s < 4; s++) {
      for (let r = 0; r < 3; r++) {
        const choices = match.players[s].draftRounds[r];
        const res = match.pickHexSkill(s, choices[0]);
        assert.equal(res.ok, true);
      }
      assert.equal(match.players[s].skills.length, 3);
      // 4th pick must be rejected!
      assert.equal(match.pickHexSkill(s, 'nullify').ok, false);
    }
    assert.equal(match.phase, 'PLAYING');
    verifyPhysicalDeckIntegrity(match, 'after_draft');

    // Inject deterministic skill loadout on Seat 0 and 【无懈可击】 on Seat 1 to test counterplay & all iconic skills!
    match.players[0].skills = [
      { instanceId: 'test_sleight', cardId: 'sleight_of_hand', used: false },
      { instanceId: 'test_reversal', cardId: 'polarity_reversal', used: false },
      { instanceId: 'test_swap', cardId: 'hand_swap', used: false }
    ];
    match.players[1].skills = [
      { instanceId: 'test_nullify_1', cardId: 'nullify', used: false },
      { instanceId: 'test_carousel', cardId: 'four_wind_carousel', used: false },
      { instanceId: 'test_east', cardId: 'borrow_east_wind', used: false }
    ];
    match.players[2].skills = [];
    match.players[3].skills = [];

    // Test A: Seat 0 casts 【顺手牵羊】 on Seat 1 -> Seat 1 counters with 【无懈可击】!
    const giveId = match.players[0].hand[0].id;
    const cast1 = match.castSkill(0, 'test_sleight', { targetSeat: 1, giveTileId: giveId });
    assert.equal(cast1.ok, true);
    assert.equal(match.subPhase, 'SKILL_COUNTER_WINDOW');

    const counterRes = match.respondSkillCounter(1, 'nullify');
    assert.equal(counterRes.ok, true);
    assert.equal(counterRes.nullified, true);
    assert.equal(match.subPhase, 'TURN_ACTION');
    verifyPhysicalDeckIntegrity(match, 'after_nullify');

    // Test B: Seat 0 casts 【两极反转】 (now Seat 1's 无懈可击 is spent, so resolves immediately!)
    assert.equal(match.turnDir, 1);
    const cast2 = match.castSkill(0, 'test_reversal', { targetSeat: 0 });
    assert.equal(cast2.ok, true);
    assert.equal(match.turnDir, -1, 'Turn direction must reverse to -1');
    assert.equal(match.players[0].hand.length, 14);
    verifyPhysicalDeckIntegrity(match, 'after_polarity_reversal');

    // Test C: Seat 0 casts 【移形换影】 (Hand Swap) with Seat 2!
    const keepTileId = match.players[0].hand[0].id;
    const cast3 = match.castSkill(0, 'test_swap', { targetSeat: 2, keepTileId });
    assert.equal(cast3.ok, true);
    assert.equal(match.players[0].hand.length, 14);
    assert.equal(match.players[2].hand.length, 13);
    assert.equal(match.players[2].swapShield, true);
    verifyPhysicalDeckIntegrity(match, 'after_hand_swap');

    match.destroy();
  }
  console.log('   ✓ All Hex Skill Cards, 【无懈可击】 Counterplay & 136-tile invariants passed!');

  console.log('3. Running 4-Player Live HTTP Auth + WebSocket Matchmaking & Invite Room E2E test...');
  {
    const { server, lobby } = createAppServer({ fastTimers: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsBase = `ws://127.0.0.1:${port}/ws`;

    // Register 4 players via Email
    const accounts = [];
    for (let i = 1; i <= 4; i++) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `e2e_user_${i}@qq.com`,
          nickname: `测试雀士${i}号`,
          password: 'password123',
          avatar: '🀄'
        })
      }).then((r) => r.json());
      assert.equal(res.ok, true, `Register user ${i} failed: ${res.error}`);
      assert.equal(res.user.beans, 10000);
      accounts.push(res);
    }

    // Connect 4 concurrent WebSocket clients
    const clients = await Promise.all(
      accounts.map(
        (acc) =>
          new Promise((resolve, reject) => {
            const ws = new WebSocket(`${wsBase}?token=${acc.token}`);
            const inbox = [];
            ws.onmessage = (ev) => {
              const msg = JSON.parse(ev.data);
              inbox.push(msg);
              if (msg.type === 'welcome') {
                resolve({ ws, inbox, user: acc.user, token: acc.token });
              }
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

    // Scenario A: Host creates room, 3 friends check invite endpoint & join via roomCode!
    clients[0].ws.send(JSON.stringify({ type: 'create_room', name: '四好友海克斯局', baseScore: 200 }));
    const hostRoomMsg = await waitForMsg(clients[0], (m) => m.type === 'room_state');
    const inviteCode = hostRoomMsg.room.roomCode;
    assert.equal(inviteCode.length, 6);

    // Check HTTP room invite preview endpoint (used when friend clicks invite URL)
    const previewRes = await fetch(`${baseUrl}/api/rooms/${inviteCode}`).then((r) => r.json());
    assert.equal(previewRes.ok, true);
    assert.equal(previewRes.room.roomCode, inviteCode);

    // Friends 2, 3, 4 join via invite roomCode
    for (let i = 1; i < 4; i++) {
      clients[i].inbox.length = 0;
      clients[i].ws.send(JSON.stringify({ type: 'join_room', roomCode: inviteCode }));
      await waitForMsg(clients[i], (m) => m.type === 'room_state' && m.room.roomCode === inviteCode);
    }

    // Host starts the 4-player match!
    clients.forEach((c) => (c.inbox.length = 0));
    clients[0].ws.send(JSON.stringify({ type: 'room_start' }));

    const draftMsg = await waitForMsg(
      clients[0],
      (m) => m.type === 'room_state' && m.room.match && m.room.match.phase === 'HEX_DRAFT'
    );
    assert.equal(draftMsg.room.match.players.length, 4);

    // All 4 human players pick their 3 Hex Skill Cards
    for (const c of clients) {
      for (let step = 0; step < 3; step++) {
        const latestRoom = [...c.inbox]
          .reverse()
          .find((m) => m.type === 'room_state' && m.room.match)?.room;
        const me = latestRoom.match.players[latestRoom.viewerSeat];
        if (me.currentDraftChoices) {
          c.inbox.length = 0;
          c.ws.send(JSON.stringify({ type: 'hex_pick', cardId: me.currentDraftChoices[0] }));
          await waitForMsg(c, (m) => m.type === 'room_state');
        }
      }
    }

    // Verify match entered PLAYING phase and dealer can discard
    const playingState = await waitForMsg(
      clients[0],
      (m) => m.type === 'room_state' && m.room.match?.phase === 'PLAYING'
    );
    const dealerHand = playingState.room.match.players[0].hand;
    assert.equal(dealerHand.length, 14);

    clients[0].inbox.length = 0;
    clients[0].ws.send(JSON.stringify({ type: 'discard', tileId: dealerHand[0].id }));
    await waitForMsg(clients[0], (m) => m.type === 'room_state');

    // Also verify 4-player Matchmaking Queue flow!
    for (const c of clients) {
      c.inbox.length = 0;
      c.ws.send(JSON.stringify({ type: 'leave_room' }));
      await waitForMsg(c, (m) => m.type === 'left_room');
    }

    clients.forEach((c) => (c.inbox.length = 0));
    for (const c of clients) {
      c.ws.send(JSON.stringify({ type: 'matchmaking_join', baseScore: 200 }));
    }

    // All 4 players should automatically match into a brand-new 4-player match!
    const matchedMsg = await waitForMsg(
      clients[3],
      (m) => m.type === 'room_state' && m.room.match?.phase === 'HEX_DRAFT'
    );
    assert.ok(matchedMsg.room.roomCode !== inviteCode, 'Matchmaking must create a new 4-player match room');

    // Clean shutdown
    for (const c of clients) c.ws.close();
    for (const room of lobby.rooms.values()) {
      if (room.match) room.match.destroy();
    }
    clearInterval(server._wsHeartbeat);
    await new Promise((resolve) => server.close(resolve));
    try {
      if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    } catch (_) {}
  }
  console.log('   ✓ 4-Player Live Auth, Matchmaking & Invite Room WebSocket E2E test passed!');
  console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
