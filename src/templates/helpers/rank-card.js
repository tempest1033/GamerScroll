'use strict';

// Ranking card image of a monthly genre page (/badge/monthly/<month>/<genre>-top<n>.svg): the picture its share dialog hands
// out for other sites to embed. An SVG shown through <img> loads no fonts or images of its own, so the card is text in the
// system sans-serif and carries no game icons.
const { estimateTextWidth } = require('./rank-badge');

const CARD_WIDTH = 600;
const CARD_SIZES = [5, 10];
const HEAD = 84, ROW = 44, FOOT = 52, PAD = 24;
const cardHeight = (rows) => HEAD + rows * ROW + FOOT;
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
function renderRankCardSvg({ title, subtitle, rows }) {
  const height = cardHeight(rows.length);
  const right = CARD_WIDTH - PAD;
  const rule = (y) => `<line x1="${PAD}" x2="${right}" y1="${y}" y2="${y}" stroke="#e5e5ea"/>`;
  const body = rows.map((r, i) => {
    const top = HEAD + i * ROW, base = top + 28;
    return `${rule(top)}<text x="${PAD + 12}" y="${base}" text-anchor="middle" font-size="16" font-weight="700" fill="#1d1d1f">${r.rank}</text>`
      + `<text x="${PAD + 36}" y="${base}" font-size="15" font-weight="500" fill="#1d1d1f">${escXml(fit(r.name, 15, right - PAD - 36 - 64))}</text>`
      + `<text x="${right}" y="${base}" text-anchor="end" font-size="13" font-weight="700" fill="${CHANGE_FILL[r.change.dir]}">${escXml(r.change.text)}</text>`;
  }).join('');
  const foot = HEAD + rows.length * ROW;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${height}" viewBox="0 0 ${CARD_WIDTH} ${height}" role="img" aria-label="${escXml(title)}">`,
    `<title>${escXml(title)}</title>`,
    `<rect x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${height - 1}" rx="12" fill="#ffffff" stroke="#d2d2d7"/>`,
    `<g font-family="${FONT}">`,
    `<text x="${PAD}" y="40" font-size="19" font-weight="700" fill="#1d1d1f">${escXml(fit(title, 19, right - PAD))}</text>`,
    `<text x="${PAD}" y="64" font-size="13" fill="#6e6e73">${escXml(fit(subtitle, 13, right - PAD))}</text>`,
    body,
    rule(foot),
    `<g transform="translate(${PAD} ${foot + 18})" fill="#1d1d1f"><rect y="6" width="2.4" height="4" rx="1"/><rect x="4.4" y="3" width="2.4" height="10" rx="1"/><rect x="8.8" width="2.4" height="16" rx="1"/><rect x="13.2" y="3" width="2.4" height="10" rx="1"/><rect x="17.6" y="6" width="2.4" height="4" rx="1"/></g>`,
    `<text x="${PAD + 28}" y="${foot + 31}" font-size="12" font-weight="800" fill="#1d1d1f">GAMER SCROLL</text>`,
    `<text x="${right}" y="${foot + 31}" text-anchor="end" font-size="12" fill="#6e6e73">gamerscroll.com</text>`,
    '</g>',
    '</svg>',
  ].join('');
}

module.exports = { CARD_WIDTH, CARD_SIZES, cardHeight, renderRankCardSvg };
