"""Offline contracts for the TOP 300 shadow model."""
import math
import unittest

import monthly_v2 as model
import monthly_v2_calibration as calibration
from monthly_v2_validation import assess, evaluate, observations


class WorldForecast(unittest.TestCase):
    def test_market_mass_and_unmapped_game_survive_different_chart_depths(self):
        charts = {'ios_us_free': {'times': ['12'], 'ranks': [['1']]},
                  'aos_in_free': {'times': ['12'], 'ranks': [['new.game', 'other']]}}
        weights = {('US', 'ios'): 10, ('IN', 'aos'): 90}
        score = model.world_day({'lists': charts}, set(charts), weights, {'ios': 1, 'aos': 1}, {'ios:1': 'old'})
        self.assertEqual(score, {'old': 10, 'aos:new.game': 60, 'aos:other': 30})

    def test_incomplete_chart_is_not_a_zero_sales_day(self):
        self.assertIsNone(model.world_day({'lists': {}}, {'aos_in_free'}, {}, {}, {}))

    def test_launch_and_event_project_only_remaining_days(self):
        days = {'2026-11-01': {'event': 10}, '2026-11-02': {'event': 10},
                '2026-11-03': {'event': 310, 'new': 30}, '2026-11-04': {'future': 1e9}}
        forecast = model.project(days, '2026-11', 3, {'event': 10})
        self.assertEqual(forecast, {'event': 20, 'new': 28})

    def test_stale_global_window_cannot_emit_a_forecast(self):
        with self.assertRaises(ValueError):
            model.project({'2026-11-01': {'game': 10}}, '2026-11', 7, {})

    def test_each_band_maps_to_its_own_prior_levels(self):
        scores = {i: 1000-i for i in range(1, 301)}
        amounts = {i: (310-i)**2 for i in scores}
        knots = model.fit_bands(scores, amounts)
        forecast = model.predict(scores, knots, {}, {}, 1, {}, 7)
        for rank in (1, 20, 50, 100, 200, 300):
            self.assertAlmostEqual(forecast[rank], amounts[rank])
        self.assertGreater(forecast[100], forecast[101])

    def test_article_unavailable_until_publication_and_net_converted_once(self):
        row = {'ids': ' '.join(map(str, range(100))), 'millions': {'1': 7}, 'tail': {}}
        ref = observations(row, str, 1e6/.7, '2026-11-16')
        prior = {'1': 5e6}
        self.assertEqual(model.prior_correction(ref, prior, '2026-11-14'), {})
        self.assertAlmostEqual(model.prior_correction(ref, prior, '2026-11-21')['1'], 2)


class TailCalibration(unittest.TestCase):
    def test_fit_excludes_held_out_aliases_and_next_month_movements(self):
        leaders = [str(i) for i in range(20)]
        chart = {'ids': ' '.join(leaders + ['b', 'a', 'alias', 'trusted'])}
        history = {'charts': {'2026-09': {'revenue': chart}}, 'tail': {'2026-09': {'revenue': {'103': 'late'}}}}
        levels = {**dict.fromkeys(leaders, 300), 'a': 100, 'b': 50, 'held': 25, 'trusted': 12, 'late': 10}
        rows = [{'family': n, 'page_estimate': value, 'page_source': 'model' if n == 'trusted' else 'rank_curve'}
                for n, value in levels.items()]
        page = {'month': '2026-09', 'as_of': '2026-10-08', 'rows': rows}
        shares = {**dict.fromkeys(levels, 1), 'a': .5}
        curve = calibration.fit(history, 'revenue', {'2026-09': page}, lambda n: 'held' if n == 'alias' else n,
                                {'held'}, shares)
        self.assertEqual(curve['families'], ['a', 'b'])
        self.assertAlmostEqual(curve['slope'], 2)
        self.assertAlmostEqual(curve['intercept'], math.log(2))
        with self.assertRaises(ValueError):
            calibration.fit(history, 'revenue', {'2026-10': {**page, 'month': '2026-10'}}, str, set(), shares)

    def test_only_correct_the_local_half_within_observed_shares(self):
        original = {'local': 5, 'trusted': 6, 'outside': 7, 'unknown': 8}
        curve = {'log_share_range': [-1, 0], 'slope': 1, 'intercept': math.log(8)}
        result = calibration.recalibrate(original, {'local', 'outside', 'unknown'},
                                         {'local': .5, 'trusted': .5, 'outside': .01}, curve)
        self.assertAlmostEqual(result['local'], 10)
        self.assertEqual(original['local'], 5)
        self.assertEqual([result[n] for n in ('trusted', 'outside', 'unknown')], [6, 7, 8])

    def test_rank_only_keeps_levels_and_floors_are_not_point_labels(self):
        data = {'truth': {'b': (1, 8)}, 'points': {'b': 8}, 'approximate': {}, 'strict': {},
                'floors': {'a': 4, 'missing': 1}, 'tail_floors': {}, 'midcore': ['c', 'd']}
        result = calibration.compare(data, {'a': 6, 'b': 4, 'c': 1, 'd': 2}, {'a': 4, 'b': 8, 'c': 3, 'd': 2})
        self.assertEqual(result['points']['median_error_pct'], {'v2': 50, 'rank_only': 25, 'calibrated': 0})
        self.assertEqual(result['chart_floors']['paired'], 1)
        self.assertEqual(result['chart_floors']['violations'], {'v2': 0, 'rank_only': 1, 'calibrated': 1})
        self.assertEqual(result['midcore']['correct_order'], {'v2': 0, 'calibrated': 1})

    def test_segment_floor_never_replaces_the_global_position(self):
        month = '2026-10'
        chart = {'ids': ' '.join(map(str, range(100))), 'millions': {},
                 'tail': {'144': 'a', '150': 'duplicate', '180': 'priced'}}
        source = {month: {'published_on': '2026-11-16', 'chart': 'global', 'downloads': chart}}
        history = {'extra_amounts': [{'month': month, 'download_millions': {'priced': 3}}],
                   'floor_millions': {month: {'source': 'global', 'downloads': {'1': 5}}}}
        midcore = {month: {'downloads': {'ids': '0 duplicate a duplicate priced separate',
                                        'floor_millions': {'1': 5, '2': 2, '4': 1}}}}
        ref = calibration.verification_data(source, history, midcore, month, 'downloads', str, 1e6)
        self.assertEqual(ref['truth']['a'], (144, None))
        self.assertEqual(ref['tail_floors'], {'a': 2e6})
        self.assertEqual(ref['midcore'], ['separate'])


class ExternalValidation(unittest.TestCase):
    def test_separate_ranks_cannot_share_one_game(self):
        row = {'ids': ' '.join(map(str, range(100))), 'millions': {}, 'tail': {}}
        with self.assertRaises(ValueError):
            observations(row, lambda key: 'same' if key in ('1', '8') else key, 1, '2026-11-16')

    def test_missing_and_partial_ranks_do_not_inflate_precision(self):
        truth = {str(i): (i, None) for i in range(1, 101)}
        truth['rare'] = (116, None)
        current = {f: 400-r for f, (r, _) in truth.items()}
        old = {f: v for f, v in current.items() if f != '1'}
        result = evaluate(truth, old, current)
        self.assertEqual(result['1-20']['v1']['top_hits'], 19)
        self.assertEqual(result['1-20']['v2']['top_hits'], 20)
        self.assertEqual(result['1-20']['v1']['missing_top300'], 1)
        self.assertEqual(result['1-20']['v1']['rank_mae_301'], 15.95)
        self.assertIsNone(result['101-200']['v2']['top_hits'])
        self.assertIsNone(result['201-300']['v2']['rank_mae_301'])
        blocked = assess('downloads', {'2026-11': result})
        self.assertIn('partial_chart', blocked['101-200'])
        self.assertIn('insufficient_history', blocked['1-20'])

    def test_one_regressing_month_blocks_replacement(self):
        truth = {str(i): (i, 301-i) for i in range(1, 301)}
        exact = {str(i): 301-i for i in range(1, 301)}
        worse = {**exact, '1': 299, '2': 300}
        good = evaluate(truth, worse, exact)
        bad = evaluate(truth, exact, worse)
        months = {'2026-10': good, '2026-11': good, '2026-12': good}
        self.assertFalse(assess('downloads', months)['1-20'])
        months['2026-12'] = bad
        self.assertIn('rank_regression', assess('downloads', months)['1-20'])


if __name__ == '__main__':
    unittest.main()
