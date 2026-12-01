'use strict';

// 실제 빌드의 탐색·선택·반응형 동작만 검증한다.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const baseURL = process.env.PREVIEW_URL || 'http://127.0.0.1:4175';
const homeOnly = process.env.HOME_ONLY === '1';

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const failures = [];
  const run = async (label, test) => {
    if (homeOnly && !/홈|화이트/.test(label)) return;
    if (process.env.CHECK_FILTER && !label.includes(process.env.CHECK_FILTER)) return;
    try { await test(); console.log(`PASS ${label}`); }
    catch (error) { failures.push(`${label}: ${error.message}`); console.error(`FAIL ${label}: ${error.message}`); }
  };
  try {
    // 화면 폭마다 독립된 브라우저 컨텍스트라 동시에 실행한다 (순차 실행 대비 약 3~4배 빠름).
    await Promise.all((process.env.VIEWPORT_WIDTHS || '1280,1440,1920,390').split(',').map(Number).map(async (width) => {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: 'light', reducedMotion: 'reduce' });
      const page = await context.newPage();
      // 외부 광고·분석·이미지는 로컬 레이아웃과 기능 검증의 대상이 아니다.
      await page.route('**/*', route => {
        const url = route.request().url();
        if (homeOnly && route.request().resourceType() === 'image') return route.continue();
        return url.startsWith(baseURL) || url.startsWith('data:') ? route.continue() : route.abort();
      });
      const visit = async (route) => {
        // Korean assertions: every route runs against the ko edition.
        const response = await page.goto(new URL(route.startsWith('/') && !route.startsWith('/ko/') ? `/ko${route}` : route, baseURL).href, { waitUntil: 'networkidle' });
        assert.equal(response.status(), 200, route);
      };
      // The home detail panel is redrawn once its data has loaded, so wait for the selected game's title.
      const panelTitle = (name) => page.waitForFunction((n) => document.querySelector('#hm-detail .hm-dp-title b')?.textContent === n, name, { timeout: 5000 });
      await run(`${width}px 홈 선택·탭·상세 링크`, async () => {
        await visit('/');
        const firstTitle = await page.locator('#hm-detail .hm-dp-title b').textContent();
        const buttons = page.locator('.hm-panel [data-hm-key]:visible');
        // 처음에는 보이는 목록의 1위가 선택되어 있으므로, 선택되지 않은 다른 게임을 고른다.
        assert.equal(await buttons.first().getAttribute('aria-pressed'), 'true', '처음 선택은 1위');
        const index = await buttons.evaluateAll(els => els.findIndex(el => el.getAttribute('aria-pressed') === 'false'));
        const secondName = await buttons.nth(index).locator('.hm-nm b').textContent();
        await buttons.nth(index).click();
        await panelTitle(secondName);
        assert.notEqual(secondName, firstTitle);
        assert.equal(await buttons.nth(index).getAttribute('aria-pressed'), 'true');
        await page.locator('label[for="hms-ccu"]').click();
        assert.equal(await page.locator('.hm-panel.ccu .hm-list').isVisible(), true);
        await panelTitle(await page.locator('.hm-panel.ccu [data-hm-key]').first().locator('.hm-nm b').textContent());
        assert.match(await page.locator('#hm-detail').textContent(), /스팀 동접자/);
        const detail = await page.locator('#hm-detail a.hm-btn.primary').getAttribute('href');
        await visit(detail);
        assert.ok(await page.locator('h1').isVisible());
        assert.equal(await page.locator('.rk-chartsvg').count() > 0, true);
      });
      await run(`${width}px 모바일 순위 전체 표시·스토어 전환`, async () => {
        await visit('/rankings/');
        const column = page.locator('.rk-col.and');
        // 2026-09-15부터 순위 목록은 200위까지 접지 않고 표시한다 (펼치기 버튼 없음).
        assert.ok(await column.locator('.rk-list li:visible').count() > 20, '20위 이후도 표시');
        assert.equal(await column.locator('.rk-more').count(), 0, '펼치기 버튼 없음');
        if (width <= 768) {
          await page.locator('label[for="rk-st-ios"]').click();
          assert.equal(await column.isVisible(), false);
          assert.equal(await page.locator('.rk-col.ios').isVisible(), true);
        }
      });
      await run(`${width}px 홈 행 전체 선택·연속 클릭·상세 이동`, async () => {
        await visit('/');
        for (const id of ['and', 'ios', 'ccu', 'sell']) {
          await page.locator(`label[for="hms-${id}"]`).click();
          const rows = page.locator(`.hm-panel.${id} [data-hm-key]:visible`);
          for (const [index, area] of [[1, 'edge'], [2, 'img'], [3, '.hm-rk'], [4, '.hm-nm b']]) {
            const row = rows.nth(index);
            const name = await row.locator('.hm-nm b').textContent();
            if (area === 'edge') await row.click({ position: { x: 4, y: 24 } });
            else await row.locator(area).first().click();
            await panelTitle(name);
            assert.equal(await row.getAttribute('aria-pressed'), 'true');
          }
        }
        const detail = page.locator('#hm-detail a.hm-dp-title');
        const href = await detail.getAttribute('href');
        await detail.click();
        await page.waitForURL(new URL(href, baseURL).href);
        assert.ok(await page.locator('h1').isVisible());
      });
      await run(`${width}px 홈 국가 탭·10위 표시`, async () => {
        await visit('/');
        assert.equal(await page.locator('.hm-strip .hm-top').count(), 4, '플랫폼별 1위 4칸');
        await page.locator('label[for="hmc-jp"]').click();
        const list = page.locator('.hm-panel.and .hm-cn-jp .hm-list');
        assert.equal(await list.isVisible(), true);
        assert.equal(await page.locator('.hm-panel.and .hm-cn-kr').isVisible(), false);
        const pressed = list.locator('[data-hm-key][aria-pressed="true"]');
        assert.equal(await pressed.count(), 1, '국가를 바꾸면 그 목록의 게임이 선택됨');
        assert.equal(await pressed.evaluate(el => el.closest('li') === el.closest('ol').firstElementChild), true, '그 목록의 1위');
        await panelTitle(await pressed.locator('.hm-nm b').textContent());
        assert.equal(await list.locator('li').nth(9).isVisible(), true, '10위까지 바로 표시');
        await page.locator('label[for="hms-ccu"]').click();
        // The reduced-motion rule gives every property a 0.01ms transition, so visibility flips on the next frame.
        await page.locator('.hm-pills').waitFor({ state: 'hidden', timeout: 2000 });
      });
      await run(`${width}px 홈 모바일 상단 바·메뉴·카드 넘기기`, async () => {
        if (width > 768) return;
        await visit('/');
        const bar = page.locator('body > .search-container');
        assert.equal(await bar.locator('.search-input').isVisible(), false, '평소에는 검색창 접힘');
        assert.ok((await bar.locator('.logo-svg').boundingBox()).width >= 170, '로고 크기');
        await bar.locator('.search-btn').click();
        assert.equal(await bar.locator('.search-input').isVisible(), true, '아이콘을 누르면 검색창 펼침');
        assert.equal(await bar.locator('.logo-svg').isVisible(), false);
        await bar.locator('.search-close').click();
        assert.equal(await bar.locator('.search-input').isVisible(), false, '닫기');
        assert.equal(await page.locator('.nav .nav-item').first().isVisible(), true, '메뉴 표시');
        const rows = page.locator('.hm-mcol.up .hm-mv .i');
        assert.equal(await rows.first().textContent(), '1', '변동 목록 순번');
        await page.locator('label[for="hmv-down"]').click();
        assert.equal(await page.locator('.hm-mcol.down').isVisible(), true, '급하락 탭');
        assert.equal(await page.locator('.hm-mcol.up').isVisible(), false, '한 번에 한 열');
      });
      await run(`${width}px 순위 메뉴 위계·한 줄`, async () => {
        for (const [route, label] of [['/rankings/', '매출'], ['/rankings/publishers/', '개발사']]) {
          await visit(route);
          const nav = page.locator('.rk-subnav.rk-kinds');
          const links = nav.locator('a');
          const tops = await links.evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
          assert.equal(new Set(tops).size, 1, `${route} 순위 종류 한 줄`);
          assert.equal(await links.filter({ hasText: '산출 방법' }).count(), 0, '산출 방법은 메뉴에서 분리');
          const active = nav.locator('a.active');
          assert.equal(await active.textContent(), label);
          assert.equal(await active.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(29, 29, 31)', '선택 항목 검정 칩');
          const [navBox, activeBox] = [await nav.boundingBox(), await active.boundingBox()];
          assert.ok(activeBox.x >= navBox.x - 1 && activeBox.x + activeBox.width <= navBox.x + navBox.width + 1, `${route} 선택 항목이 보이는 위치`);
        }
      });
      await run(`${width}px 순위 표 가로 스크롤 없음·제목 한 줄`, async () => {
        if (width > 768) return;
        for (const route of ['/', '/rankings/', '/rankings/genres/', '/rankings/monthly/2026-09/', '/rankings/global/', '/rankings/records/', '/rankings/publishers/', '/rankings/publishers/nexon-company/', '/games/']) {
          await visit(route);
          const result = await page.evaluate(() => {
            const over = [...document.querySelectorAll('.site-container table')].map(t => t.closest('.rk-scroll, .rk-card, .rk-record-scroll') || t.parentElement)
              .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className);
            const h1 = document.querySelector('h1');
            const titles = [...document.querySelectorAll('.games-hub-section-title')].filter(e => e.getBoundingClientRect().width > 0).map(e => Math.round(e.getBoundingClientRect().left));
            // 설명 줄·섹션 제목이 한 줄에 들어가는지: 글자 조각이 세로로 겹치지 않는 줄의 수를 센다.
            const lineCount = (el) => {
              const range = document.createRange(); range.selectNodeContents(el);
              const rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1).sort((a, b) => a.top - b.top);
              let count = 0, bottom = -Infinity;
              for (const r of rects) { if (r.top >= bottom - 2) { count++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom); }
              return count;
            };
            const wrapped = [...document.querySelectorAll('.rk-listh, .rk-colh small, .rk-home .rk-section > h2, .rk-card > h2')]
              .filter(e => e.getBoundingClientRect().height > 0 && lineCount(e) > 1).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 40));
            return { over, wrapped, lines: Math.round(h1.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight)), h1Left: Math.round(h1.getBoundingClientRect().left), titles };
          });
          assert.deepEqual(result.over, [], `${route} 표 가로 넘침`);
          assert.deepEqual(result.wrapped, [], `${route} 설명 줄바꿈`);
          assert.equal(result.lines, 1, `${route} 제목 한 줄`);
          for (const left of result.titles) assert.ok(Math.abs(left - result.h1Left) <= 2, `${route} 섹션 제목 시작선 ${left} / ${result.h1Left}`);
        }
      });
      await run(`${width}px 홈 소개 영역 크기`, async () => {
        await visit('/');
        const title = await page.locator('h1').boundingBox();
        const heading = await page.locator('.hm-intro').boundingBox();
        assert.ok(title.width <= heading.width, '제목 폭');
        assert.ok(heading.height < 180, '소개 영역은 제목과 기준 줄만');
      });
      await run(`${width}px 스팀 판매 바로가기·동접 수치`, async () => {
        await visit('/steam/#sell');
        assert.equal(await page.locator('#sell').isVisible(), true);
        if (width <= 768) await page.locator('label[for="rk-st-and"]').click();
        assert.equal(await page.locator('.rk-list.steam:not(.sell) .num').first().isVisible(), true);
      });
      await run(`${width}px 게임 DB 검색·빈 결과`, async () => {
        await visit('/games/');
        // 모바일 상단 바는 검색 아이콘을 눌러야 검색창이 펼쳐진다.
        if (width <= 768) await page.locator('.search-btn:visible').click();
        await page.locator('.search-input:visible').fill('메이플');
        if (width <= 768) await page.locator('.search-btn:visible').click();
        else await page.locator('.search-input:visible').press('Enter');
        await page.locator('#search-results-grid a').first().waitFor();
        const href = await page.locator('#search-results-grid a').first().getAttribute('href');
        await visit(href);
        assert.ok(await page.locator('h1').isVisible());
        await visit('/games/?q=zzzz-no-such-game-99999');
        await page.getByText('일치하는 게임이 없습니다.', { exact: false }).waitFor();
      });
      await visit('/');
      const monthly = await page.locator('a[href^="/ko/rankings/monthly/"]').first().getAttribute('href');
      await run(`${width}px 홈 1~10위와 상세 칸 정렬`, async () => {
        for (const id of ['and', 'ios', 'ccu', 'sell']) {
          await page.locator(`label[for="hms-${id}"]`).click();
          // 모바일 게임 탭은 국가별 목록 중 선택한 국가(기본 한국) 하나만 보인다.
          const rows = page.locator(`.hm-panel.${id} .hm-list:visible > li`);
          assert.equal(await rows.count(), 10);
          if (width <= 900) continue;
          // 상세 칸은 목록 첫 행부터 '전체 보기' 버튼 바닥선까지 같은 높이로 선다.
          const first = await rows.first().boundingBox();
          const more = await page.locator(`.hm-panel.${id} a.hm-more:visible`).boundingBox();
          const panel = await page.locator('#hm-detail').boundingBox();
          assert.ok(Math.abs(first.y - panel.y) <= 2, `${id} 상단 ${first.y} / ${panel.y}`);
          assert.ok(Math.abs(more.y + more.height - panel.y - panel.height) <= 2, `${id} 하단 ${more.y + more.height} / ${panel.y + panel.height}`);
          const overflow = await page.locator('#hm-detail').evaluate(el => el.scrollHeight - el.clientHeight);
          assert.ok(overflow <= 2, `${id} 상세 내용 넘침 ${overflow}px`);
        }
      });
      await page.emulateMedia({ colorScheme: 'dark' });
      for (const route of (homeOnly ? ['/'] : ['/', '/rankings/', '/rankings/jp/', '/rankings/free/', '/rankings/genres/subculture/', monthly, '/rankings/global/', '/rankings/records/', '/rankings/publishers/', '/rankings/about/', '/steam/', '/games/counter-strike-2/', '/games/', '/games/maplestory-idle-rpg/', ])) {
        await run(`${width}px ${route === '/' ? '홈 ' : ''}가로 넘침·제목 ${route}`, async () => {
          await visit(route);
          const geometry = await page.evaluate(() => ({
            viewport: window.innerWidth,
            scroll: document.documentElement.scrollWidth,
          }));
          assert.ok(geometry.scroll <= geometry.viewport + 1, JSON.stringify(geometry));
          assert.equal(await page.locator('h1').count(), 1);
          assert.equal(await page.locator('a[href="/upcoming/"], a[href="/upcoming.html"]').count(), 0, '출시 예정 메뉴·관련 링크 제거');
          if (width > 768) {
            const edges = await page.evaluate(() => {
              const main = document.querySelector('.site-container');
              const mainRect = main.getBoundingClientRect();
              const mainStyle = getComputedStyle(main);
              const footer = document.querySelector('.site-footer');
              const footerStyle = getComputedStyle(footer);
              return {
                left: mainRect.left + parseFloat(mainStyle.paddingLeft),
                right: mainRect.right - parseFloat(mainStyle.paddingRight),
                logo: document.querySelector('.gs-logo').getBoundingClientRect().left,
                // the edition selector is the header's trailing control, after the search box
                search: document.querySelector('.gs-header-inner .gs-lang').getBoundingClientRect().right,
                title: (document.querySelector('h1').closest('.rk-hero') || document.querySelector('h1')).getBoundingClientRect().left,
                footer: footer.getBoundingClientRect().left + parseFloat(footerStyle.paddingLeft),
              };
            });
            for (const key of ['logo', 'title', 'footer']) {
              assert.ok(Math.abs(edges[key] - edges.left) <= 2, `${key} 좌측 기준선 ${JSON.stringify(edges)}`);
            }
            assert.ok(Math.abs(edges.search - edges.right) <= 2, `검색창 우측 기준선 ${JSON.stringify(edges)}`);
          }
          if (route !== '/') {
            assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)', '다크 환경에서도 화이트 배경');
          }
        });
      }
      await run(`${width}px 홈 상단 광고 표시 시 배치`, async () => {
        await visit('/');
        const ad = page.locator('.rk-home-ad');
        assert.equal(await ad.count(), 1, '기존 광고만 이동하고 중복하지 않음');
        const slot = ad.locator('ins:visible');
        assert.equal(await slot.count(), 1, '화면에 맞는 광고 슬롯 하나');
        // 실제 광고 요청·클릭 없이 광고가 채워진 상태의 공간을 재현한다.
        await slot.evaluate(el => {
          const sample = document.createElement('div');
          sample.textContent = '광고 영역 · 레이아웃 확인용';
          Object.assign(sample.style, { width: '100%', height: '100%', background: '#f5f5f7', display: 'grid', placeItems: 'center', color: '#6e6e73', font: '12px sans-serif' });
          el.appendChild(sample);
        });
        const adBox = await slot.boundingBox();
        const hero = await page.locator('.hm-intro').boundingBox();
        const summary = await page.locator('.hm-strip').boundingBox();
        assert.ok(adBox.height >= (width > 768 ? 90 : 100), '광고 규격 높이 확보');
        assert.ok(adBox.y + adBox.height <= hero.y, '광고 아래 소개');
        assert.ok(hero.y + hero.height <= summary.y + 1, '소개 아래 플랫폼별 1위 띠');
        assert.ok(adBox.x >= 0 && adBox.x + adBox.width <= width, '광고 가로 넘침 없음');
        await page.screenshot({ path: require('node:path').resolve(__dirname, `../mockups/home-ad-layout-${width}.png`) });
      });
      await run(`${width}px 홈 하단 링크·월간 TOP 3 중앙 정렬`, async () => {
        await visit('/');
        assert.equal(await page.locator('.rk-home > .rk-section > h2 a').count(), 0, '전체 보기 링크는 제목에서 분리');
        if (width > 768) {
          const podium = page.locator('.rk-hmonth .rk-podium');
          const bounds = await podium.boundingBox();
          for (const item of await podium.locator('a').all()) {
            const box = await item.boundingBox();
            // 2026-09-09: 옆 카드(상승·최근 진입)와 같은 높이에서 시작하도록 위 정렬로 변경 (세로 중앙 배치 → 상단 정렬)
            assert.ok(Math.abs(box.y - bounds.y) <= 2, 'TOP 3 게임의 상단 정렬');
          }
        }
        await page.locator('.rk-month-section').screenshot({ path: require('node:path').resolve(__dirname, `../mockups/home-month-centered-${width}.png`) });
      });
      await run(`${width}px 홈 화이트 테마 유지`, async () => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await visit('/');
        const colors = await page.evaluate(() => ({
          bg: getComputedStyle(document.body).backgroundColor,
          text: getComputedStyle(document.querySelector('h1')).color,
        }));
        assert.equal(colors.bg, 'rgb(255, 255, 255)');
        assert.equal(colors.text, 'rgb(29, 29, 31)');
        assert.equal(await page.locator('.hm-body').evaluate(el => getComputedStyle(el).display), 'grid');
        if (width <= 768) {
          await page.locator('body > .search-container .search-btn').click();
          const bounds = await page.evaluate(() => ({
            title: document.querySelector('h1').getBoundingClientRect().top,
            nav: document.querySelector('.nav').getBoundingClientRect().bottom,
            search: getComputedStyle(document.querySelector('body > .search-container .search-box')).backgroundColor,
          }));
          assert.ok(bounds.title >= bounds.nav, `고정 메뉴가 제목을 가립니다: ${JSON.stringify(bounds)}`);
          assert.equal(bounds.search, 'rgb(245, 245, 247)');
        }
      });
      if (homeOnly) {
        const path = require('node:path');
        // 외부 광고를 제외한 실제 빌드 화면을 PC·태블릿·모바일 크기로 보관한다.
        await page.screenshot({ path: path.resolve(__dirname, `../mockups/white-home-${width}.png`), fullPage: false });
      }
      await context.close();
    }));
    if (!process.env.VIEWPORT_WIDTHS) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await run('네이티브 홈 탭 키보드 전환', async () => {
      await page.goto(`${baseURL}/ko/`, { waitUntil: 'domcontentloaded' });
      await page.locator('#hms-and').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#hms-ios').isChecked(), true);
      assert.equal(await page.locator('.hm-panel.ios .hm-cn-kr .hm-list').isVisible(), true);
    });
    await context.close();
    }
  } finally {
    await browser.close();
  }
  if (failures.length) throw new Error(`${failures.length} checks failed:\n${failures.join('\n')}`);
})().catch(error => { console.error(error); process.exitCode = 1; });
