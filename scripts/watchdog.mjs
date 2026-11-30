// Fails (GitHub then mails the owner) when collection or deployment has silently stopped. Run by .github/workflows/watchdog.yml.
//   collection: the newest commit on main under history/ (the "Collect rankings" step, every 2 hours)
//   deploy:     the deploy-gamerscroll branch (published about every 4 hours)
//   live site:  https://gamerscroll.com/build.json, written by the publish step — the build Cloudflare actually serves
//   charts:     data-cache.json chartStale — charts a store has not returned for a while (generate-html-report.js)
//   files:      the published file count against the Cloudflare Pages limit of 20,000
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const HOUR = 3600 * 1000;
const LIMITS = { collectHours: 5, deployHours: 9, liveHours: 9, staleChartHours: 12, files: 18500 };

const ageHours = (iso, now) => (now - Date.parse(iso)) / HOUR;

// → list of problems; empty when everything is fresh. Pure, so the thresholds are testable.
export function problems({ now, lastCollect, lastDeploy, live, chartStale }) {
  const out = [];
  const late = (label, iso, limit) => { if (!(ageHours(iso, now) <= limit)) out.push(`${label}: last ${iso || 'unknown'}, over ${limit}h ago`); };
  late('collection stopped', lastCollect, LIMITS.collectHours);
  late('deploy branch not updated', lastDeploy, LIMITS.deployHours);
  if (!live) out.push('live site: build.json not readable');
  else {
    late('live site not updated (Cloudflare deploy failing?)', live.time, LIMITS.liveHours);
    if (live.files > LIMITS.files) out.push(`published files: ${live.files}, over ${LIMITS.files} of the 20,000 limit`);
  }
  for (const [chart, since] of Object.entries(chartStale || {})) {
    if (ageHours(since, now) > LIMITS.staleChartHours) out.push(`chart ${chart}: empty since ${since}`);
  }
  return out;
}

async function main() {
  const repo = process.env.REPO;
  const api = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`GitHub API ${path}: ${res.status}`);
    return res.json();
  };
  const [collect] = await api('commits?path=history&per_page=1');
  const deploy = await api('branches/deploy-gamerscroll');
  const liveRes = await fetch(`https://gamerscroll.com/build.json?t=${Date.now()}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; GamerScroll-Watchdog)' } });
  const found = problems({
    now: Date.now(),
    lastCollect: collect.commit.committer.date,
    lastDeploy: deploy.commit.commit.committer.date,
    live: liveRes.ok ? await liveRes.json() : null,
    chartStale: JSON.parse(fs.readFileSync('data-cache.json', 'utf8')).chartStale,
  });
  if (!found.length) { console.log('ok: collection, deploy, live site and charts are fresh'); return; }
  for (const p of found) console.log(`::error::${p}`);
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
