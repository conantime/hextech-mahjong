'use strict';

/**
 * Hardware-Accelerated On-Table Hextech Visual Effects (VFX) Engine
 * Renders flying energy projectiles, 3D tile flights, hexagonal force-field shield shatters,
 * polarity shockwave rings, dual teleport portals, and hand-tile 3D flip waves.
 */
window.MahjongVFX = (function () {
  function getLayer() {
    let layer = document.getElementById('hex-vfx-layer');
    if (!layer) {
      const arena = document.querySelector('.jade-table-felt') || document.body;
      layer = document.createElement('div');
      layer.id = 'hex-vfx-layer';
      layer.className = 'hex-vfx-layer';
      arena.appendChild(layer);
    }
    return layer;
  }

  function toLocalCoords(layer, clientX, clientY) {
    const rect = layer.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top
    };
  }

  function getSeatPoint(layer, absSeat, viewerSeat) {
    const rel = ((absSeat - viewerSeat) % 4 + 4) % 4;
    let el = null;
    if (rel === 0) {
      el = document.getElementById('self-player-plaque') || document.getElementById('self-hand-area');
    } else {
      const zone = document.getElementById(`seat-rel-${rel}`);
      el = (zone && zone.querySelector('.opp-plaque')) || zone;
    }
    if (!el) return getCenterPoint(layer);
    const r = el.getBoundingClientRect();
    return toLocalCoords(layer, r.left + r.width / 2, r.top + r.height / 2);
  }

  function getCenterPoint(layer) {
    const comp = document.getElementById('center-compass');
    if (comp) {
      const r = comp.getBoundingClientRect();
      return toLocalCoords(layer, r.left + r.width / 2, r.top + r.height / 2);
    }
    const r = layer.getBoundingClientRect();
    return { x: r.width / 2, y: r.height * 0.42 };
  }

  function spawnEl(layer, className, html = '', ttlMs = 1200) {
    const el = document.createElement('div');
    el.className = className;
    if (html) el.innerHTML = html;
    layer.appendChild(el);
    setTimeout(() => el.remove(), ttlMs);
    return el;
  }

  function spawnBeam(layer, p1, p2, colorClass = 'beam-gold', durMs = 480) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.max(10, Math.hypot(dx, dy));
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

    const beam = spawnEl(layer, `vfx-beam ${colorClass}`, '', durMs + 80);
    beam.style.left = `${p1.x}px`;
    beam.style.top = `${p1.y}px`;
    beam.style.width = `${dist}px`;
    beam.style.transform = `rotate(${angle}deg)`;
  }

  function spawnFlyingTile(layer, p1, p2, { color = 'jade', delayMs = 0, durMs = 560, tileCode = null } = {}) {
    setTimeout(() => {
      const inner =
        tileCode && window.TilesUI
          ? `<div class="mj-tile xs">${window.TilesUI.getTileSVG(tileCode)}</div>`
          : `<div class="vfx-flying-tile-block ${color}"></div>`;
      const el = spawnEl(layer, 'vfx-flying-parcel', inner, durMs + 100);
      el.style.left = `${p1.x}px`;
      el.style.top = `${p1.y}px`;
      el.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.75) rotate(-12deg)', opacity: 0.2 },
          {
            transform: `translate(calc(-50% + ${(p2.x - p1.x) * 0.5}px), calc(-50% + ${(p2.y - p1.y) * 0.5 - 28}px)) scale(1.18) rotate(8deg)`,
            opacity: 1,
            offset: 0.5
          },
          {
            transform: `translate(calc(-50% + ${p2.x - p1.x}px), calc(-50% + ${p2.y - p1.y}px)) scale(0.85) rotate(0deg)`,
            opacity: 0
          }
        ],
        { duration: durMs, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );
    }, delayMs);
  }

  function spawnRingBurst(layer, pt, tierClass = 'ring-gold', ttlMs = 800) {
    const ring = spawnEl(layer, `vfx-shockwave ${tierClass}`, '', ttlMs);
    ring.style.left = `${pt.x}px`;
    ring.style.top = `${pt.y}px`;
  }

  function rippleHandTiles(mode = 'flip') {
    const tiles = document.querySelectorAll('#self-hand-area .mj-tile');
    tiles.forEach((el, idx) => {
      setTimeout(() => {
        el.classList.remove('vfx-tile-flip', 'vfx-tile-glow');
        void el.offsetWidth;
        el.classList.add(mode === 'flip' ? 'vfx-tile-flip' : 'vfx-tile-glow');
        setTimeout(() => el.classList.remove('vfx-tile-flip', 'vfx-tile-glow'), 620);
      }, idx * 28);
    });
  }

  function shakeTable() {
    const felt = document.querySelector('.jade-table-felt');
    if (!felt) return;
    felt.classList.remove('vfx-table-shake');
    void felt.offsetWidth;
    felt.classList.add('vfx-table-shake');
    setTimeout(() => felt.classList.remove('vfx-table-shake'), 420);
  }

  /**
   * Main dispatcher triggered on skill resolution or shield deflection!
   */
  function playSkillVFX(vfx, viewerSeat = 0) {
    if (!vfx) return;
    const layer = getLayer();
    const center = getCenterPoint(layer);
    const fromPt = Number.isInteger(vfx.fromSeat) ? getSeatPoint(layer, vfx.fromSeat, viewerSeat) : center;
    const toPt = Number.isInteger(vfx.toSeat) ? getSeatPoint(layer, vfx.toSeat, viewerSeat) : center;

    switch (vfx.type) {
      case 'nullify_shatter': {
        // Incoming spell projectile -> slams into Hexagonal Cyan Shield Dome -> shatters into shards!
        spawnBeam(layer, fromPt, toPt, 'beam-gold', 240);
        setTimeout(() => {
          shakeTable();
          // Hexagonal Force-Field Dome
          const dome = spawnEl(
            layer,
            'vfx-hex-shield-dome',
            `<svg viewBox="0 0 100 100"><polygon points="50,4 93,27 93,73 50,96 7,73 7,27" fill="rgba(34,211,238,0.25)" stroke="#67e8f9" stroke-width="4"/></svg>
             <div class="vfx-shield-caption">🛡️ 无懈可击！</div>`,
            850
          );
          dome.style.left = `${toPt.x}px`;
          dome.style.top = `${toPt.y}px`;

          // 10 radial crystal shatter shards
          for (let i = 0; i < 10; i++) {
            const ang = (i / 10) * Math.PI * 2;
            const dist = 54 + (i % 3) * 18;
            const shard = spawnEl(layer, 'vfx-crystal-shard', '', 680);
            shard.style.left = `${toPt.x}px`;
            shard.style.top = `${toPt.y}px`;
            shard.animate(
              [
                { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1 },
                {
                  transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0.2) rotate(${140 + i * 35}deg)`,
                  opacity: 0
                }
              ],
              { duration: 620, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
            );
          }
        }, 190);
        break;
      }

      case 'sleight_of_hand': {
        spawnBeam(layer, fromPt, toPt, 'beam-gold', 450);
        spawnRingBurst(layer, toPt, 'ring-gold', 700);
        // Snatched tile flies target -> caster; dumped tile flies caster -> target
        spawnFlyingTile(layer, toPt, fromPt, { color: 'gold', delayMs: 80, durMs: 560 });
        spawnFlyingTile(layer, fromPt, toPt, { color: 'jade', delayMs: 140, durMs: 560 });
        if (vfx.fromSeat === viewerSeat || vfx.toSeat === viewerSeat) {
          setTimeout(() => rippleHandTiles('glow'), 450);
        }
        break;
      }

      case 'hand_swap': {
        // Dual Prismatic Portals + Twin Crossing Tile Streams!
        spawnRingBurst(layer, fromPt, 'ring-prismatic', 950);
        spawnRingBurst(layer, toPt, 'ring-prismatic', 950);
        spawnBeam(layer, fromPt, toPt, 'beam-prismatic', 650);
        for (let i = 0; i < 4; i++) {
          spawnFlyingTile(layer, fromPt, toPt, { color: 'prismatic', delayMs: i * 75, durMs: 620 });
          spawnFlyingTile(layer, toPt, fromPt, { color: 'cyan', delayMs: i * 75 + 35, durMs: 620 });
        }
        if (vfx.fromSeat === viewerSeat || vfx.toSeat === viewerSeat) {
          setTimeout(() => rippleHandTiles('flip'), 380);
        }
        break;
      }

      case 'polarity_reversal': {
        // Massive Yin-Yang Polarity Shockwave + Compass 360 Reverse Spin + Tile 3D Flip!
        spawnRingBurst(layer, center, 'ring-prismatic-giant', 1050);
        spawnRingBurst(layer, toPt, 'ring-cyan', 850);
        const comp = document.getElementById('center-compass');
        if (comp) {
          comp.classList.remove('vfx-compass-spin');
          void comp.offsetWidth;
          comp.classList.add('vfx-compass-spin');
          setTimeout(() => comp.classList.remove('vfx-compass-spin'), 850);
        }
        if (vfx.toSeat === viewerSeat) {
          rippleHandTiles('flip');
        }
        break;
      }

      case 'four_wind_carousel': {
        // 4-Seat Simultaneous Cyclone Tile Rotation!
        spawnRingBurst(layer, center, 'ring-prismatic-giant', 1000);
        const dir = vfx.turnDir === -1 ? -1 : 1;
        for (let s = 0; s < 4; s++) {
          const next = (s + dir + 4) % 4;
          const pA = getSeatPoint(layer, s, viewerSeat);
          const pB = getSeatPoint(layer, next, viewerSeat);
          spawnFlyingTile(layer, pA, pB, { color: 'prismatic', delayMs: 40, durMs: 680 });
          spawnFlyingTile(layer, pA, pB, { color: 'gold', delayMs: 140, durMs: 680 });
        }
        setTimeout(() => rippleHandTiles('flip'), 460);
        break;
      }

      case 'fortunes_favor': {
        spawnRingBurst(layer, fromPt, 'ring-gold', 900);
        for (let i = 0; i < 10; i++) {
          const mote = spawnEl(layer, 'vfx-gold-mote', '✦', 900);
          mote.style.left = `${fromPt.x + (Math.random() - 0.5) * 110}px`;
          mote.style.top = `${fromPt.y + 10}px`;
          mote.animate(
            [
              { transform: 'translate(-50%, 0) scale(0.6)', opacity: 0 },
              { transform: 'translate(-50%, -45px) scale(1.2)', opacity: 1, offset: 0.4 },
              { transform: 'translate(-50%, -95px) scale(0.4)', opacity: 0 }
            ],
            { duration: 820, delay: i * 45, easing: 'ease-out', fill: 'forwards' }
          );
        }
        if (vfx.fromSeat === viewerSeat) rippleHandTiles('glow');
        break;
      }

      case 'graveyard_recall': {
        spawnRingBurst(layer, center, 'ring-cyan', 650);
        spawnFlyingTile(layer, center, toPt, { color: 'cyan', durMs: 560, tileCode: vfx.tileCode });
        break;
      }

      case 'tile_transmute': {
        spawnRingBurst(layer, fromPt, 'ring-cyan', 650);
        if (vfx.fromSeat === viewerSeat && vfx.tileId !== undefined) {
          const targetTile = document.querySelector(`#self-hand-area .mj-tile[data-tile-id="${vfx.tileId}"]`);
          if (targetTile) {
            targetTile.classList.add('vfx-tile-flip');
            setTimeout(() => targetTile.classList.remove('vfx-tile-flip'), 650);
          } else {
            rippleHandTiles('glow');
          }
        }
        break;
      }

      case 'bountiful_harvest': {
        spawnRingBurst(layer, center, 'ring-gold', 800);
        spawnFlyingTile(layer, center, fromPt, { color: 'gold', delayMs: 50, durMs: 550 });
        spawnFlyingTile(layer, center, fromPt, { color: 'gold', delayMs: 150, durMs: 550 });
        if (vfx.fromSeat === viewerSeat) setTimeout(() => rippleHandTiles('glow'), 380);
        break;
      }

      case 'borrow_east_wind': {
        spawnRingBurst(layer, fromPt, 'ring-cyan', 750);
        if (vfx.fromSeat === viewerSeat) rippleHandTiles('flip');
        break;
      }

      default: {
        spawnRingBurst(layer, fromPt, 'ring-gold', 700);
        break;
      }
    }
  }

  return {
    playSkillVFX,
    rippleHandTiles
  };
})();
