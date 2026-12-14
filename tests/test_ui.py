"""Exercise the public paper UI on loopback with synthetic pages; no private assets."""
import os
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from socketserver import ThreadingMixIn
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from wsgiref.simple_server import make_server, WSGIRequestHandler, WSGIServer

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from site_fixture import app, sandbox, SyntheticModel, marking


class LoopbackServer(ThreadingMixIn, WSGIServer):
    # Speculatively opened WebKit sockets must not block later requests on a
    # single-threaded WSGI server. Join all handlers before removing the database.
    request_queue_size = 32

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(5)
        return sock, addr


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def public_app(env, start):
    # Replace only omitted shared navigation, styling, vendor libraries and the
    # catalog. The paper/report code, WSGI endpoints and storage are real.
    path = env['PATH_INFO']
    if path == '/diagnostics/data/topics.json':
        return app.result(start, 200, '[]', 'application/json')
    if path.startswith(('/diagnostics/assets/', '/miniapp/shared/')):
        if path.endswith('.svg'):
            return app.result(start, 200, '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml')
        return app.result(start, 200, '', 'text/css' if path.endswith('.css') else 'text/javascript')
    return app.application(env, start)


def synthetic_pages(folder):
    for role, count in [('original', 2), ('student', 2), ('answer', 1)]:
        for page in range(1, count + 1):
            Image.new('RGB', (64, 64), (255, page * 100, len(role))).save(folder / f'{role}-{page}.png')


@contextmanager
def site(serve, generate):
    with sandbox() as temp, make_server('127.0.0.1', 0, serve, server_class=LoopbackServer, handler_class=Quiet) as server:
        generate(temp)
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': .05}, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', temp
        finally:
            server.shutdown()
            thread.join()


def choose_files(page, fixtures):
    page.goto('/diagnostics/v2/paper.html')
    page.locator('#paper-title').fill('严格验收 · 合成卷')
    page.locator('#go-review').click()
    expect(page.locator('#status')).to_contain_text('还缺')
    for role, count in [('original', 2), ('student', 2), ('answer', 1)]:
        drop = page.locator(f'.drop[data-role={role}]')
        files = [fixtures / f'{role}-{i}.png' for i in range(1, count + 1)]
        drop.locator('input').set_input_files(files)
        expect(drop.locator('.drop-count')).to_have_text(f'{count} 页')


def upload(page, fixtures):
    choose_files(page, fixtures)
    page.locator('#go-review').click()
    expect(page.locator('#pane-review')).to_be_visible()
    image = page.locator('#page-image')
    expect(image).to_be_visible()
    image.evaluate('img => img.decode()')
    if not image.evaluate('img => img.naturalWidth > 0'):
        raise AssertionError('Uploaded image did not decode')
    expect(page.locator('#page-label')).to_have_text('1 / 2')


def manual_item(page, fixtures):
    upload(page, fixtures)
    page.locator('#add-no').fill('1')
    page.locator('#add-item').click()
    return page.locator('.item[data-number="1"]')


class PaperScenarios:
    serve = staticmethod(public_app)
    generate = staticmethod(synthetic_pages)

    def test_invalid_replacement_never_uploads_old_student(self):
        page = self.page
        choose_files(page, self.fixtures)
        drop = page.locator('.drop[data-role=student]')
        drop.locator('input').set_input_files({'name': 'new.png', 'mimeType': 'image/png', 'buffer': b'not a png'})
        expect(page.locator('#status')).to_contain_text('读不出来')
        uploads = []
        page.on('request', lambda req: uploads.append(req.url) if '/api/paper/page?' in req.url else None)
        page.locator('#go-review').click()
        page.locator('#pane-review:visible, #status.is-bad').first.wait_for()
        self.assertEqual(len(uploads), 0, 'replacement failed but previous scans were still uploaded')
        expect(page.locator('#pane-compose')).to_be_visible()
        expect(page.locator('#status')).to_contain_text('学生作答')
        expect(drop.locator('.drop-count')).to_have_text('未选择')
        drop.locator('input').set_input_files(self.fixtures / 'student-1.png')
        expect(drop.locator('.drop-count')).to_have_text('1 页')
        page.locator('#go-review').click()
        expect(page.locator('#pane-review')).to_be_visible()
        page.locator('[data-view=student]').click()
        expect(page.locator('#page-label')).to_have_text('1 / 1')

    def test_partial_replacement_and_explicit_clear(self):
        page = self.page
        choose_files(page, self.fixtures)
        original = page.locator('.drop[data-role=original]')
        original.locator('input').set_input_files([
            {'name': 'one.png', 'mimeType': 'image/png', 'buffer': (self.fixtures / 'original-1.png').read_bytes()},
            {'name': 'two.png', 'mimeType': 'image/png', 'buffer': b'broken'},
        ])
        expect(page.locator('#status')).to_contain_text('读不出来')
        expect(original.locator('.drop-count')).to_have_text('未选择')
        page.locator('.drop[data-role=answer] input').set_input_files([])
        page.locator('#go-review').click()
        expect(page.locator('#status')).to_contain_text('还缺：原卷、标准答案')
        expect(page.locator('.drop[data-role=student] .drop-count')).to_have_text('2 页')
        expect(page.locator('#pane-review')).not_to_be_visible()

    def test_replaced_scan_rejects_stale_review_and_reload_recovers(self):
        page = self.page
        manual_item(page, self.fixtures)
        pid = parse_qs(urlsplit(page.url).query)['record'][0]
        changed = page.request.post('/diagnostics/api/paper/page?id=' + pid + '&role=student&page=1&ext=png',
                                    data=(self.fixtures / 'student-2.png').read_bytes(),
                                    headers={'Content-Type': 'image/png'})
        self.assertEqual(changed.status, 200)
        self.expected_conflict = True
        with page.expect_response(lambda res: '/api/paper/save?' in res.url) as response:
            page.locator('#save').click()
        self.assertEqual(response.value.status, 409)
        self.expected_conflict = False
        expect(page.locator('#save-status')).to_contain_text('卷面已变化')
        expect(page.locator('#pane-report')).not_to_be_visible()
        page.reload()
        expect(page.locator('#pane-review')).to_be_visible()
        expect(page.locator('#judge-list .item')).to_have_count(0)
        page.locator('#add-no').fill('1')
        page.locator('#add-item').click()
        page.locator('#save').click()
        expect(page.locator('#pane-report')).to_be_visible()

    def test_batch_full_preserves_manual_score_and_blocks_bad_precision(self):
        page = self.page
        row = manual_item(page, self.fixtures)
        inputs = row.locator('.item-head .i-num input')
        inputs.last.fill('2.25')
        page.locator('#def-full').fill('2.25')
        page.locator('#apply-all').click()
        expect(row.locator('.verdict .is-on')).to_have_attribute('data-v', 'right')
        page.locator('#def-full').fill('3.5')
        page.locator('#apply-all').click()
        expect(inputs.last).to_have_value('2.25')
        expect(row.locator('.verdict .is-on')).to_have_attribute('data-v', 'half')
        inputs.last.fill('0.333')
        page.locator('#save').click()
        expect(page.locator('#save-status')).to_contain_text('两位小数')
        inputs.first.fill('1.15')
        row.locator('[data-v=half]').click()
        expect(inputs.last).to_have_value('0.58')
        page.locator('#save').click()
        expect(page.locator('.score-big')).to_contain_text('0.58 / 1.15')

    def test_cannot_confirm_contradictory_model_mark(self):
        page = self.page
        upload(page, self.fixtures)
        original = SyntheticModel.ask
        def contradictory(client, instruction, content):
            data = original(client, instruction, content)
            if instruction == marking.MARK:
                next(row for row in data['items'] if row['n'] == '1')['got'] = 2
            return data
        with patch.object(SyntheticModel, 'ask', contradictory):
            page.locator('#auto-judge').click()
            expect(page.locator('#judge-hint')).to_contain_text('自动判题完成')
        row = page.locator('.item[data-number="1"]')
        row.locator('.model-evidence button').click()
        expect(row).to_have_attribute('data-needs-review', 'true')
        expect(page.locator('#save-status')).to_contain_text('判定')
        row.locator('.item-head .i-num input').last.fill('2')
        expect(row.locator('.verdict .is-on')).to_have_attribute('data-v', 'half')
        row.locator('.model-evidence button').click()
        expect(row).to_have_attribute('data-needs-review', 'false')

    def test_change_full_after_manual_score(self):
        page = self.page
        row = manual_item(page, self.fixtures)
        row.locator('[data-v=right]').click()
        inputs = row.locator('.item-head .i-num input')
        inputs.first.fill('3')
        inputs.last.fill('3')
        inputs.first.fill('4')
        expect(row.locator('.verdict .is-on')).to_have_attribute('data-v', 'half')
        page.locator('#save').click()
        expect(page.locator('.score-big')).to_contain_text('3 / 4')
        expect(page.locator('#report-body')).to_contain_text('对 0，半对 1，错 0')
        page.locator('.report-cta a').click()
        page.locator('[data-role-btn=parent]').click()
        expect(page.locator('.rp-parent')).to_contain_text('共 1 题 · 1 分')

    def test_report_tables_fit_responsive_layout(self):
        page = self.page
        row = manual_item(page, self.fixtures)
        row.locator('.item-head .i-num input').first.fill('4')
        row.locator('[data-v=wrong]').click()
        page.locator('#save').click()
        page.locator('.report-cta a').click()
        expect(page.locator('.rp-teacher')).to_be_visible()
        # The public checkout lacks the campus theme. Model a late global table
        # rule there, but exercise the actual theme in the full-site suite.
        if self.serve is public_app:
            page.add_style_tag(content='body :is(table th,table td,.generic td){padding:10px 12px}')
        for role in ['teacher', 'parent']:
            page.locator(f'[data-role-btn={role}]').click()
            tables = page.locator(f'.rp-{role} table')
            expect(tables.first).to_be_visible()
            for width in [320, 360, 390, 414, 480, 700, 701, 768, 960, 961, 1024, 1366]:
                page.set_viewport_size({'width': width, 'height': 844})
                # A page-level overflow:hidden would only hide the last column.
                overflow = tables.evaluate_all("""tables => Math.max(
                    document.documentElement.scrollWidth - innerWidth,
                    ...tables.map(t => {
                        const box = t.parentElement;
                        const style = getComputedStyle(box);
                        const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
                        return Math.max(t.scrollWidth, t.getBoundingClientRect().width) - room;
                    }))""")
                self.assertLessEqual(overflow, 1, (self.engine, role, width, overflow))
            page.set_viewport_size(self.viewport)

    def test_fractional_points_match_all_reports(self):
        page = self.page
        row = manual_item(page, self.fixtures)
        inputs = row.locator('.item-head .i-num input')
        inputs.first.fill('1.5')
        row.locator('[data-v=half]').click()
        suggested = inputs.last.input_value()
        inputs.last.fill('0.75')
        page.locator('#save').click()
        expect(page.locator('.score-big')).to_contain_text('0.75 / 1.5')
        page.locator('.report-cta a').click()
        teacher = page.locator('.rp-teacher .kpi.hi .v').first.inner_text()
        page.locator('[data-role-btn=parent]').click()
        parent = page.locator('.rp-parent .kpi.hi .v').inner_text()
        page.locator('[data-role-btn=student]').click()
        student = page.locator('.rp-student .pr .s').inner_text()
        self.assertEqual((suggested, teacher, parent, student), ('0.75', '0.75/1.5', '0.75/1.5', '丢 0.75 分'))


class BrowserCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = getattr(driver, cls.engine).launch()
        cls.addClassCleanup(cls.browser.close)
        print(cls.engine, cls.browser.version, cls.viewport, flush=True)

    def setUp(self):
        ctx = site(self.serve, self.generate)
        self.base, self.fixtures = ctx.__enter__()
        self.addCleanup(ctx.__exit__, None, None, None)
        context = self.browser.new_context(base_url=self.base, viewport=self.viewport, service_workers='block')
        self.addCleanup(context.close)
        context.set_default_timeout(6000)
        self.errors = []
        def route_request(route):
            if route.request.url.startswith((self.base + '/', 'blob:' + self.base + '/')):
                route.continue_()
            else:
                self.errors.append('non-local request: ' + route.request.url)
                route.abort()
        context.route('**/*', route_request)
        context.on('weberror', lambda error: self.errors.append(str(error.error)))
        self.revoked = None
        self.expected_conflict = False
        def check_response(response):
            if response.status < 400 or (response.status == 404 and response.url == self.revoked):
                return
            if self.expected_conflict and response.status == 409 and '/api/paper/save?' in response.url:
                return
            self.errors.append((response.status, urlsplit(response.url).path))
        context.on('response', check_response)
        self.page = context.new_page()

    def tearDown(self):
        if os.getenv('DIAG_TEST_SCREENSHOTS'):
            folder = Path(os.environ['DIAG_TEST_SCREENSHOTS'])
            folder.mkdir(parents=True, exist_ok=True)
            self.page.screenshot(path=folder / (self.id().split('.', 1)[1] + '.png'))
        self.assertEqual(self.errors, [])


class Desktop(PaperScenarios, BrowserCase):
    engine = 'chromium'
    viewport = {'width': 1366, 'height': 900}


class Narrow(PaperScenarios, BrowserCase):
    engine = 'webkit'
    viewport = {'width': 390, 'height': 844}


if __name__ == '__main__':
    unittest.main(verbosity=2)
