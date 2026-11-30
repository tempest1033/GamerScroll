// Request-time game detail pages: /games/<slug>/ (en) and /<prefix>/games/<slug>/ (ja, zh-cn, ko, zh-tw).
// Data comes from the static assets (docs/games-data/<slug>.json + _meta.json); rendering is the same pure template
// the Node tests use (bundle: scripts/build-game-ssr.js → game-ssr.js). Acts only on the gamerscroll.com host.
import { createRenderer, BUNDLE_VERSION, WARMUP } from './game-ssr.js';
import { loadGameRedirects } from './game-redirects.js';

const PREFIX = { en: '', ja: '/ja', 'zh-cn': '/zh-cn', ko: '/ko', 'zh-tw': '/zh-tw' };
const HTML_CACHE_CONTROL = 'public, max-age=300, s-maxage=1800, stale-while-revalidate=600';
// A rendered page is keyed by everything it is made from (pageVersion), so a stored copy never goes stale; the shared
// meta names the latest chart day, so no copy is reused beyond a day.
const STORED_CACHE_CONTROL = 'public, max-age=300, s-maxage=86400';
const META_TTL_MS = 30 * 1000;
// Cloudflare bundles functions/ with esbuild's keepNames, which wraps every named function in __name(fn, "name").
// The templates embed some functions into the page as inline scripts via Function#toString (chart interaction, etc.),
// so those wrappers reach the browser, where __name does not exist: "ReferenceError: __name is not defined" and the
// script dies. Define a pass-through before any page script runs.
const NAME_SHIM = '<script>var __name=function(f){return f};</script>';
function withNameShim(html) {
  const at = html.indexOf('<head>');
  return at < 0 ? NAME_SHIM + html : html.slice(0, at + 6) + NAME_SHIM + html.slice(at + 6);
}

const renderers = new Map(); // edition code → renderer (a module graph per edition, see src/build/game-ssr-entry.js)
let metaCache = null; // { at, value }

function rendererFor(code) {
  if (!renderers.has(code)) renderers.set(code, createRenderer(code));
  return renderers.get(code);
}

// Workers Free allows 10 ms CPU per request, but an isolate's first renderer creation + render costs ~55 ms (module graph
// evaluation and V8 compilation). Global scope runs once per isolate under the separate 1 s startup limit, so pay it here.
// A failure must not stop the isolate (the middleware shares it); the request-time render reports it as "Render failed".
try {
  for (const code of Object.keys(PREFIX)) rendererFor(code).render(WARMUP.game, WARMUP.meta);
} catch { /* see above */ }

async function assetResponse(env, url, path) {
  const response = await env.ASSETS.fetch(new Request(new URL(path, url)));
  return response.ok ? response : null;
}
async function assetJson(env, url, path) {
  const response = await assetResponse(env, url, path);
  return response ? response.json() : null;
}

async function loadMeta(env, url) {
  if (metaCache && Date.now() - metaCache.at < META_TTL_MS) return metaCache.value;
  const value = await assetJson(env, url, '/games-data/_meta.json');
  if (value) metaCache = { at: Date.now(), value };
  return value;
}

async function pageVersion(bytes, meta) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  const hex = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex}.${meta.version}.${BUNDLE_VERSION}`;
}

// The edition's static 404 page (docs/<prefix>/404.html, served by Pages at the extension-less path) with a real 404 status.
async function notFound(env, url, code, method) {
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'X-Robots-Tag': 'noindex' };
  let page = await env.ASSETS.fetch(new Request(new URL(`${PREFIX[code]}/404`, url)));
  if (page.status >= 300 && page.status < 400 && page.headers.get('location')) page = await env.ASSETS.fetch(new Request(new URL(page.headers.get('location'), url)));
  const body = page.ok ? await page.text() : 'Not found';
  return new Response(method === 'HEAD' ? null : body, { status: 404, headers });
}

export async function handleGameRequest(context, code) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = (request.headers.get('host') || url.hostname).toLowerCase();
  if (!host.includes('gamerscroll.com')) return next();
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();

  const match = url.pathname.slice(PREFIX[code].length).match(/^\/games\/([^/]+)\/?$/);
  if (!match) return next();
  // /games/search-index.json and any other file under /games/ belong to the static assets.
  if (match[1].includes('.')) return next();

  let slug;
  try { slug = decodeURIComponent(match[1]).normalize('NFC'); } catch { return notFound(env, url, code, request.method); }
  if (slug.startsWith('_')) return notFound(env, url, code, request.method);

  // A retired slug redirects before anything is read for it: Cloudflare Pages keeps serving a previous deployment's
  // assets for a while, so the old slug's data file (and a page cached from it) can outlive the build that removed it.
  // Without the map the slug may be a retired one, and its cached page or leftover data would be served as a
  // self-canonical duplicate: answer 503 (retried later) rather than any HTML.
  const redirects = await loadGameRedirects(env, url);
  if (!redirects) return new Response('Game data unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
  const moved = Object.prototype.hasOwnProperty.call(redirects, slug) ? redirects[slug] : null;
  if (moved) return new Response(null, { status: 301, headers: { Location: `${PREFIX[code]}/games/${encodeURIComponent(moved)}/${url.search}`, 'Cache-Control': 'public, max-age=3600' } });
  if (!url.pathname.endsWith('/')) return new Response(null, { status: 301, headers: { Location: `${PREFIX[code]}/games/${encodeURIComponent(slug)}/${url.search}`, 'Cache-Control': 'public, max-age=3600' } });

  const meta = await loadMeta(env, url);
  if (!meta) return new Response('Game data unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });

  const data = await assetResponse(env, url, `/games-data/${encodeURIComponent(slug)}.json`);
  if (!data) return notFound(env, url, code, request.method);
  const bytes = new Uint8Array(await data.arrayBuffer());

  // The page is a function of this game's data file, the shared meta and the render bundle: a game whose data did not
  // change keeps its cached page and its ETag across deploys, and a crawler's revalidation costs no render.
  const etag = `W/"${await pageVersion(bytes, meta)}"`;
  if ((request.headers.get('if-none-match') || '').split(',').some((tag) => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': HTML_CACHE_CONTROL } });
  }

  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}${url.pathname}?v=${etag.slice(3, -1)}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(request.method === 'HEAD' ? null : cached.body, cached);
    hit.headers.set('Cache-Control', HTML_CACHE_CONTROL);
    hit.headers.set('X-GS-Cache', 'HIT');
    return hit;
  }

  let html;
  try {
    // Only the bytes before the browser-only revenue half (charts and tables) are decoded and parsed here
    // (src/templates/components/revenue-payload.js parseGameData).
    const renderer = rendererFor(code);
    html = withNameShim(renderer.render(renderer.parse(bytes), meta));
  } catch (error) {
    return new Response('Render failed', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
  const stored = new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': STORED_CACHE_CONTROL, 'Content-Language': code, ETag: etag } });
  if (context.waitUntil) context.waitUntil(cache.put(cacheKey, stored.clone())); else await cache.put(cacheKey, stored.clone());
  const miss = new Response(request.method === 'HEAD' ? null : html, stored);
  miss.headers.set('Cache-Control', HTML_CACHE_CONTROL);
  miss.headers.set('X-GS-Cache', 'MISS');
  return miss;
}
