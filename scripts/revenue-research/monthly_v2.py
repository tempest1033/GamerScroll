"""Shadow monthly estimator. Values use the page's gross USD / install units."""
from __future__ import annotations

import json
import math
import statistics
from collections import Counter
from functools import lru_cache
from pathlib import Path

import numpy as np

import coverage_share as coverage
import service_coverage
from history_panel import month_days
from service_model import POLICY

BANDS = (20, 50, 100, 200, 300)
METRICS = {'revenue': 'consumer_spend', 'downloads': 'downloads'}


def catalog() -> dict[str, str]:
    from appmagic_identity_audit import store_key

    lookup, names = coverage.identity_lookup()
    games = {key: names[i] for key, i in lookup.items()}
    united = coverage.ROOT / 'reports/rank-models/appmagic-united-apps-2026-09-27.json'
    for row in json.loads(united.read_text(encoding='utf-8'))['united'].values():
        keys = [store_key(app) for app in row['store_application_ids']]
        owners = {games[k] for k in keys if k in games}
        if len(owners) == 1:
            games.update(dict.fromkeys(keys, owners.pop()))
    # The provider separates Chinese editions but groups FLASH with international PUBG.
    for app in ('1454663939', 'tw.txwy.and.arknights', '1490985322'):
        games[store_key(app)] = 'Arknights (CN)'
    for app in ('com.tencent.ig', '1330123889', '6740521489', 'com.tencent.igfit',
                'com.tencent.igcloud', 'com.tencent.iglite'):
        games[store_key(app)] = 'PUBG Mobile International'
    for app in ('com.garena.game.ffi', '6449933265', 'com.garena.ffvn', '6788307486'):
        games[store_key(app)] = 'Free Fire'
    for ios, android in (('6756482832', 'com.brain.crazy.joygame'),
                         ('6747063674', 'com.brain.logic.joygame'),
                         ('6444520814', 'com.tencent.mhadv'),
                         ('6763262759', 'com.garena.game.mho'),
                         ('6769314786', 'com.vigafun.funfinity.foodhunt'),
                         ('1274410503', 'com.rioo.runnersubway'),
                         ('1479587574', 'com.rubygames.assassin'),
                         ('1521236603', 'io.randomco.travel')):
        games[store_key(ios)] = store_key(android)
    return games


@lru_cache(maxsize=None)
def chart_mass(depth: int, exponent: float) -> float:
    return sum(rank ** -exponent for rank in range(1, depth + 1))


def world_day(decoded, required, weights, alpha, games):
    charts = decoded['lists']
    normalized, keys = {}, {}
    for key in sorted(required):
        chart = charts.get(key)
        if not chart or not chart['times'] or len(chart['times']) != len(chart['ranks']) or not all(chart['ranks']):
            return None
        store, country, _ = key.split('_')
        masses = []
        for order in chart['ranks']:
            masses.append(chart_mass(len(order), alpha[store]))
            for app in order:
                code = f'{store}:{app}'
                keys[code] = games.get(code, code)
        pair = country.upper(), store
        normalized[pair] = weights[pair] / statistics.fmean(masses)
    names = sorted(set(keys.values()))
    positions = {name: i for i, name in enumerate(names)}
    lookup = {key: positions[name] for key, name in keys.items()}
    # Normalizing by chart mass prevents a flatter Android curve from inflating its market.
    scores = coverage.index_by_scope(decoded, lookup, names, normalized, alpha)['total']
    return {name: float(value) for name, value in zip(names, scores) if value > 0}


def world_month(directory: Path, month: str, cutoff: int, convention: dict, games: dict) -> tuple[dict, dict]:
    kind = convention['chart_kind']
    weights = coverage.market_weights(convention['market_table'])
    required, outside = service_coverage.expected_charts(weights, kind, service_coverage.collector_scope())
    days, skipped = {}, []
    for day in month_days(month)[:cutoff]:
        if (directory / f'{day}.json.br').is_file():
            decoded = coverage.read_day(day, str(directory), kind)
            if decoded['date'] != day:
                raise ValueError(f'Wrong global chart date: {day}')
            scores = world_day(decoded, required, weights, convention['alpha'], games)
            if scores:
                days[day] = scores
                continue
        skipped.append(day)
    audit = {'days': len(days), 'skipped': skipped, 'charts': len(required),
             'markets': len({key.split('_')[1] for key in required}), 'outside_collector': sorted(outside)}
    return days, audit


def mean_index(days: list[dict]) -> dict:
    total = Counter()
    for day in days:
        total.update(day)
    return {name: value / len(days) for name, value in total.items()}


def project(days: dict, month: str, cutoff: int, previous: dict) -> dict:
    calendar = month_days(month)
    observed = [days[day] for day in calendar[:cutoff] if day in days]
    if len(observed) / cutoff < POLICY['min_observed_fraction']:
        raise ValueError(f'Insufficient complete global charts: {month} day {cutoff}')
    means = mean_index(observed)
    if cutoff == len(calendar):
        return means
    remaining = len(calendar) - cutoff
    projected = {}
    for name, mean in means.items():
        history = [day.get(name, 0.) for day in observed]
        if name not in previous:
            # Pre-launch days count in the realized total, not the future run rate.
            first = next(i for i, value in enumerate(history) if value)
            history = history[first:]
        typical = statistics.median(history)
        projected[name] = (mean * cutoff + typical * remaining) / len(calendar)
    return {name: value for name, value in projected.items() if value > 0}


def fit_bands(previous_index: dict, previous_values: dict) -> list[tuple[float, float]]:
    """Match equal quantiles at the service's rank boundaries, without target-month labels."""
    x = sorted(previous_index.values(), reverse=True)
    y = sorted(previous_values.values(), reverse=True)
    if min(len(x), len(y)) < BANDS[-1]:
        raise ValueError('A full prior top 300 is required')
    knots = [(math.log(x[rank - 1]), math.log(y[rank - 1])) for rank in (1, *BANDS)]
    if any(a[0] <= b[0] for a, b in zip(knots, knots[1:])):
        raise ValueError('Unidentified rank band: tied global boundaries')
    return knots


def curve_values(index: dict, knots: list) -> dict:
    xs, ys = np.asarray(knots[::-1]).T
    inputs = np.log(list(index.values()))
    segments = np.clip(np.searchsorted(xs, inputs) - 1, 0, len(xs) - 2)
    slope = np.diff(ys) / np.diff(xs)
    output = ys[segments] + slope[segments] * (inputs - xs[segments])
    return dict(zip(index, map(float, np.exp(output))))


def prior_correction(reference: dict, previous: dict, cutoff_date: str) -> dict:
    if not reference or reference['published_on'] > cutoff_date:
        return {}
    return {name: amount / previous[name] for name, amount in reference['amounts'].items() if name in previous}


def predict(index: dict, knots: list, baseline: dict, previous: dict, days_ratio: float,
            ratios: dict, cutoff: int) -> dict:
    global_values = curve_values(index, knots)
    common = statistics.median(ratios.values()) if ratios else 1.
    result = {}
    for name, value in global_values.items():
        value *= days_ratio
        if name in baseline:
            local = baseline[name]
            if cutoff <= 7 and name in previous:
                local = math.sqrt(local * previous[name] * days_ratio)
            value = math.sqrt(value * local)
        result[name] = value * math.sqrt(common * ratios.get(name, common))
    return result
