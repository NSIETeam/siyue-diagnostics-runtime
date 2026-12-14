// Synthetic topics and question identifiers only; no catalog, browser or npm needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const E = require('../web/diagnose/engine.js');
const W = require('../web/assets/wizard-session.js');
const topics = ['A', 'B'].map(id => ({id}));
const questions = topics.flatMap(({id}) => Array.from({length: 4}, (_, i) => ({
  topicId: id, id: `${id}_q${i + 1}`, type: 'blank', prompt: '1+1', answer: '2'
})));
const graph = E.buildGraph(topics, [{topicId: 'B', prerequisiteId: 'A', strength: 'hard'}], questions);
const opts = {quota: '10', seed: 'test'};

function respond(round, result) {
  const current = W.next(graph, round);
  assert.ok(current, 'follow-up returned no question');
  const qid = current.question.id;
  assert.equal(current.topicId, 'B');
  assert.ok(!round.session.answers.some(a => a.qid === qid), `duplicate question ${qid}`);
  return {...round, session: W.answer(graph, {...round, current}, result, {pin: true, qid})};
}

for (const [first, second, last, kind] of [
  ['skip', 'correct', 'correct', 'mastered'], ['correct', 'skip', 'correct', 'mastered'],
  ['skip', 'wrong', 'correct', 'shaky'], ['wrong', 'skip', 'correct', 'shaky'],
  ['skip', 'correct', 'wrong', 'shaky'], ['wrong', 'skip', 'wrong', 'weak'],
  ['skip', 'wrong', 'wrong', 'weak'], ['wrong', 'skip', 'skip', 'unconfirmed']
]) {
  test(`${first} → ${second} → resume → ${last}: ${kind}`, () => {
    const prior = [first, second].reduce(respond, W.begin(graph, ['B'], opts));
    if (first === 'correct') {
      // Here the engine would ordinarily continue on B. Simulate the batch
      // running out of quota at the second answer, before the next question.
      assert.equal(W.next(graph, prior).topicId, 'B');
      prior.session.limit = prior.session.answers.length;
    }
    assert.equal(W.next(graph, prior), null, 'a skip must not trigger prerequisite questions');
    assert.deepEqual(W.coverage(prior).pending, ['B']);
    const saved = JSON.stringify(prior.session);
    const round = respond(W.begin(graph, ['B'], {...opts, prior}), last);
    assert.equal(JSON.stringify(prior.session), saved);
    assert.deepEqual(round.session.answers.slice(0, 2), prior.session.answers);
    assert.equal(W.evidence(round.session, 'B').kind, kind);
    assert.equal(W.next(graph, round)?.topicId, kind === 'weak' ? 'A' : undefined);
    const history = W.historyRecord({...round, runId: 'synthetic', ts: 1}, graph);
    assert.deepEqual(history[kind], ['B']);
    assert.equal(history.asked, 3);
  });
}

test('reopen old pending status without dropping attempts or reopening unrelated targets', () => {
  const prior = ['wrong', 'skip'].reduce(respond, W.begin(graph, ['B'], opts));
  prior.session.status.B = {s: 'weak', src: 'direct'}; // serialized by an older wizard
  prior.session.status.A = {s: 'mastered', src: 'direct'};
  const round = W.begin(graph, W.coverage(prior).pending, {...opts, prior});
  assert.deepEqual(round.session.status, {A: prior.session.status.A});
  assert.equal(respond(round, 'correct').session.attempts.B.length, 3);
});

test('an exhausted prerequisite cannot hide a remaining target', () => {
  const round = W.begin(graph, ['B'], opts);
  round.session.stack.unshift('A');
  round.session.attempts.A = graph.bank.A.map(q => ({qid: q.id, result: 'skip'}));
  assert.equal(W.next(graph, round).topicId, 'B');
  assert.deepEqual(round.session.stack, ['A', 'B']);
});
