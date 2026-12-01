'use strict';

// Ranking cards of the monthly pages, one design in two layouts. CARD: the picture a monthly genre page's share dialog hands
// out for other sites to embed (/badge/monthly/<month>/<genre>-top<n>.svg). An SVG shown through <img> loads no fonts or
// images of its own, so that card is text in the system sans-serif and carries no game icons. SHARE: a monthly page's
// og:image (/badge/monthly/<month>/<genre|all>-share.png), which the build draws to PNG with the Noto Sans CJK fonts its
// workflow installs (src/build/share-images.js).
const { estimateTextWidth } = require('./rank-badge');

const CARD_WIDTH = 600;
const CARD_SIZES = [5, 10];
const SHARE_WIDTH = 1200, SHARE_HEIGHT = 630, SHARE_ROWS = 5;
const CARD = { width: CARD_WIDTH, frame: true, pad: 24, head: 84, row: 44, foot: 52, title: 19, titleMin: 19, titleY: 40, sub: 13, subY: 64, base: 28, rank: 16, rankX: 12, name: 15, nameX: 36, change: 13, changeW: 64, mark: 1, markY: 18, brand: 12, brandX: 28, brandY: 31 };
// SHARE keeps its height whatever its rows: the pages declare it as og:image:height. Its title shrinks toward titleMin before
// it is cut, since English and Japanese genre titles run past the width at full size.
const SHARE = { width: SHARE_WIDTH, height: SHARE_HEIGHT, frame: false, pad: 56, head: 164, row: 74, foot: 96, title: 46, titleMin: 29, titleY: 84, sub: 26, subY: 128, base: 49, rank: 34, rankX: 20, name: 32, nameX: 64, change: 28, changeW: 120, mark: 2, markY: 32, brand: 24, brandX: 56, brandY: 57 };
const cardHeight = (rows) => CARD.head + rows * CARD.row + CARD.foot;
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Apple SD Gothic Neo','Malgun Gothic','Hiragino Sans','Noto Sans CJK KR','Microsoft YaHei',sans-serif";
const CHANGE_FILL = { up: '#d43e42', down: '#6e6e73', same: '#6e6e73', new: '#b45309' };
const escXml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// estimateTextWidth measures 11.5px text; other sizes scale with it.
const widthAt = (text, size) => (estimateTextWidth(text) * size) / 11.5;
function fit(text, size, max) {
  const chars = [...String(text)];
  if (widthAt(text, size) <= max) return String(text);
  while (chars.length && widthAt(`${chars.join('')}…`, size) > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

// rows: [{ rank, name, change: { dir: 'up' | 'down' | 'same' | 'new', text } }]
function drawCard(L, font, { title, subtitle, rows }) {
  const height = L.height || L.head + rows.length * L.row + L.foot;
  const right = L.width - L.pad, foot = height - L.foot;
  const titleSize = Math.max(L.titleMin, Math.min(L.title, Math.floor((L.title * (right - L.pad)) / widthAt(title, L.title))));
  const rule = (y) => `<line x1="${L.pad}" x2="${right}" y1="${y}" y2="${y}" stroke="#e5e5ea"/>`;
  const body = rows.map((r, i) => {
    const top = L.head + i * L.row, base = top + L.base;
    return `${rule(top)}<text x="${L.pad + L.rankX}" y="${base}" text-anchor="middle" font-size="${L.rank}" font-weight="700" fill="#1d1d1f">${r.rank}</text>`
      + `<text x="${L.pad + L.nameX}" y="${base}" font-size="${L.name}" font-weight="500" fill="#1d1d1f">${escXml(fit(r.name, L.name, right - L.pad - L.nameX - L.changeW))}</text>`
      + `<text x="${right}" y="${base}" text-anchor="end" font-size="${L.change}" font-weight="700" fill="${CHANGE_FILL[r.change.dir]}">${escXml(r.change.text)}</text>`;
  }).join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${height}" viewBox="0 0 ${L.width} ${height}" role="img" aria-label="${escXml(title)}">`,
    `<title>${escXml(title)}</title>`,
    L.frame ? `<rect x="0.5" y="0.5" width="${L.width - 1}" height="${height - 1}" rx="12" fill="#ffffff" stroke="#d2d2d7"/>` : `<rect width="${L.width}" height="${height}" fill="#ffffff"/>`,
    `<g font-family="${font}">`,
    `<text x="${L.pad}" y="${L.titleY}" font-size="${titleSize}" font-weight="700" fill="#1d1d1f">${escXml(fit(title, titleSize, right - L.pad))}</text>`,
    `<text x="${L.pad}" y="${L.subY}" font-size="${L.sub}" fill="#6e6e73">${escXml(fit(subtitle, L.sub, right - L.pad))}</text>`,
    body,
    rule(foot),
    `<g transform="translate(${L.pad} ${foot + L.markY}) scale(${L.mark})" fill="#1d1d1f"><rect y="6" width="2.4" height="4" rx="1"/><rect x="4.4" y="3" width="2.4" height="10" rx="1"/><rect x="8.8" width="2.4" height="16" rx="1"/><rect x="13.2" y="3" width="2.4" height="10" rx="1"/><rect x="17.6" y="6" width="2.4" height="4" rx="1"/></g>`,
    `<text x="${L.pad + L.brandX}" y="${foot + L.brandY}" font-size="${L.brand}" font-weight="800" fill="#1d1d1f">GAMER SCROLL</text>`,
    `<text x="${right}" y="${foot + L.brandY}" text-anchor="end" font-size="${L.brand}" fill="#6e6e73">gamerscroll.com</text>`,
    '</g>',
    '</svg>',
  ].join('');
}

const renderRankCardSvg = (card) => drawCard(CARD, FONT, card);
// Han characters take regional forms, so the edition's language picks the Noto Sans CJK family.
const SHARE_REGION = { ko: 'KR', en: 'KR', ja: 'JP', 'zh-cn': 'SC', 'zh-tw': 'TC' };
const renderRankShareSvg = (card, edition) => drawCard(SHARE, `'Noto Sans CJK ${SHARE_REGION[edition]}',sans-serif`, card);

module.exports = { CARD_WIDTH, CARD_SIZES, SHARE_WIDTH, SHARE_HEIGHT, SHARE_ROWS, cardHeight, renderRankCardSvg, renderRankShareSvg };
