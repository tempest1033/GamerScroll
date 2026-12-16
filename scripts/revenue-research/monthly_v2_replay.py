"""Local TOP 300 shadow run. No site data, ledger or production pointer is written.

python scripts/revenue-research/monthly_v2_replay.py --ref 71e2dad707 --through 2026-11-30
Omit --ref to use the working tree's history and global snapshots. Extend
data/rank-models/v2-observations.json with dated outcomes to score later months.
Replay needs the local V1 research workspace (monthly_estimates, nowcast,
appmagic_identity_audit, frozen bundles, identities and observations).
"""
from __future__ import annotations

import argparse
import io
import json
import math
import subprocess
import tempfile
import zipfile
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import monthly_v2 as v2
import monthly_v2_validation as validation
import service_inputs
from coverage_share import ROOT
from service_model import digest, next_month, write_atomic

ESTIMATES = ROOT / 'reports/rank-models/estimates-2026-10-08'
OBSERVATIONS = ROOT / 'data/rank-models/v2-observations.json'
CUTOFFS = (7, 14, 21)


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


@contextmanager
def chart_root(ref, months):
    if not ref:
        yield ROOT, 'working_tree'
        return
    revision = subprocess.check_output(['git', 'rev-parse', '--verify', '--end-of-options', ref+'^{commit}'],
                                       cwd=ROOT, text=True).strip()
    paths = [f'snapshots/global/{month}-??.json.br' for month in months]
    paths += [f'history/{month}-??.json' for month in months[1:]]
    data = subprocess.check_output(['git', 'archive', '--format=zip', revision, '--', *paths], cwd=ROOT)
    with tempfile.TemporaryDirectory() as directory, zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(directory)
        yield Path(directory), revision


def chart_source(root, months, through):
    import nowcast

    payloads, paths = {}, {}
    for month in months:
        for day in v2.month_days(month):
            if day > through:
                break
            payload = nowcast.fit.best_rank_payload(day, root / 'history')
            if payload:
                paths[day] = root / 'history' / f'{day}.json'
                payloads[day] = payload

    def load(as_of):
        return {day: p for day, p in payloads.items() if day <= as_of}, paths
    return load


def page_values(prediction):
    return {row['family']: row['page_estimate'] for row in prediction['rows'] if 'page_estimate' in row}


def completed_page(bundle_path, index, month, curve, shares):
    import monthly_estimates as monthly
    import nowcast

    full = nowcast.common.predict(bundle_path, month, next_month(month)+'-01')
    logs, _ = index.log_index(month, len(v2.month_days(month)))
    for row in full['rows']:
        name = row['family']
        if name not in logs:
            continue
        share = max(shares.get(name, curve['median_five_market_share']), monthly.MIN_SHARE)
        row['features'] = {'log_index': logs[name], 'world_log_index': logs[name] - math.log(share)}
        monthly.page_estimate(row, curve)
    full['rank_curve'] = curve
    return full


def reference_inputs(metric, games):
    import monthly_estimates as monthly
    from appmagic_identity_audit import store_key

    def family(app):
        key = store_key(app)
        return games.get(key, key)

    unit = 1e6 / monthly.NET_TO_GROSS if metric == 'revenue' else 1e6
    return family, unit


def run_metric(metric, root, months, through, sources, games, *, on_run=None):
    import nowcast

    family, unit = reference_inputs(metric, games)
    observations = {month: validation.observations(sources[month][metric], family, unit,
                                                   sources[month]['published_on'])
                    for month in months if month in sources}
    previous = nowcast.load_estimates(ESTIMATES, v2.METRICS[metric], months[0])
    bundle_path = previous['frozen_model']
    bundle = read(ROOT / bundle_path)
    nowcast.replay.validate_frozen(bundle)
    if bundle['metric'] != v2.METRICS[metric] or bundle['training_as_of'][:7] > months[1]:
        raise ValueError('Mismatched or future seed')
    index = nowcast.Index(bundle, through)
    curve = previous['rank_curve']
    world = read(ROOT / curve['world_index'])
    seed = world['months'][months[0]]
    shares = seed['five_market_share']
    median_share = sorted(shares.values())[len(shares)//2]
    archive = root / 'snapshots/global'
    days, audit = v2.world_month(archive, months[0], len(v2.month_days(months[0])), world['convention'], games)
    if len(days) < seed['days']:
        raise ValueError('Incomplete global calibration window')
    prior_index = v2.mean_index(list(days.values()))
    results = {'seed': bundle_path, 'seed_coverage': audit, 'months': {}}
    samples = {str(day): {} for day in (*CUTOFFS, 'end')}
    for month in months[1:]:
        calendar = v2.month_days(month)
        last = len(calendar)
        limit = int(through[-2:]) if month == through[:7] else last
        days, audit = v2.world_month(archive, month, limit, world['convention'], games)
        old = page_values(previous)
        knots = v2.fit_bands(prior_index, old)
        record = {'coverage': audit, 'log_knots': knots, 'runs': {}}
        results['months'][month] = record
        prior_month = nowcast.previous_month(month)
        previous_ref = observations.get(prior_month)
        if previous_ref and previous_ref['published_on'] <= v2.month_days(prior_month)[-1]:
            raise ValueError('Invalid publication date for closed month')
        ratio = last / len(v2.month_days(prior_month))
        for day in sorted({d for d in CUTOFFS if d <= limit} | {limit}):
            cutoff = calendar[day-1]
            forecast_date = (date.fromisoformat(cutoff) + timedelta(days=1)).isoformat()
            if forecast_date < bundle['training_as_of']:
                raise ValueError('Cutoff predates frozen seed')
            key = 'end' if day == last else str(day)
            if day == last:
                full = completed_page(bundle_path, index, month, curve, shares)
                baseline = page_values(full)
                count = full['chart_audit']['complete_days']
            else:
                forecast = nowcast.nowcast(index, previous, month, day, shares, median_share)
                baseline = {name: row['nowcast'] for name, row in forecast['rows'].items()}
                count = forecast['observed_days']
            if count / day < v2.POLICY['min_observed_fraction'] or len(baseline) < v2.BANDS[-1]:
                raise ValueError(f'Insufficient V1 baseline: {month} day {day}')
            global_index = v2.project(days, month, day, prior_index)
            correction = v2.prior_correction(previous_ref, old, cutoff)
            candidate = v2.predict(global_index, knots, baseline, old, ratio, correction, day)
            if len(candidate) < v2.BANDS[-1]:
                raise ValueError(f'Incomplete V2 list: {month} day {day}')
            run = {'cutoff': cutoff, 'forecast_date': forecast_date, 'prior_amounts': len(correction), 'baseline_days': count,
                   'v1_count': len(baseline), 'v2_count': len(candidate),
                   'top300': [{'family': name, 'estimate': candidate[name]} for name, rank in
                              validation.ranking(candidate).items() if rank <= v2.BANDS[-1]]}
            record['runs'][key] = run
            if on_run is not None:
                local_page = full if day == last else previous
                trusted = {row['family'] for row in local_page['rows'] if row.get('page_source') == 'model'}
                on_run(month, key, candidate, baseline.keys() - trusted)
            if month in observations:
                truth = observations[month]['truth']
                run['bands'] = validation.evaluate(truth, baseline, candidate)
                if key in samples:
                    samples[key][month] = run['bands']
                print(metric, month, key, 'hits V1/V2', {b: (v['v1']['top_hits'], v['v2']['top_hits'])
                      for b, v in run['bands'].items() if v['complete']}, 'prior amounts', len(correction))
        if limit == last:
            prior_index = global_index
            previous = full
    results['blocked_by'] = {key: validation.assess(metric, rows) for key, rows in samples.items()}
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--through', required=True, type=date.fromisoformat, help='last observed chart date, inclusive')
    parser.add_argument('--ref', help='read chart data from this local Git revision')
    args = parser.parse_args()
    import nowcast

    through = args.through.isoformat()
    months = nowcast.fit.months_between('2026-09', through[:7])
    if len(months) < 2:
        parser.error('First forecast month is 2026-10')
    observations, games = read(OBSERVATIONS), v2.catalog()
    with chart_root(args.ref, months) as (root, revision):
        source = chart_source(root, months[1:], through)
        report = {'kind': 'monthly_v2_retrospective', 'production_enabled': False, 'through': through,
                  'chart_revision': revision, 'observations_sha256': digest(observations),
                  'catalog_sha256': digest(games), 'metrics': {}}
        # Only redirect the chart reader. All frozen model and outcome checks still run.
        with patch.object(service_inputs, 'load_service_payloads', source):
            for metric in v2.METRICS:
                report['metrics'][metric] = run_metric(metric, root, months, through, observations, games)
    report['eligible_for_review'] = not any(
        reasons for data in report['metrics'].values() for bands in data['blocked_by'].values()
        for reasons in bands.values())
    path = ROOT / 'reports/rank-models/monthly-v2' / f'{through}.json'
    write_atomic(path, report)
    print(path, 'eligible_for_review:', report['eligible_for_review'])


if __name__ == '__main__':
    main()
