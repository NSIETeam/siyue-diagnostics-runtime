"""Only synthetic data. Exercise the real WSGI application, storage and marking worker."""
import os
import sys
import tempfile
from contextlib import contextmanager, ExitStack
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app
import paper_model as marking
import postgres


def reading(n='1', **changes):
    return {**dict(n=n, full=3, prompt='2 + 3', answer='5', type='填空', topic='加法',
                   confidence=.99, uncertain=False, blank=False, page=1), **changes}


class SyntheticModel(marking.Client):
    """Mock only model I/O: two original pages, reordered student pages, one answer page."""
    def __init__(self, *_):
        self.config = {'model': 'synthetic'}
        self.signature = 'synthetic-v1'
        self.calls = 0

    def ask(self, instruction, content):
        self.calls += 1
        if instruction == marking.MARK:
            return {'items': [dict(n=n, got=got, verdict=verdict, needsReview=False, confidence=.99)
                              for n, got, verdict in [('3', 5, 'right'), ('2', 0, 'wrong'),
                                                      ('4', 1, 'right'), ('1', 3, 'right')]]}
        roles = {
            '原卷': [(1, [1, 2]), (2, [3, 4])],
            '学生作答': [(1, [3, 4]), (2, [1, 2])],
            '标准答案': [(1, [1, 2, 3, 4])],
        }
        role = content[0]['text'].removeprefix('卷面角色为')
        def item(n):
            prompt, full, given, expected = [
                ('2 + 3', 3, '5', '5'), ('4 × 3', 4, '10', '12'),
                ('2x + 4 = 10', 5, 'x = 3', 'x = 3'), ('9 - 4', None, '5', '5')][n - 1]
            answer = {'原卷': '', '学生作答': given, '标准答案': expected}[role]
            return reading(str(n), full=full, prompt=prompt, answer=answer, topic='合成运算')
        return {'pages': [{'page': page, 'items': [item(n) for n in ns]} for page, ns in roles[role]]}


@contextmanager
def sandbox():
    with tempfile.TemporaryDirectory(prefix='diag-strict-') as name, ExitStack() as stack:
        temp = Path(name)
        stack.enter_context(patch.multiple(postgres, DSN=None, SQLITE_PATH=str(temp / 'qa.sqlite')))
        stack.enter_context(patch.multiple(app, DEV=True, DSN=None, ROOT=ROOT / 'web',
                                          MODEL=temp / 'unused', SHARED_MIMO=False,
                                          PAPERS=temp / 'papers', ANNOT=temp / 'annotations'))
        stack.enter_context(patch.dict(os.environ, DIAG_UNIFIED_MARKING='0', DIAG_ASSESSMENT_IMPORT='0'))
        stack.enter_context(patch.object(marking, 'Client', SyntheticModel))
        app.initialize()
        yield temp
