"""Rank validation on external positions, not on bins selected by either forecast."""
from __future__ import annotations

import math
import statistics

import numpy as np

from monthly_v2 import BANDS, METRICS, POLICY


def ranking(values):
    return {name: rank for rank, name in enumerate(sorted(values, key=lambda k: (-values[k], k)), 1)}


def observations(reference, family, unit, published_on):
    ids = reference['ids'].split()
    if len(ids) != 100:
        raise ValueError('Expected 100 ordered chart IDs')
    places = dict(enumerate(ids, 1))
    for rank, app in reference['tail'].items():
        if not 100 < int(rank) <= BANDS[-1]:
            raise ValueError('Tail position outside 101–300')
        places[int(rank)] = app
    amounts = {}
    for app, amount in reference['millions'].items():
        name = family(app)
        if not math.isfinite(amount) or amount <= 0 or name in amounts:
            raise ValueError(f'Invalid amount for {name}')
        amounts[name] = amount * unit
    truth = {}
    for rank, app in places.items():
        name = family(app)
        if name in truth:
            raise ValueError(f'Ambiguous reference family: {name}')
        truth[name] = (rank, amounts.get(name))
    return {'truth': truth, 'amounts': amounts, 'published_on': published_on}


def evaluate(truth, baseline, challenger):
    ranks = [ranking(values) for values in (baseline, challenger)]
    bands = {}
    for lower, upper in zip((0, *BANDS), BANDS):
        positions = {f: r for f, (r, _) in truth.items() if lower < r <= upper}
        paired = [f for f in positions if truth[f][1] and f in baseline and f in challenger]
        known_top = [f for f, (rank, _) in truth.items() if rank <= upper]
        band = {'n': len(positions), 'complete': len(positions) == upper - lower, 'paired': len(paired)}
        for label, values, order in zip(('v1', 'v2'), (baseline, challenger), ranks):
            # A game not on the site's list is below every displayed row, not a dropped error.
            errors = [abs(min(order.get(f, BANDS[-1]+1), BANDS[-1]+1) - r) for f, r in positions.items()]
            amounts = [100 * abs(values[f] / truth[f][1] - 1) for f in paired]
            band[label] = {
                'top_hits': sum(order.get(f, upper+1) <= upper for f in known_top) if len(known_top) == upper else None,
                'same_band': sum(lower < order.get(f, upper+1) <= upper for f in positions),
                'missing_top300': sum(order.get(f, BANDS[-1]+1) > BANDS[-1] for f in positions),
                'rank_mae_301': statistics.mean(errors) if errors else None,
                'median_error_pct': statistics.median(amounts) if amounts else None,
                'p90_error_pct': float(np.quantile(amounts, .9)) if amounts else None,
            }
        bands[f'{lower+1}-{upper}'] = band
    return bands


def assess(metric, samples):
    """Require independent months at each cutoff; a partial tail cannot authorize a replacement."""
    outcome = {}
    for lower, upper in zip((0, *BANDS), BANDS):
        key = f'{lower+1}-{upper}'
        rows = [bands[key] for bands in samples.values()]
        reasons = []
        if len(samples) < POLICY['min_evaluation_months'] or sum(r['n'] for r in rows) < POLICY['min_evaluation_rows']:
            reasons.append('insufficient_history')
        if not rows or any(not r['complete'] or r['v2']['top_hits'] is None for r in rows):
            reasons.append('partial_chart')
        if sum(r['paired'] for r in rows) < POLICY['min_evaluation_rows']:
            reasons.append('insufficient_amounts')
        measured = [r for r in rows if r['n']]
        for r in measured:
            old, new = r['v1'], r['v2']
            if (new['rank_mae_301'] > old['rank_mae_301']
                    or (new['top_hits'] is not None and new['top_hits'] < old['top_hits'])
                    or new['same_band'] < old['same_band'] or new['missing_top300'] > old['missing_top300']):
                reasons.append('rank_regression')
            for stat in ('median_error_pct', 'p90_error_pct'):
                if new[stat] is None or new[stat] > min(old[stat], POLICY[stat][METRICS[metric]]):
                    reasons.append(stat)
        if not any(r['v2']['rank_mae_301'] < r['v1']['rank_mae_301'] for r in measured):
            reasons.append('no_rank_improvement')
        outcome[key] = sorted(set(reasons))
    return outcome
