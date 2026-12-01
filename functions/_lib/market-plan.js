'use strict';

// Which market pages (genres, publishers, monthly, records) each edition builds, and where a page that is not built
// should send visitors. One implementation for the build (CommonJS require) and the Pages middleware (bundled import).
// A plan is { genres, publisherHub, publishers, monthly, monthlyGenres, records, recordYears } with Set or array members; plans = { <edition code>: plan }.
// monthlyGenres holds '<YYYY-MM>/<genre id>' keys of the months' genre pages.

const has = (collection, value) => (collection instanceof Set ? collection.has(value) : Array.isArray(collection) && collection.includes(value));

const GENRE_RE = /^\/rankings\/genres\/([^/]+)\/$/;
const PUBLISHER_RE = /^\/rankings\/publishers\/([^/]+)\/$/;
const MONTH_RE = /^\/rankings\/monthly\/(\d{4}-\d{2})\/$/;
const MONTH_GENRE_RE = /^\/rankings\/monthly\/(\d{4}-\d{2})\/([^/]+)\/$/;
const RECORD_YEAR_RE = /^\/rankings\/records\/(\d{4})\/$/;

// Pages that moved: built in no edition any more, they redirect to their successor (or its nearest built parent).
const MOVED = { '/rankings/subculture/': '/rankings/genres/subculture/' };
const moved = (p) => Object.prototype.hasOwnProperty.call(MOVED, p);

function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

// Paths this module governs; every other path is always available.
function isMarketPath(p) {
  return p === '/rankings/genres/' || p === '/rankings/publishers/' || p === '/rankings/monthly/' || p === '/rankings/records/'
    || GENRE_RE.test(p) || PUBLISHER_RE.test(p) || MONTH_RE.test(p) || MONTH_GENRE_RE.test(p) || RECORD_YEAR_RE.test(p) || moved(p);
}

function available(plan, p) {
  let m;
  if (moved(p)) return false;
  if (!plan) return true;
  if (p === '/rankings/genres/') return has(plan.genres, 'all');
  if ((m = GENRE_RE.exec(p))) return has(plan.genres, decode(m[1]));
  if (p === '/rankings/publishers/') return Boolean(plan.publisherHub);
  if ((m = PUBLISHER_RE.exec(p))) return has(plan.publishers, decode(m[1]));
  if (p === '/rankings/monthly/') return (plan.monthly instanceof Set ? plan.monthly.size : (plan.monthly || []).length) > 0;
  if ((m = MONTH_RE.exec(p))) return has(plan.monthly, m[1]);
  if ((m = MONTH_GENRE_RE.exec(p))) return has(plan.monthlyGenres, `${m[1]}/${decode(m[2])}`);
  if (p === '/rankings/records/') return Boolean(plan.records);
  if ((m = RECORD_YEAR_RE.exec(p))) return has(plan.recordYears, m[1]);
  return true;
}

const parentOf = (p) => (MONTH_GENRE_RE.test(p) ? p.replace(/[^/]+\/$/, '') : GENRE_RE.test(p) ? '/rankings/genres/' : PUBLISHER_RE.test(p) ? '/rankings/publishers/' : MONTH_RE.test(p) ? '/rankings/monthly/' : RECORD_YEAR_RE.test(p) ? '/rankings/records/' : '/rankings/');

// The page itself, else its nearest built parent in the edition.
function nearestBuilt(plan, p) {
  let target = moved(p) ? MOVED[p] : p;
  while (!available(plan, target)) target = parentOf(target);
  return target;
}

// Built in at least one edition, or moved: a URL that used to exist and is now gone from this one (as opposed to a made-up URL).
function builtSomewhere(plans, p) {
  return moved(p) || Object.values(plans).some((plan) => available(plan, p));
}

// Arrays for JSON (docs/games-data/_pages.json, read by the middleware).
function serialize(plan) {
  return { genres: [...plan.genres], publisherHub: plan.publisherHub, publishers: [...plan.publishers], monthly: [...plan.monthly], monthlyGenres: [...(plan.monthlyGenres || [])], records: plan.records, recordYears: [...(plan.recordYears || [])] };
}

// Static Pages redirect rules ("from to 301") for every localized URL that some edition builds and this one does not:
// the localized rankings tree is excluded from Functions in _routes.json, so the middleware never sees these requests.
// prefixes = { <edition code>: '/ko' | ... }; the unprefixed edition is served by the middleware and not listed.
function redirectRules(plans, prefixes) {
  const candidates = new Set(['/rankings/genres/', '/rankings/publishers/', '/rankings/monthly/', '/rankings/records/', ...Object.keys(MOVED)]);
  for (const plan of Object.values(plans)) {
    for (const id of plan.genres) candidates.add(`/rankings/genres/${id === 'all' ? '' : id + '/'}`);
    for (const slug of plan.publishers) candidates.add(`/rankings/publishers/${slug}/`);
    for (const mo of plan.monthly) candidates.add(`/rankings/monthly/${mo}/`);
    for (const key of plan.monthlyGenres || []) candidates.add(`/rankings/monthly/${key}/`);
    for (const year of plan.recordYears || []) candidates.add(`/rankings/records/${year}/`);
  }
  const rules = new Set();
  for (const [code, prefix] of Object.entries(prefixes)) {
    if (!prefix || !plans[code]) continue;
    for (const p of candidates) {
      if (available(plans[code], p)) continue;
      const to = prefix + nearestBuilt(plans[code], p);
      rules.add(`${prefix}${p} ${to} 301`);
      if (encodeURI(p) !== p) rules.add(`${prefix}${encodeURI(p)} ${to} 301`);
    }
  }
  return [...rules].sort();
}

module.exports = { isMarketPath, available, parentOf, nearestBuilt, builtSomewhere, serialize, redirectRules };
