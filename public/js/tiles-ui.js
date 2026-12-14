'use strict';

window.TilesUI = (function () {
  const CN_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const COLORS = {
    ink: '#161c24',
    red: '#c81e32',
    green: '#0d7a52',
    blue: '#1c4ed8',
    gold: '#b88428'
  };

  function renderDotCircle(cx, cy, r, color) {
    const inner = (r * 0.52).toFixed(1);
    const core = (r * 0.22).toFixed(1);
    return `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />
      <circle cx="${cx}" cy="${cy}" r="${inner}" fill="none" stroke="#fcfaf2" stroke-width="1.5" />
      <circle cx="${cx}" cy="${cy}" r="${core}" fill="#fcfaf2" />
    `;
  }

  function renderBambooStick(x, y, h, color) {
    const w = 5.6;
    const rx = 2.6;
    const mid = y + h / 2;
    return `
      <rect x="${x - w / 2}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${color}" />
      <line x1="${x - w / 2}" y1="${mid}" x2="${x + w / 2}" y2="${mid}" stroke="#fcfaf2" stroke-width="1.6" />
      <line x1="${x}" y1="${y + 2}" x2="${x}" y2="${y + h - 2}" stroke="rgba(255,255,255,0.28)" stroke-width="1" />
    `;
  }

  function getDotsSVG(num) {
    const R = COLORS.red;
    const G = COLORS.green;
    const B = COLORS.blue;

    switch (num) {
      case 1:
        // Grand Ornate 一筒 Medallion
        return `
          <circle cx="32" cy="44" r="21" fill="${R}" />
          <circle cx="32" cy="44" r="16.5" fill="none" stroke="#fcfaf2" stroke-width="1.8" stroke-dasharray="3 2" />
          <circle cx="32" cy="44" r="12" fill="${G}" />
          <circle cx="32" cy="44" r="7" fill="${ COLORS.gold }" />
          <circle cx="32" cy="44" r="3" fill="#fcfaf2" />
        `;
      case 2:
        return renderDotCircle(32, 24, 11.5, G) + renderDotCircle(32, 64, 11.5, B);
      case 3:
        return (
          renderDotCircle(18, 22, 9.5, G) +
          renderDotCircle(32, 44, 9.5, R) +
          renderDotCircle(46, 66, 9.5, B)
        );
      case 4:
        return (
          renderDotCircle(20, 25, 10, B) +
          renderDotCircle(44, 25, 10, G) +
          renderDotCircle(20, 63, 10, G) +
          renderDotCircle(44, 63, 10, B)
        );
      case 5:
        return (
          renderDotCircle(19, 23, 8.8, B) +
          renderDotCircle(45, 23, 8.8, G) +
          renderDotCircle(32, 44, 9.2, R) +
          renderDotCircle(19, 65, 8.8, G) +
          renderDotCircle(45, 65, 8.8, B)
        );
      case 6:
        return (
          renderDotCircle(20, 22, 8.6, G) +
          renderDotCircle(44, 22, 8.6, G) +
          renderDotCircle(20, 47, 8.6, R) +
          renderDotCircle(44, 47, 8.6, R) +
          renderDotCircle(20, 68, 8.6, R) +
          renderDotCircle(44, 68, 8.6, R)
        );
      case 7:
        return (
          renderDotCircle(16, 18, 7.2, G) +
          renderDotCircle(32, 24, 7.2, G) +
          renderDotCircle(48, 30, 7.2, G) +
          renderDotCircle(20, 50, 8, R) +
          renderDotCircle(44, 50, 8, R) +
          renderDotCircle(20, 69, 8, R) +
          renderDotCircle(44, 69, 8, R)
        );
      case 8:
        return [18, 35, 52, 69]
          .map((y) => renderDotCircle(20, y, 7.2, B) + renderDotCircle(44, y, 7.2, B))
          .join('');
      case 9:
        return (
          [16, 32, 48].map((x) => renderDotCircle(x, 20, 7.2, G)).join('') +
          [16, 32, 48].map((x) => renderDotCircle(x, 44, 7.2, R)).join('') +
          [16, 32, 48].map((x) => renderDotCircle(x, 68, 7.2, B)).join('')
        );
      default:
        return '';
    }
  }

  function getBambooSVG(num) {
    const R = COLORS.red;
    const G = COLORS.green;
    const B = COLORS.blue;

    switch (num) {
      case 1:
        // Ornate 一条 (幺鸡 / Jade Bird Emblem)
        return `
          <g transform="translate(32, 45)">
            <ellipse cx="0" cy="6" rx="14" ry="16" fill="${G}" />
            <path d="M-12,4 Q0,-22 13,2 Q4,12 -12,4 Z" fill="${B}" opacity="0.88" />
            <circle cx="0" cy="-13" r="8.5" fill="${G}" />
            <path d="M-4,-21 L0,-28 L5,-20 Z" fill="${R}" />
            <path d="M7,-14 L15,-11 L7,-9 Z" fill="${COLORS.gold}" />
            <circle cx="2" cy="-14" r="2" fill="#fff" />
            <circle cx="2.5" cy="-14" r="1" fill="#111" />
            <path d="M-8,16 L-14,27 M0,18 L0,29 M8,16 L14,27" stroke="${R}" stroke-width="3" stroke-linecap="round" />
            <circle cx="0" cy="4" r="4.5" fill="${COLORS.gold}" />
          </g>
        `;
      case 2:
        return renderBambooStick(32, 14, 26, B) + renderBambooStick(32, 48, 26, G);
      case 3:
        return (
          renderBambooStick(32, 14, 26, B) +
          renderBambooStick(20, 48, 26, G) +
          renderBambooStick(44, 48, 26, G)
        );
      case 4:
        return (
          renderBambooStick(20, 14, 26, B) +
          renderBambooStick(44, 14, 26, G) +
          renderBambooStick(20, 48, 26, G) +
          renderBambooStick(44, 48, 26, B)
        );
      case 5:
        return (
          renderBambooStick(17, 14, 26, G) +
          renderBambooStick(47, 14, 26, B) +
          renderBambooStick(32, 31, 26, R) +
          renderBambooStick(17, 48, 26, B) +
          renderBambooStick(47, 48, 26, G)
        );
      case 6:
        return (
          [18, 32, 46].map((x) => renderBambooStick(x, 14, 26, G)).join('') +
          [18, 32, 46].map((x) => renderBambooStick(x, 48, 26, B)).join('')
        );
      case 7:
        return (
          renderBambooStick(32, 10, 21, R) +
          [18, 32, 46].map((x) => renderBambooStick(x, 35, 20, G)).join('') +
          [18, 32, 46].map((x) => renderBambooStick(x, 58, 20, B)).join('')
        );
      case 8:
        return (
          [15, 26, 38, 49].map((x) => renderBambooStick(x, 14, 26, G)).join('') +
          [15, 26, 38, 49].map((x) => renderBambooStick(x, 48, 26, B)).join('')
        );
      case 9:
        return (
          [18, 32, 46].map((x, idx) => renderBambooStick(x, 10, 21, idx === 1 ? R : G)).join('') +
          [18, 32, 46].map((x, idx) => renderBambooStick(x, 34, 21, idx === 1 ? R : G)).join('') +
          [18, 32, 46].map((x, idx) => renderBambooStick(x, 58, 21, idx === 1 ? R : B)).join('')
        );
      default:
        return '';
    }
  }

  function getTileSVG(code) {
    if (!code || typeof code !== 'string') return '';
    const num = Number(code[0]);
    const suit = code[1];

    let inner = '';

    if (suit === 'm') {
      // 万子: Ink Chinese numeral + Crimson traditional 萬
      inner = `
        <text x="32" y="36" text-anchor="middle" font-family="'Songti SC','Noto Serif SC','STSong',serif" font-weight="900" font-size="27" fill="${COLORS.ink}">${CN_NUMS[num]}</text>
        <text x="32" y="72" text-anchor="middle" font-family="'Songti SC','Noto Serif SC','STSong',serif" font-weight="900" font-size="28" fill="${COLORS.red}">萬</text>
      `;
    } else if (suit === 'p') {
      inner = getDotsSVG(num);
    } else if (suit === 's') {
      inner = getBambooSVG(num);
    } else if (suit === 'z') {
      if (num >= 1 && num <= 4) {
        const winds = ['', '東', '南', '西', '北'];
        inner = `
          <text x="32" y="59" text-anchor="middle" font-family="'Songti SC','Noto Serif SC','STSong',serif" font-weight="900" font-size="40" fill="${COLORS.ink}">${winds[num]}</text>
        `;
      } else if (num === 5) {
        inner = `
          <text x="32" y="60" text-anchor="middle" font-family="'Songti SC','Noto Serif SC','STSong',serif" font-weight="900" font-size="42" fill="${COLORS.red}">中</text>
        `;
      } else if (num === 6) {
        inner = `
          <text x="32" y="60" text-anchor="middle" font-family="'Songti SC','Noto Serif SC','STSong',serif" font-weight="900" font-size="40" fill="${COLORS.green}">發</text>
        `;
      } else if (num === 7) {
        // 白板: Royal Cobalt Engraved Frame
        inner = `
          <rect x="11" y="15" width="42" height="58" rx="6" fill="none" stroke="${COLORS.blue}" stroke-width="3.2" />
          <rect x="16" y="20" width="32" height="48" rx="3" fill="none" stroke="${COLORS.blue}" stroke-width="1.3" stroke-dasharray="4 2" />
        `;
      }
    }

    return `<svg viewBox="0 0 64 88" xmlns="http://www.w3.org/2000/svg" aria-label="${code}">${inner}</svg>`;
  }

  function getHexIconSVG(iconKey) {
    const stroke = 'currentColor';
    const icons = {
      shield: `<path d="M12 2L4 5.5v6c0 5.3 3.4 10.2 8 11.5 4.6-1.3 8-6.2 8-11.5v-6L12 2zm0 5l4 2v3.5c0 2.8-1.7 5.3-4 6.3-2.3-1-4-3.5-4-6.3V9l4-2z" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      eye: `<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" fill="none" stroke="${stroke}" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      hourglass: `<path d="M6 3h12M6 21h12M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      alchemy: `<path d="M12 3l2.4 5.2L20 9l-4 4 1 5.6L12 16l-5 2.6 1-5.6-4-4 5.6-.8L12 3z" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      hand: `<path d="M14 4a2 2 0 0 1 2 2v5h1.5a2 2 0 0 1 2 2v4c0 3-2.5 5-5.5 5h-3c-2.8 0-5-1.8-5.8-4.4L4 13.5a1.6 1.6 0 0 1 2.6-1.7L8 13V7a2 2 0 0 1 4 0V5a2 2 0 0 1 2-1z" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      lock: `<rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="${stroke}" stroke-width="1.8"/><path d="M8 11V7a4 4 0 0 1 8 0v4" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      chest: `<path d="M3 9h18v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9zm2-5h14l2 5H3l2-5zm7 5v5" fill="none" stroke="${stroke}" stroke-width="1.8"/>`,
      wind: `<path d="M3 8h12a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h9a2.5 2.5 0 1 1-2.5 2.5" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      reversal: `<path d="M7 4L3 8l4 4M3 8h13a5 5 0 0 1 5 5M17 20l4-4-4-4M21 16H8a5 5 0 0 1-5-5" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      swap: `<path d="M16 3l5 5-5 5M21 8H7M8 21l-5-5 5-5M3 16h14" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      carousel: `<circle cx="12" cy="12" r="8" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="5 3"/><path d="M12 4l3 3-3 3M20 12l-3 3-3-3M12 20l-3-3 3-3" fill="none" stroke="${stroke}" stroke-width="1.6"/>`,
      crown: `<path d="M3 18l2-11 5 4 2-6 2 6 5-4 2 11H3zm1 3h16" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`
    };
    return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${icons[iconKey] || icons.alchemy}</svg>`;
  }

  function renderFullHexCardHTML(skill, { ctaHtml = '', selectable = false } = {}) {
    const colorStyle =
      skill.tier === 'prismatic'
        ? 'color:#f0abfc'
        : skill.tier === 'gold'
          ? 'color:#facc15'
          : 'color:#cbd5e1';

    return `
      <div class="hex-full-card tier-${skill.tier} ${selectable ? 'selectable' : ''}" data-skill-id="${skill.id}">
        <div class="hex-card-top">
          <div class="hex-crest-box" style="${colorStyle}">
            ${getHexIconSVG(skill.icon)}
          </div>
          <div>
            <span class="hex-tier-pill">${skill.tierLabel}</span>
            <div class="hex-card-name">${skill.name}</div>
            <div class="hex-card-tagline">${skill.tagline}</div>
          </div>
        </div>

        <div class="hex-spec-block spec-scene">
          <div class="hex-spec-label">◆ 触发场景</div>
          <div class="hex-spec-text">${skill.triggerScene}</div>
        </div>

        <div class="hex-spec-block spec-timing">
          <div class="hex-spec-label">⏱ 触发时机</div>
          <div class="hex-spec-text">${skill.triggerTiming}</div>
        </div>

        <div class="hex-spec-block spec-effect">
          <div class="hex-spec-label">✦ 触发结果</div>
          <div class="hex-spec-text">${skill.triggerEffect}</div>
        </div>

        ${ctaHtml ? `<div class="draft-pick-cta">${ctaHtml}</div>` : ''}
      </div>
    `;
  }

  const PIP_HONORS = ['', '东', '南', '西', '北', '中', '发', '白'];
  const PIP_SUITS = { m: '万', p: '筒', s: '条' };

  function getTileCornerPipHTML(code) {
    if (!code || typeof code !== 'string') return '';
    const num = Number(code[0]);
    const suit = code[1];
    let topText = '';
    let subText = '';
    let colorClass = 'pip-ink';

    if (suit === 'z') {
      topText = PIP_HONORS[num] || '';
      if (num === 5) colorClass = 'pip-red';
      else if (num === 6) colorClass = 'pip-green';
      else if (num === 7) colorClass = 'pip-blue';
    } else {
      topText = String(num);
      subText = PIP_SUITS[suit] || '';
      if (suit === 'm') colorClass = 'pip-red';
      else if (suit === 'p') colorClass = 'pip-blue';
      else if (suit === 's') colorClass = 'pip-green';
    }

    return `<span class="tile-corner-pip ${colorClass}" aria-hidden="true"><b>${topText}</b>${subText ? `<i>${subText}</i>` : ''}</span>`;
  }

  return {
    getTileSVG,
    getTileCornerPipHTML,
    getHexIconSVG,
    renderFullHexCardHTML
  };
})();
