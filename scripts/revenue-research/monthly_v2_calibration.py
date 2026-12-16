"""Retrospective TOP 300 experiment, not a forecast available at the historical cutoffs.

python scripts/revenue-research/monthly_v2_calibration.py
"""
from __future__ import annotations

import math
import statistics
from collections import Counter, defaultdict
from itertools import combinations

from scipy.stats import theilslopes

import monthly_v2 as v2
import monthly_v2_validation as validation
from service_model import digest, write_atomic

SEED = '2026-09'
EVALUATION = ('2026-10', '2026-11')
THROUGH = '2026-11-30'
AS_OF = '2026-10-08'


def fit(history, metric, pages, family, held_out, shares):
    residuals = defaultdict(list)
    by_month = Counter()
    inputs = {}
    for month, page in sorted(pages.items()):
        if month > SEED or page['month'] != month or page['as_of'] > AS_OF:
            raise ValueError(f'Future or mismatched calibration page: {month}')
        if month == SEED:
            # September's tail was reconstructed from the October test chart.
            positions = enumerate(history['charts'][month][metric]['ids'].split(), 1)
        else:
            positions = history['tail'][month][metric].items()
        labels = {}
        for rank, app in positions:
            name = family(app)
            if name in labels:
                raise ValueError(f'Ambiguous training family: {month} {name}')
            labels[name] = int(rank)
        levels = sorted((row['page_estimate'] for row in page['rows'] if 'page_estimate' in row), reverse=True)
        for row in page['rows']:
            name = row['family']
            if (name in held_out or name not in shares or row.get('page_source') != 'rank_curve'
                    or not v2.BANDS[0] < labels.get(name, 0) <= v2.BANDS[-1]):
                continue
            inputs[name] = math.log(shares[name])
            # An external position identifies a quantile, not a dollar or download amount.
            level = levels[labels[name] - 1]
            residuals[name].append(math.log(level / row['page_estimate']))
            by_month[month] += 1
    x = list(inputs.values())
    y = [statistics.median(residuals[name]) for name in inputs]
    if len(set(x)) < 2:
        raise ValueError('No identifiable five-market share slope')
    line = theilslopes(y, x, method='joint')
    return {'rows': sum(by_month.values()), 'by_month': dict(by_month), 'families': sorted(inputs),
            'log_share_range': [min(x), max(x)], 'slope': float(line.slope), 'intercept': float(line.intercept),
            'slope_interval_95': [float(line.low_slope), float(line.high_slope)]}


def recalibrate(values, local_curve, shares, curve):
    low, high = curve['log_share_range']
    adjusted = values.copy()
    for name in local_curve & values.keys() & shares.keys():
        x = math.log(shares[name])
        if low <= x <= high:
            # The local component contributes half of the V2 log estimate.
            adjusted[name] *= math.exp((curve['intercept'] + curve['slope'] * x) / 2)
    return adjusted


def chart_floors(chart, bounds, family, eligible, unit):
    floors = {}
    for rank, app in enumerate(chart['ids'].split(), 1):
        if str(rank) in bounds:
            floor = bounds[str(rank)] * unit
        name = family(app)
        if name in eligible:
            floors[name] = floor
    return floors


def verification_data(source, history, midcore, month, metric, family, unit):
    chart = source[month][metric]
    ref = validation.observations(chart, family, unit, source[month]['published_on'])
    points, approximate, strict = ref['amounts'], {}, {}
    field = 'net_usd_millions' if metric == 'revenue' else 'download_millions'
    for article in history['extra_amounts']:
        if article['month'] != month:
            continue
        for suffix, target in (('', points), ('_approximate', approximate), ('_strict_floor', strict)):
            for app, amount in article.get(field + suffix, {}).items():
                name = family(app)
                if name in points or name in approximate or name in strict:
                    raise ValueError(f'Duplicate amount: {month} {name}')
                target[name] = amount * unit
    truth = {name: (rank, points.get(name)) for name, (rank, _) in ref['truth'].items()}
    bounds = history['floor_millions'][month]
    if bounds['source'] != source[month]['chart']:
        raise ValueError(f'Mismatched floor chart: {month}')
    unpriced = truth.keys() - points.keys() - approximate.keys() - strict.keys()
    floors = chart_floors(chart, bounds[metric], family, unpriced, unit)
    segment = midcore[month][metric]
    genre = [family(app) for app in segment['ids'].split()]
    counts = Counter(genre)
    # The segment shares worldwide units, not rank positions, with the global chart.
    tail = {n for n in unpriced if truth[n][0] > 100 and counts[n] == 1}
    tail_floors = chart_floors(segment, segment['floor_millions'], family, tail, unit)
    unseen = [name for name in genre if counts[name] == 1 and name not in truth]
    return {'truth': truth, 'points': points, 'approximate': approximate, 'strict': strict,
            'floors': floors, 'tail_floors': tail_floors, 'midcore': unseen}


def amount_check(points, variants):
    paired = set(points).intersection(*variants.values())
    result = {'n': len(points), 'paired': len(paired), 'median_error_pct': {}}
    for label, values in variants.items():
        errors = [100 * abs(values[name] / points[name] - 1) for name in paired]
        result['median_error_pct'][label] = statistics.median(errors) if errors else None
    return result


def floor_check(bounds, variants):
    paired = set(bounds).intersection(*variants.values())
    return {'n': len(bounds), 'paired': len(paired),
            'violations': {key: sum(values[n] <= bounds[n] for n in paired) for key, values in variants.items()}}


def genre_check(genre, orders):
    served = {k: {n for n in genre if n in order and order[n] <= v2.BANDS[-1]} for k, order in orders.items()}
    paired = set.intersection(*served.values())
    pairs = list(combinations((n for n in genre if n in paired), 2))
    return {'n': len(genre), 'top300': {k: len(s) for k, s in served.items()}, 'paired': len(paired),
            'pairs': len(pairs), 'correct_order': {k: sum(order[a] < order[b] for a, b in pairs)
                                                   for k, order in orders.items()}}


def compare(data, original, adjusted):
    bands = validation.evaluate(data['truth'], original, adjusted)
    orders = {'v2': validation.ranking(original), 'calibrated': validation.ranking(adjusted)}
    # Keep the original V2 levels in the new order to isolate the effect of changing scale.
    rank_only = dict(zip(orders['calibrated'], sorted(original.values(), reverse=True)))
    variants = {'v2': original, 'rank_only': rank_only, 'calibrated': adjusted}
    return {'bands': bands, 'points': amount_check(data['points'], variants),
            'approximate': amount_check(data['approximate'], variants),
            'chart_floors': floor_check(data['floors'], variants),
            'tail_floors': floor_check(data['tail_floors'], variants),
            'article_floors': floor_check(data['strict'], variants),
            'midcore': genre_check(data['midcore'], orders),
            'top300': [{'family': name, 'estimate': adjusted[name]} for name, rank in orders['calibrated'].items()
                       if rank <= v2.BANDS[-1]]}


def experiment(metric, root, control, games, source, history, midcore):
    import monthly_estimates
    import monthly_v2_replay as replay
    import nowcast

    family, unit = replay.reference_inputs(metric, games)
    data = {m: verification_data(source, history, midcore, m, metric, family, unit) for m in EVALUATION}
    held_out = {n for ref in data.values() for key in ('truth', 'points', 'approximate', 'strict') for n in ref[key]}
    pages = {m: replay.read(replay.ESTIMATES / f'{metric}-{m}.json')
             for m in nowcast.fit.months_between('2026-02', SEED)}
    world = replay.read(replay.ROOT / pages[SEED]['rank_curve']['world_index'])
    shares = {name: max(value, monthly_estimates.MIN_SHARE)
              for name, value in world['months'][SEED]['five_market_share'].items()}
    curve = fit(history, metric, pages, family, held_out, shares)
    trained = set(curve['families'])
    if trained & held_out:
        raise ValueError('Training family in evaluation')
    for ref in data.values():
        ref['midcore'] = [n for n in ref['midcore'] if n not in trained]
    print(metric, 'training rows/families:', curve['rows'], len(trained), 'slope:', curve['slope'])
    runs = {month: {} for month in EVALUATION}

    def score(month, key, original, local_curve):
        adjusted = recalibrate(original, local_curve, shares, curve)
        runs[month][key] = compare(data[month], original, adjusted)

    restored = replay.run_metric(metric, root, [SEED, *EVALUATION], THROUGH, source, games, on_run=score)
    for month in EVALUATION:
        expected = control['months'][month]['runs']
        if runs[month].keys() != expected.keys():
            raise ValueError(f'Cutoffs changed: {metric} {month}')
        for key, previous in expected.items():
            actual = restored['months'][month]['runs'][key]
            if actual['top300'] != previous['top300'] or actual['v2_count'] != previous['v2_count']:
                raise ValueError(f'V2 differs from frozen control: {metric} {month} {key}')
    blocked = {key: validation.assess(metric, {m: r[key]['bands'] for m, r in runs.items()})
               for key in runs[EVALUATION[0]]}
    for month in runs.values():
        for run in month.values():
            for band in run['bands'].values():
                band['calibrated'] = band.pop('v2')
                band['v2'] = band.pop('v1')
    return {'curve': curve, 'held_out_families': len(held_out), 'training_pages_sha256': digest(pages),
            'blocked_by': blocked, 'months': runs}


def main():
    import monthly_v2_replay as replay

    directory = replay.ROOT / 'reports/rank-models/monthly-v2'
    control = replay.read(directory / f'{THROUGH}.json')
    source = replay.read(replay.OBSERVATIONS)
    history = replay.read(replay.OBSERVATIONS.with_name('v2-history-2026-12-16.json'))
    midcore = replay.read(replay.OBSERVATIONS.with_name('v2-midcore-2026-12-16.json'))
    games = v2.catalog()
    if digest(source) != control['observations_sha256'] or digest(games) != control['catalog_sha256']:
        raise ValueError('Changed control observations or game identities')
    report = {'kind': 'retrospective_family_disjoint_calibration', 'production_enabled': False,
              'eligible_for_review': False, 'through': THROUGH, 'observed_on': history['observed_on'],
              'limitations': ['later_chart_vintage', 'holdout_membership_known', 'rising_tail_only',
                              'historical_v1_quantiles_not_measured_amounts'],
              'chart_revision': control['chart_revision'], 'control_sha256': digest(control),
              'history_sha256': digest(history), 'midcore_sha256': digest(midcore), 'metrics': {}}
    with replay.chart_root(control['chart_revision'], [SEED, *EVALUATION]) as (root, _):
        loader = replay.chart_source(root, EVALUATION, THROUGH)
        with replay.patch.object(replay.service_inputs, 'load_service_payloads', loader):
            for metric in v2.METRICS:
                report['metrics'][metric] = experiment(metric, root, control['metrics'][metric], games,
                                                       source, history, midcore)
    path = directory / f'{THROUGH}-calibrated.json'
    write_atomic(path, report)
    print(path, 'eligible_for_review:', report['eligible_for_review'])


if __name__ == '__main__':
    main()
