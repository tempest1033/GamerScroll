'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
(async () => {
  const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4175';
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const width of [1440, 1024, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
      await page.goto(base, { waitUntil: 'networkidle' });
      // 플랫폼별 1위 띠: 테두리 하나 안의 4칸 (PC 한 줄, 1100px 이하 2×2, 모바일 한 열)
      const data = await page.locator('.hm-strip > .hm-top').evaluateAll(cells => cells.map(e => {
        const s = getComputedStyle(e), r = e.getBoundingClientRect();
        return { top: s.paddingTop, left: s.paddingLeft, x: r.x, y: r.y, bottom: r.bottom };
      }));
      assert.equal(data.length, 4);
      for (const cell of data.slice(1)) for (const key of ['top', 'left']) assert.equal(cell[key], data[0][key], `${key} 여백 통일`);
      for (const cell of data) for (const other of data) {
        if (Math.abs(cell.y - other.y) < 2) assert.ok(Math.abs(cell.bottom - other.bottom) < 2, '같은 줄 칸 높이');
      }
      const rows = new Set(data.map(cell => Math.round(cell.y))).size;
      assert.equal(rows, width > 1100 ? 1 : width > 768 ? 2 : 4, '줄 수');
      // 칸 전체가 링크라 공통 링크색(회색)을 받지만, 게임 이름은 진하고 굵게 보여야 한다.
      const name = await page.locator('.hm-strip .hm-top-name').first().evaluate(e => ({ color: getComputedStyle(e).color, weight: Number(getComputedStyle(e).fontWeight) }));
      assert.equal(name.color, 'rgb(29, 29, 31)', '게임 이름 강조색');
      assert.ok(name.weight >= 700, '게임 이름 굵게');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.locator('.hm-strip').screenshot({ path: path.resolve(__dirname, `../mockups/home-summary-cards-${width}.png`) });
      console.log(`PASS ${width}px 1위 띠 줄 수·높이·여백·이름 강조`);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
