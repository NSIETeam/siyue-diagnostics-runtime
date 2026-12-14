"""Run with python3 -B test_paper.py. No dependency on a server, PostgreSQL or a model."""
import json
import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
from io import BytesIO
from urllib.parse import urlencode

from site_fixture import app, marking, reading, sandbox


class Evidence(unittest.TestCase):
    def mark(self, student, **changes):
        mark = dict(verdict='right', got=3, confidence=.99, needsReview=False)
        return marking.normalize_mark(reading(answer=''), student, reading(), {**mark, **changes})

    def test_review_boundary_and_zero(self):
        self.assertFalse(self.mark(reading(confidence=.9), confidence=.9)['needsReview'])
        self.assertFalse(self.mark(reading(blank=True, answer=''), verdict='wrong', got=0)['needsReview'])
        for missing in [None, reading(uncertain=True), reading(confidence=.899)]:
            self.assertTrue(self.mark(missing)['needsReview'])
        for changed in [dict(confidence=.8999), dict(confidence=True), dict(needsReview=None),
                        dict(got=3.1), dict(got=False), dict(verdict='half')]:
            self.assertTrue(self.mark(reading(), **changed)['needsReview'])

    def test_contradictory_or_missing_evidence(self):
        for label, student, mark in [
            ('missing answer without blank evidence', reading(answer=''), {}),
            ('blank earned full marks', reading(answer='', blank=True), {}),
            ('blank and actual answer', reading(blank=True), {}),
            ('out of range confidence', reading(), dict(confidence=1.01)),
        ]:
            with self.subTest(label=label):
                result = self.mark(student, **mark)
                self.assertTrue(result['needsReview'], result)

    def test_extraction_zero_and_unclear_fields(self):
        client = object.__new__(marking.Client)
        with TemporaryDirectory() as tmp:
            image = Path(tmp) / 'page.png'
            image.write_bytes(b'fixture')
            for changes, review in [(dict(answer=0), False), (dict(answer=[]), True),
                                    (dict(blank='false'), True), (dict(answer=True), True),
                                    (dict(confidence=True), True), (dict(confidence=1.1), True)]:
                with self.subTest(changes=changes):
                    data = {'pages': [{'page': 1, 'items': [reading(**changes)]}]}
                    with patch.object(client, 'ask', return_value=data):
                        row, = client.read_pages('student', [(1, image)])
                    if not review:
                        self.assertEqual(row['answer'], '0')
                    self.assertEqual(self.mark(row)['needsReview'], review)

    def test_mark_requires_gradable_points_and_evidence(self):
        for changes in [dict(full=0), dict(full=201), dict(full=3.333), dict(prompt=' ')]:
            result = marking.normalize_mark(reading(**changes), reading(), reading(),
                                            dict(got=3, verdict='right', confidence=1, needsReview=False))
            self.assertTrue(result['needsReview'])
        for got in [.333, 10**400, -1, float('nan')]:
            result = self.mark(reading(), got=got, verdict='half')
            self.assertTrue(result['needsReview'])
            self.assertIsNone(result['got'])
        for key in [reading(blank=True), reading(answer='  '), None]:
            result = marking.normalize_mark(reading(), reading(), key,
                                            dict(got=3, verdict='right', confidence=1, needsReview=False))
            self.assertTrue(result['needsReview'])

    def test_continuation_conflict_cannot_be_graded(self):
        row = marking.merge_pages([reading(full=3), reading(full=5, page=2)])['1']
        self.assertTrue(row['uncertain'])
        self.assertIsNone(row['full'])


class Paper(unittest.TestCase):
    def setUp(self):
        context = sandbox()
        context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)
        self.pid = self.call('start', subject='math', student='qa', name='合成学生', title='试卷甲')['id']

    def call(self, action, body=None, *, code=200, method=None, **params):
        path = action if action.startswith('s/') else 'api/paper/' + action
        if action != 'start' and not path.startswith('s/'):
            params['id'] = self.pid
        method = method or ('GET' if action in ('get', 'list', 'file') or path.startswith('s/') else 'POST')
        raw = body if isinstance(body, bytes) else json.dumps(body or {}).encode()
        env = dict(PATH_INFO=app.BASE + path, QUERY_STRING=urlencode(params), REQUEST_METHOD=method,
                   CONTENT_TYPE='image/png' if isinstance(body, bytes) else 'application/json',
                   CONTENT_LENGTH=str(len(raw)), HTTP_SEC_FETCH_SITE='same-origin', HTTP_ORIGIN=app.ORIGIN)
        env['wsgi.input'] = BytesIO(raw)
        response = []
        data = b''.join(app.application(env, lambda s, h: response.extend([int(s.split()[0]), dict(h)])))
        status, headers = response
        self.assertIn(status, code if isinstance(code, tuple) else (code,), (action, data[:120]))
        self.assertIn('no-store', headers['Cache-Control'])
        if data and headers['Content-Type'].startswith('application/json'):
            return json.loads(data)
        return data

    def test_bad_save_is_atomic(self):
        valid = dict(n='1', full=3, got=2.5, verdict='half')
        self.call('save', {'verdicts': [valid, dict(n='2', verdict='right', full=4)]})
        before = self.call('get')
        self.assertEqual((before['score'], before['total']), (6.5, 7))
        for invalid in [dict(n='1'), dict(verdict='unknown'), dict(needsReview=True),
                        dict(full=0), dict(full=201), dict(got=-.01), dict(got=3.01),
                        dict(avg=4), dict(avg=1.111), dict(got=10**400), dict(got=True), dict(full=False), dict(got=float('nan')), dict(full=float('inf'))]:
            with self.subTest(invalid=invalid):
                self.call('save', {'verdicts': [valid, {**valid, 'n': '2', **invalid}]}, code=400)
                self.assertEqual(self.call('get'), before)

    def test_no_empty_or_contradictory_final_grade(self):
        for verdicts in [[], [dict(n='1', full=4, got=3, verdict='right')],
                         [dict(n='1', full=4, got=4, verdict='half')],
                         [dict(n='1', full=4, got=1, verdict='wrong')]]:
            with self.subTest(verdicts=verdicts):
                self.call('save', {'verdicts': verdicts}, code=400)
                self.assertEqual(self.call('get')['status'], 'draft')

    def test_explicitly_unknown_is_not_a_legacy_default(self):
        row = dict(n='1', full=4, got=4, verdict='right')
        for missing in [dict(got=None), dict(full=None, got=None), dict(needsReview='true')]:
            with self.subTest(missing=missing):
                self.call('save', {'verdicts': [{**row, **missing}]}, code=400)
        self.call('save', {'verdicts': [dict(n='1', points=4, verdict='half')]})
        saved = self.call('get')
        self.assertEqual((saved['score'], saved['total']), (2, 4))

    def test_hundredths_and_legacy_half_round_per_row(self):
        rows = [dict(n=str(i), full=2, got=.333, verdict='half') for i in range(3)]
        self.call('save', {'verdicts': rows}, code=400)
        self.assertEqual(self.call('get')['verdicts'], [])
        rows = [dict(n=str(i), full=1.5, got=.33, verdict='half', avg=.75) for i in range(199)]
        rows.append(dict(n='legacy', points=1.15, verdict='half'))
        self.call('save', {'verdicts': rows})
        record = self.call('get')
        self.assertEqual(record['verdicts'][-1]['got'], .58)
        self.assertEqual((record['score'], record['total']), (66.25, 299.65))
        self.call('save', {'verdicts': rows + [dict(n='201', verdict='wrong')]}, code=400)
        self.assertEqual(self.call('get'), record)

    def scans(self):
        for role, count in [('original', 2), ('student', 2), ('answer', 1)]:
            for i in range(1, count + 1):
                self.call('page', f'{role}{i}'.encode(), role=role, page=i, ext='png')
        return next(app.PAPERS.glob('*/' + self.pid))

    def test_only_current_version_can_be_resumed(self):
        folder = self.scans()
        first = marking.run_sync(folder, {}, None)
        self.assertEqual(first['version'], marking.VERSION)
        for version in [None, 'paper-marking-v1']:
            obsolete = dict(first, items=[{'n': 'obsolete', 'needsReview': False}])
            if version:
                obsolete['version'] = version
            else:
                del obsolete['version']
            marking.write_json(folder / 'auto.json', obsolete)
            self.assertEqual(self.call('auto', method='GET'), {'status': 'idle'})
            current = marking.run_sync(folder, {}, None)
            self.assertNotEqual(first['id'], current['id'])
            self.assertEqual(current['items'], first['items'])
            self.assertEqual(self.call('auto', method='GET')['id'], current['id'])

    def test_unified_previous_rules_require_review(self):
        with patch.object(app, 'session_token', return_value='fixture'), patch.object(app, 'HTTPConnection') as http:
            response = http.return_value.getresponse.return_value
            response.status = 200
            for version in [None, 'paper-marking-v1', marking.VERSION]:
                data = dict(status='done', items=[dict(n='1', needsReview=False), dict(n='2', needsReview=True)])
                if version:
                    data['version'] = version
                response.read.return_value = json.dumps(data).encode()
                for method in ['GET', 'POST']:
                    code, raw, _ = app.unified_mark({}, self.pid, method, lambda *args: args)
                    self.assertEqual(code, 200)
                    self.assertEqual([i['needsReview'] for i in json.loads(raw)['items']],
                                     [version != marking.VERSION, True])

    def test_busy_paper_cannot_change_or_finalize(self):
        folder = self.scans()
        previous = marking.run_sync(folder, {}, None)
        with marking.edit_lock(folder):
            self.call('page', b'other', role='answer', page=1, ext='png', code=409)
            self.call('save', {'verdicts': [dict(n='1', verdict='right')]}, code=409)
            self.assertEqual(marking.start(folder, {}, None)['status'], 'running')
        self.assertEqual(self.call('get')['status'], 'draft')
        self.assertEqual(self.call('auto', method='GET'), previous)

    def test_stale_browser_cannot_finalize_edit_or_mark_a_replaced_scan(self):
        self.scans()
        first = self.call('get')['scanRevision']
        params = dict(role='student', page=1, ext='png', scanRevision=first)
        self.assertEqual(self.call('page', b'student1', **params)['scanRevision'], first)
        current = self.call('page', b'replacement', **params)['scanRevision']
        self.assertNotEqual(current, first)
        self.assertEqual(self.call('get')['scanRevision'], current)
        self.call('page', b'stale-upload', **params, code=409)
        for method in ['GET', 'POST']:
            self.call('auto', method=method, scanRevision=first, code=409)
        final = {'verdicts': [dict(n='1', verdict='right')]}
        self.call('save', final, scanRevision=first, code=409)
        self.assertEqual(self.call('get')['status'], 'draft')
        self.assertEqual(self.call('file', role='student', page=1), b'replacement')
        self.call('save', final, scanRevision=current)
        self.assertEqual(self.call('get')['status'], 'done')

    def test_saved_scans_cannot_be_replaced_under_a_shared_grade(self):
        self.scans()
        self.call('save', {'verdicts': [dict(n='1', verdict='wrong')]})
        link = self.call('share')['url'].removeprefix(app.BASE)
        old = self.call('get')
        for role in marking.ROLES:
            same = f'{role}1'.encode()
            self.call('page', same, role=role, page=1, ext='png')
            self.call('page', b'other', role=role, page=1, ext='png', code=409)
            self.call('page', b'extra', role=role, page=3, ext='png', code=409)
            self.assertEqual(self.call(link + '/file', role=role, page=1), same)
        self.assertEqual(self.call('get'), old)

    def test_replace_image_does_not_restore_old_result(self):
        folder = self.scans()
        previous = marking.run_sync(folder, {}, None)
        self.assertEqual(previous['status'], 'done')
        self.assertEqual(self.call('auto', method='GET')['id'], previous['id'])
        self.call('page', b'student1', role='student', page=1, ext='png')
        self.assertEqual(self.call('auto', method='GET')['id'], previous['id'])
        self.call('page', b'replacement', role='student', page=1, ext='png')
        new = self.call('auto', method='GET')
        self.assertNotEqual(new['status'], 'done', 'GET auto returns the grade of the replaced scan')
        self.assertNotIn('items', new)
        retry = marking.run_sync(folder, {}, None)
        self.assertEqual(retry['status'], 'done')
        self.assertNotEqual(retry['fingerprint'], previous['fingerprint'])
        self.assertNotEqual(retry['id'], previous['id'])

    def test_saved_report_share_revoke_and_delete(self):
        self.call('page', b'page-1', role='original', page=1, ext='png')
        self.call('save', {'verdicts': [dict(n='1', full=3, got=0, verdict='wrong')]})
        report = {'meta': {'exam': '合成月考'}, 'practice': [], 'wrongs': []}
        self.call('report', report)
        link = self.call('share')['url'].removeprefix(app.BASE)
        data = self.call(link + '/data')
        self.assertEqual((data['score'], data['total'], data['report']), (0, 3, report))
        self.assertEqual(self.call(link + '/file', role='original', page=1), b'page-1')
        self.assertNotIn(b'workspace-nav', self.call(link))
        self.call('unshare')
        for suffix in ['', '/data', '/file']:
            self.call(link + suffix, role='original', page=1, code=404)
        self.call('delete', code=204)
        self.call('get', code=404)
        self.assertEqual(self.call('list'), [])
        self.assertEqual(list(app.PAPERS.glob('*/' + self.pid)), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
