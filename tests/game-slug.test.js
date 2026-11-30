'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
const { latinSlug, asciiSlug, uniqueOf } = require('../src/build/game-slug');
const { migrate } = require('../scripts/migrate-game-slugs');
const { analysisEntry } = require('../src/build/analysis-pages');

test('a game with a Latin name gets an ASCII slug from it', () => {
  assert.equal(latinSlug('MONOPOLY GO! (모노폴리 GO!)', { names: { ko: 'MONOPOLY GO! (모노폴리 GO!)', en: 'MONOPOLY GO!' } }), 'monopoly-go');
  assert.equal(latinSlug('리니지M', { aliases: ['리니지엠', 'Lineage M', 'リネージュM'] }), 'lineage-m');
  assert.equal(latinSlug('로얄 매치 (Royal Match)', {}), 'royal-match');
  assert.equal(latinSlug('Magical Girl Witch Trials (魔法少女ノ魔女裁判)', {}), 'magical-girl-witch-trials');
  assert.equal(latinSlug('Pokémon GO', {}), 'pokemon-go');
  assert.equal(asciiSlug('88 Fortunes™ Casino'), '88-fortunes-casino');
});

test('store names punctuated with full-width marks and short names that open the DB key count as Latin names', () => {
  assert.equal(latinSlug('Idle Junkyard Tycoon: 아이들 정크야드', { names: { en: 'Idle Junkyard Tycoon：Recycling' } }), 'idle-junkyard-tycoon-recycling');
  assert.equal(latinSlug('Fidget Toys Trading: 팝잇 거래 게임', { names: { en: 'Fidget Toys Trading・Pop It 3D' } }), 'fidget-toys-trading-pop-it-3d');
  assert.equal(latinSlug('WPL : 홀덤, 토너먼트, 오마하', { aliases: ['WPL', 'WPL포커'] }), 'wpl');
  assert.equal(latinSlug('한게임 포커', { aliases: ['HG'] }), '', 'a short alias that is not the name in the key');
});

test('a registered game keeps its retired slugs through a sync merge, and a new game never takes one', async () => {
  const { processGame, buildNameKeyIndex, getRegCtx } = require('../scripts/sync-and-enrich');
  const gamesData = { games: {
    'MapleStory : Idle RPG': { appIds: { android: 'com.nexon.ma' }, aliases: [], developer: 'NEXON', icon: 'i', slug: 'maplestory-idle-rpg', platforms: ['android'], names: { ko: '메이플 키우기' }, legacySlugs: ['메이플-키우기'] },
  } };
  const stats = { existing: 0, steam: 0 };
  const run = (title, appId) => processGame({ platform: 'steam', region: 'global', appId, title, developer: 'Dev', icon: '' }, gamesData, new Map(), buildNameKeyIndex(gamesData.games), stats, null);
  await run('MapleStory : Idle RPG', 111);
  assert.deepEqual(gamesData.games['MapleStory : Idle RPG'].legacySlugs, ['메이플-키우기']);
  assert.deepEqual(gamesData.games['MapleStory : Idle RPG'].names, { ko: '메이플 키우기' });
  assert.equal(gamesData.games['MapleStory : Idle RPG'].appIds.steam, 111);
  await run('메이플 키우기', 222);
  assert.equal(gamesData.games['메이플 키우기'].slug, '메이플-키우기-dev', 'the retired slug still redirects, so it is not free');
  assert.ok(getRegCtx(gamesData, new Map()).slugs.has('메이플-키우기'));
});

test('each edition shows the name in its own script when the game has one', () => {
  const i18n = require('../src/i18n');
  const S = require('../src/rank/stats').loadRankStats();
  const nameIn = (code, key) => { i18n.setEdition(code); return S.displayName(S.games.find((g) => g.key === key)); };
  try {
    assert.match(nameIn('ja', 'Magical Girl Witch Trials (魔法少女ノ魔女裁判)'), /魔法少女ノ魔女裁判/);
    assert.match(nameIn('ja', 'NAMAKORIUM (ナマコリウム)'), /ナマコリウム/);
    assert.equal(nameIn('en', 'Magical Girl Witch Trials (魔法少女ノ魔女裁判)'), 'Magical Girl Witch Trials');
    assert.equal(nameIn('ko', 'NAMAKORIUM (ナマコリウム)'), 'NAMAKORIUM');
    assert.equal(nameIn('ja', '벽람항로'), 'アズールレーン', 'an alias in the edition\'s script comes before the English store name');
    assert.equal(nameIn('en', '벽람항로'), 'Azur Lane');
    assert.equal(nameIn('ko', '벽람항로'), '벽람항로');
    assert.equal(nameIn('zh-cn', '두근두근타운'), '心动小镇', 'a Simplified alias comes before the English store name');
    assert.equal(nameIn('zh-tw', '두근두근타운'), '心動小鎮');
    assert.equal(nameIn('zh-cn', '메이플스토리M'), '枫之谷M', 'a Chinese name on record in Traditional is shown converted on the Simplified edition');
    assert.equal(nameIn('zh-tw', '메이플스토리M'), '楓之谷M');
    assert.equal(nameIn('zh-cn', '代號鳶-沉浸式劇情卡牌手遊'), '代号鸢-沉浸式剧情卡牌手游');
    assert.equal(nameIn('zh-tw', '代號鳶-沉浸式劇情卡牌手遊'), '代號鳶-沉浸式劇情卡牌手遊');
    // a Chinese name in either script comes before the official English store name on both Chinese editions
    for (const [key, cn, tw] of [['開心水族箱', '开心水族箱', '開心水族箱'], ['小小蟻國', '小小蚁国', '小小蟻國'], ['블리치: 소울 레조넌스', 'BLEACH：刀鸣', 'BLEACH：刀鳴']]) {
      assert.equal(nameIn('zh-cn', key), cn);
      assert.equal(nameIn('zh-tw', key), tw);
    }
    // and, on zh-tw, before a Latin Taiwan store name; a Simplified one, without its Latin gloss, where none is Traditional
    assert.equal(nameIn('zh-tw', '클래시 로얄'), '部落衝突:皇室戰爭');
    assert.equal(nameIn('zh-tw', 'Mahjong Soul'), '雀魂麻将');
    assert.equal(nameIn('zh-tw', 'Mahjong Scapes®'), 'Mahjong Scapes®', 'a Japanese kanji-only names.ja never counts as Chinese on zh-tw');
    assert.match(nameIn('zh-cn', 'Call of Duty®: Mobile - Garena'), /^决胜时刻/);
    assert.equal(nameIn('zh-cn', '三國志・戰略版'), '三国志・战略版', 'the ・ of a Chinese title is not kana');
    assert.equal(nameIn('zh-tw', '三國志・戰略版'), '三國志・戰略版');
    assert.equal(nameIn('zh-cn', '三國志 真戦'), '三国志 真战', 'Japanese shinjitai in a Han-only name is converted too');
    assert.equal(nameIn('ja', '三國志 真戦'), '三國志 真戦');
    assert.equal(nameIn('zh-cn', '打寶傳說：神話篇'), '打宝传说：神话篇', 'the Simplified alias on record, not the store title with the unmapped variant 寳');
    assert.equal(nameIn('zh-tw', '打寶傳說：神話篇'), '打寳傳説：神話篇');
    // The whole catalog on the Simplified edition, checked on the names themselves: in a name without kana letters or
    // Hangul every Han character is in GB 2312 (the mainland standard charset, which has no Traditional-only or
    // shinjitai-only form) or is one of the characters reviewed as valid Simplified outside it. A name with kana
    // letters is Japanese text shown as recorded.
    const { HAN, HANGUL, KANA_LETTER, toSimplified } = require('../src/rank/name-script');
    const gb2312 = new Set();
    const gbk = new TextDecoder('gbk');
    for (let hi = 0xB0; hi <= 0xF7; hi++) for (let lo = 0xA1; lo <= 0xFE; lo++) gb2312.add(gbk.decode(Uint8Array.of(hi, lo)));
    assert.ok(gb2312.has('战') && gb2312.has('国') && !gb2312.has('戰') && !gb2312.has('戦') && !gb2312.has('寳'));
    // 啰嗦, 涅槃; 喰 is in the official mainland title 东京喰种; 囧, 囍, 瞭望, 麻糬; 紴 is the Taiwan store title's own
    // character (培養軍事階紴), which has no Simplified form
    const REVIEWED = new Set(['啰', '槃', '喰', '囧', '囍', '瞭', '糬', '紴']);
    i18n.setEdition('zh-cn');
    const shown = S.games.map((g) => S.displayName(g));
    const hanOnly = shown.filter((n) => HAN.test(n) && !KANA_LETTER.test(n) && !HANGUL.test(n));
    assert.ok(hanOnly.length > 1000);
    assert.deepEqual(hanOnly.filter((n) => [...n].some((ch) => /\p{Script=Han}/u.test(ch) && !gb2312.has(ch) && !REVIEWED.has(ch))), []);
    assert.deepEqual(hanOnly.filter((n) => toSimplified(n) !== n), []);
    assert.ok(shown.some((n) => KANA_LETTER.test(n) && toSimplified(n) !== n), 'kana names are not partially converted');
  } finally { i18n.setEdition('en'); }
});

test('a game known only by a native-script name has no Latin slug', () => {
  assert.equal(latinSlug('리니지M(12)', { aliases: ['리니지엠'], names: { ko: '리니지M(12)' } }), '');
  assert.equal(latinSlug('레퀴엠M(CBT)', {}), '', 'a short tag in parentheses is not a name');
  assert.equal(latinSlug('LINE：ブロックジャム (LY Corporation)', { developer: 'LY Corporation' }), '', 'the developer disambiguator is not a name');
  assert.equal(latinSlug('三国杀', { names: { en: '三国杀' } }), '');
});

test('migration renames non-ASCII and game-* hash slugs with a Latin name and lets a record reclaim its own legacySlugs', () => {
  const data = { games: {
    'MONOPOLY GO! (모노폴리 GO!)': { slug: 'monopoly-go-모노폴리-go', names: { en: 'MONOPOLY GO!' } },
    '나이트 크로우': { slug: '나이트-크로우', developer: 'Wemade Co., Ltd', aliases: ['Night Crows'] },
    'Night Crows': { slug: 'night-crows' },
    '운빨존많겜': { slug: '운빨존많겜' },
    Roblox: { slug: 'roblox' },
    'レーシングマスター': { slug: 'レーシングマスター', developer: 'NETEASE', names: { en: 'Racing Master' }, legacySlugs: ['racing-master'] },
    'RO仙境傳說: 新世代的誕生': { slug: 'ro仙境傳說-新世代的誕生', developer: 'Nuverse (Hong Kong) Limited', names: { en: 'Ragnarok X: Next Generation' }, legacySlugs: ['ragnarok-x-next-generation-nuverse'] },
    'Ragnarok X: Next Generation': { slug: 'ragnarok-x-next-generation' },
    '麻辣湯ものがたり（マーラータン）': { slug: 'game-nezjts', names: { en: 'HotPot Story: Malatang Shop' } },
    '森のかき氷屋さん　甘雪': { slug: 'game-woe3oi', names: { ja: '脱出ゲーム　森のかき氷屋さん　甘雪' } },
    'Game Center': { slug: 'game-center', names: { en: 'Game Center' } },
  } };
  const renamed = migrate(data);
  assert.deepEqual(renamed.map((r) => [r.from, r.to]), [
    ['monopoly-go-모노폴리-go', 'monopoly-go'],
    ['나이트-크로우', 'night-crows-wemade-co'],
    ['レーシングマスター', 'racing-master'],
    ['ro仙境傳說-新世代的誕生', 'ragnarok-x-next-generation-nuverse'],
    ['game-nezjts', 'hotpot-story-malatang-shop'],
  ]);
  assert.deepEqual(data.games['MONOPOLY GO! (모노폴리 GO!)'], { slug: 'monopoly-go', names: { en: 'MONOPOLY GO!' }, legacySlugs: ['monopoly-go-모노폴리-go'] });
  assert.deepEqual(data.games['レーシングマスター'].legacySlugs, ['レーシングマスター']);
  assert.deepEqual(data.games['RO仙境傳說: 新世代的誕生'].legacySlugs, ['ro仙境傳說-新世代的誕生']);
  assert.deepEqual(data.games['麻辣湯ものがたり（マーラータン）'].legacySlugs, ['game-nezjts']);
  assert.equal(data.games['森のかき氷屋さん　甘雪'].slug, 'game-woe3oi');
  assert.equal(data.games['Game Center'].slug, 'game-center');
  assert.equal(data.games['운빨존많겜'].slug, '운빨존많겜');
  assert.deepEqual(migrate(data), [], 'a second run changes nothing');
  assert.equal(uniqueOf('a', '', new Set(['a', 'a-2'])), 'a-3');
});

test('data keyed by a retired slug still resolves to the game', () => {
  const game = { slug: 'lineage-m', legacySlugs: ['리니지m'] };
  assert.deepEqual(analysisEntry(game, { '리니지m': ['en', 'ko'] }), { slug: '리니지m', editions: ['en', 'ko'] });
  assert.equal(analysisEntry(game, { 'other': ['ko'] }), null);

  const i18n = require('../src/i18n');
  const { generateGamePage } = require('../src/templates/pages/game');
  i18n.setEdition('ko');
  const html = generateGamePage({ name: 'Lineage M', slug: 'lineage-m', platforms: [], names: {}, analysis: ['ko'], analysisSlug: '리니지m' }, undefined, {});
  assert.match(html, /<a href="\/ko\/games\/lineage-m\/" aria-current="page">/);
  assert.match(html, /<a href="\/ko\/analysis\/%EB%A6%AC%EB%8B%88%EC%A7%80m\/">/);
  i18n.setEdition('en');
});

// functions/_lib/game-route.js bundled with a stub renderer (the page body is the game's `body` field).
async function buildGameRoute() {
  const stub = { name: 'game-ssr-stub', setup(build) {
    build.onResolve({ filter: /game-ssr\.js$/ }, () => ({ path: 'stub', namespace: 'stub' }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createRenderer = () => ({ render: (game) => "<head></head>" + (game.body || "page"), parse: (b) => JSON.parse(new TextDecoder().decode(b)) }); export const BUNDLE_VERSION = "t"; export const WARMUP = { game: {}, meta: {} };' }));
  } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-route-'));
  const outfile = path.join(dir, 'game-route.mjs');
  await esbuild.build({ entryPoints: [path.join(__dirname, '..', 'functions/_lib/game-route.js')], bundle: true, format: 'esm', platform: 'neutral', plugins: [stub], outfile, logLevel: 'silent' });
  return { dir, outfile };
}

test('a game page keeps its cached copy and ETag while its own data is unchanged, and answers a revalidation with 304', async () => {
  const { dir, outfile } = await buildGameRoute();
  const { handleGameRequest } = await import(`${pathToFileURL(outfile).href}?isolate=cache`);
  const stored = new Map();
  globalThis.caches = { default: { match: async (req) => { const hit = stored.get(req.url); return hit && hit.clone(); }, put: async (req, res) => { stored.set(req.url, res); } } };
  const assets = { '/games-data/_meta.json': '{"version":"m1"}', '/games-data/_redirects.json': '{}', '/games-data/a.json': '{"slug":"a","body":"one"}' };
  const ASSETS = { fetch: async (req) => { const body = assets[new URL(req.url).pathname]; return body ? new Response(body) : new Response('missing', { status: 404 }); } };
  const visit = (headers = {}) => handleGameRequest({ request: new Request('https://gamerscroll.com/games/a/', { headers: { host: 'gamerscroll.com', ...headers } }), env: { ASSETS }, next: async () => new Response('next', { status: 599 }) }, 'en');

  const first = await visit();
  assert.equal(first.headers.get('x-gs-cache'), 'MISS');
  const etag = first.headers.get('etag');
  assert.match(etag, /^W\/"/);
  // Another game's data changes with a deploy: this page's copy survives it.
  assets['/games-data/b.json'] = '{"slug":"b","body":"new"}';
  const second = await visit();
  assert.equal(second.headers.get('x-gs-cache'), 'HIT');
  assert.equal(second.headers.get('etag'), etag);
  assert.equal(second.headers.get('cache-control'), first.headers.get('cache-control'), 'the stored copy\'s lifetime is not what visitors are told');
  const revalidated = await visit({ 'if-none-match': etag });
  assert.equal(revalidated.status, 304);
  assert.equal(await revalidated.text(), '');
  // The game's own data changes: a new page under a new ETag.
  assets['/games-data/a.json'] = '{"slug":"a","body":"two"}';
  const changed = await visit({ 'if-none-match': etag });
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('x-gs-cache'), 'MISS');
  assert.notEqual(changed.headers.get('etag'), etag);
  assert.match(await changed.text(), /two$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a retired slug 301s to the current game URL in the same edition; an unknown slug is a 404', async () => {
  const { dir, outfile } = await buildGameRoute();
  const { handleGameRequest } = await import(pathToFileURL(outfile).href);
  // As on Cloudflare Pages right after a deploy: the retired slug's data file is still served from the previous
  // deployment, and a page rendered from it sits in the Cache API. The redirect must win over both.
  const stalePage = (req) => (new URL(req.url).pathname.includes('%EB%AA%A8') ? new Response('stale page') : undefined);
  globalThis.caches = { default: { match: async (req) => stalePage(req), put: async () => {} } };
  const assets = { '/games-data/_meta.json': '{"version":"1"}', '/games-data/_redirects.json': JSON.stringify({ 'monopoly-go-모노폴리-go': 'monopoly-go' }), '/games-data/monopoly-go.json': '{"slug":"monopoly-go"}', '/games-data/monopoly-go-모노폴리-go.json': '{"slug":"monopoly-go-모노폴리-go"}' };
  const ASSETS = { fetch: async (req) => { const body = assets[decodeURIComponent(new URL(req.url).pathname)]; return body ? new Response(body) : new Response('missing', { status: 404 }); } };
  const visit = (p, code) => handleGameRequest({ request: new Request(`https://gamerscroll.com${p}`, { headers: { host: 'gamerscroll.com' } }), env: { ASSETS }, next: async () => new Response('next', { status: 599 }) }, code);

  const moved = await visit('/ja/games/monopoly-go-%EB%AA%A8%EB%85%B8%ED%8F%B4%EB%A6%AC-go/?x=1', 'ja');
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), '/ja/games/monopoly-go/?x=1');
  assert.equal((await visit('/games/monopoly-go-%EB%AA%A8%EB%85%B8%ED%8F%B4%EB%A6%AC-go', 'en')).headers.get('location'), '/games/monopoly-go/');
  assert.equal((await visit('/games/monopoly-go/', 'en')).status, 200);
  assert.equal((await visit('/games/never-existed/', 'en')).status, 404);

  // A new isolate that cannot read the redirect map does not know whether a slug is retired: no cached page, no render.
  const fresh = await import(`${pathToFileURL(outfile).href}?isolate=2`);
  let mapUp = false;
  const flaky = { fetch: async (req) => (!mapUp && new URL(req.url).pathname.endsWith('/_redirects.json') ? new Response('down', { status: 500 }) : ASSETS.fetch(req)) };
  const visitFresh = (p) => fresh.handleGameRequest({ request: new Request(`https://gamerscroll.com${p}`, { headers: { host: 'gamerscroll.com' } }), env: { ASSETS: flaky }, next: async () => new Response('next', { status: 599 }) }, 'en');
  for (const p of ['/games/monopoly-go-%EB%AA%A8%EB%85%B8%ED%8F%B4%EB%A6%AC-go/', '/games/monopoly-go/']) {
    const down = await visitFresh(p);
    assert.equal(down.status, 503, p);
    assert.equal(down.headers.get('cache-control'), 'no-store');
    assert.notEqual(await down.text(), 'stale page');
  }
  mapUp = true;
  assert.equal((await visitFresh('/games/monopoly-go-%EB%AA%A8%EB%85%B8%ED%8F%B4%EB%A6%AC-go/')).status, 301, 'the failed read is retried on the next request');
  assert.equal((await visitFresh('/games/monopoly-go/')).status, 200);
  fs.rmSync(dir, { recursive: true, force: true });
});
