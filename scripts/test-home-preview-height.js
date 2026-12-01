'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4175';
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const width of [1440, 1024, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
      await page.goto(base, { waitUntil: 'networkidle' });
      const tabs = page.locator('.hm-tabs label');
      for (let i = 0; i < await tabs.count(); i++) {
        await tabs.nth(i).click();
        const bounds = await page.evaluate(() => {
          const visible = s => [...document.querySelectorAll(s)].find(e => e.getBoundingClientRect().height > 0);
          const list = document.querySelector('.hm-lists').getBoundingClientRect();
          const more = visible('.hm-panel a.hm-more').getBoundingClientRect();
          const card = document.querySelector('#hm-detail').getBoundingClientRect();
          return { listTop: list.top, moreBottom: more.bottom, cardTop: card.top, cardBottom: card.bottom, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
        });
        assert.equal(bounds.overflow, false);
        // Above 900px the detail sits beside the list and spans it from the first row to the 'view all' link.
        if (width > 900) {
          assert.ok(Math.abs(bounds.cardTop - bounds.listTop) < 2, '목록 상단 정렬');
          assert.ok(Math.abs(bounds.cardBottom - bounds.moreBottom) < 2, '전체 보기 하단 정렬');
        } else {
          assert.ok(bounds.cardTop >= bounds.moreBottom, '좁은 화면은 목록 아래에 상세');
        }
        const choice = page.locator('.hm-panel [data-hm-key]:visible').nth(1);
        const name = await choice.locator('.hm-nm b').textContent();
        await choice.click();
        assert.equal(await choice.getAttribute('aria-pressed'), 'true');
        await page.waitForFunction((n) => document.querySelector('#hm-detail .hm-dp-title b')?.textContent === n, name, { timeout: 5000 });
        const action = await page.locator('#hm-detail').evaluate(card => ({
          overflow: card.scrollHeight - card.clientHeight,
          href: (card.querySelector('a.hm-btn.primary') || card.querySelector('a.hm-btn')).getAttribute('href'),
        }));
        assert.ok(action.overflow <= 1, '상세 내용이 잘리지 않음');
        assert.match(action.href, /^\/(?:games|steam|rankings)\//);
        console.log(`PASS ${width}px tab ${i + 1}: 상세 칸 정렬·게임 선택`);
      }
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
