/* 机构现场诊断的题量、分批续测与报告统计。作答判定和先修追溯由 DiagEngine 提供。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../diagnose/engine.js'));
  else root.WizardSession = factory(root.DiagEngine);
})(typeof window === 'undefined' ? globalThis : window, function (engine) {
  'use strict';

  const confirm = 2;
  const quotaKeys = ['10', '20', '30', 'full'];

  function plan(count, quota) {
    if (!quotaKeys.includes(quota)) quota = '20';
    const need = count ? Math.max(6, count * confirm + 2) : 0;
    const limit = quota === 'full' ? need : Math.min(Number(quota), need);
    const slots = Math.min(count, Math.floor(limit / confirm));
    return { quota, need, limit, slots, limitReached: slots < count, minutes: Math.round(limit * 0.7) };
  }

  function sample(ids, slots) {
    if (slots >= ids.length) return ids.slice();
    if (slots === 1) return [ids[Math.floor((ids.length - 1) / 2)]];
    return Array.from({ length: slots }, function (_, index) {
      return ids[Math.round(index * (ids.length - 1) / (slots - 1))];
    });
  }

  // 创建新批次时保留历史证据。出题栈从本批目标开始，错题再由引擎压入先修点。
  function begin(graph, orderedIds, options) {
    const prior = options.prior;
    const ids = Array.from(new Set(orderedIds)).filter(id => engine.isTestable(graph, id));
    if (!ids.length) throw new Error('所选范围目前没有可用的诊断题。');
    const batchPlan = plan(ids.length, options.quota);
    const roundTargets = sample(ids, batchPlan.slots);
    const previousTargets = prior ? prior.targets || prior.session.targets || [] : [];
    const pool = prior ? Array.from(new Set((prior.pool || previousTargets).concat(ids))) : ids;
    const targets = Array.from(new Set(previousTargets.concat(roundTargets)));
    const previous = prior && prior.session;
    const before = previous ? previous.answers.length : 0;
    const session = engine.createSession(graph, targets, {
      limit: before + batchPlan.limit, confirm,
      seed: previous ? previous.seed : options.seed,
      avoid: options.avoid || []
    });
    const batch = new Set(roundTargets);
    session.stack = session.stack.filter(id => batch.has(id));
    if (previous) {
      session.answers = previous.answers.slice();
      session.attempts = Object.assign({}, previous.attempts);
      session.status = Object.assign({}, previous.status);
      for (const id of targets) {
        // A skip can leave an engine verdict but insufficient direct evidence.
        // Reopen only the selected pending targets; retain their previous qids.
        if (session.status[id]?.src === 'inferred' ||
            (batch.has(id) && evidence(previous, id).kind === 'unconfirmed')) delete session.status[id];
      }
    }
    const assigned = new Set(targets);
    const rest = pool.filter(id => !assigned.has(id) && !(session.attempts[id] || []).length);
    return { session, pool, targets, roundTargets, rest, plan: batchPlan, before };
  }

  function next(graph, round) {
    const s = round.session;
    const remaining = s.limit - s.answers.length;
    if (remaining <= 0) return null;
    // 留足题数让本批每个可测目标至少出现一次，其余题数用于确认与回溯。
    const unseen = round.roundTargets.filter(id => !s.attempts[id]?.length);
    if (unseen.length && remaining <= unseen.length) {
      return engine.nextItem(graph, Object.assign({}, s, { stack: unseen }));
    }
    // A previously exhausted point can be pushed back as a prerequisite.
    // It must not hide later, answerable targets on the stack.
    const stack = s.stack.filter(id => !s.attempts[id]?.length || s.status[id] ||
      engine.pickQuestion(graph, s, id, s.attempts[id].length + 1));
    return engine.nextItem(graph, Object.assign({}, s, {stack}));
  }

  function answer(graph, round, result, extra) {
    const id = round.current.topicId;
    const s = engine.applyAnswer(graph, round.session, id, result, extra);
    if (s === round.session) return s;
    // The general engine treats a skip as a failure. In the on-site wizard it
    // consumes a question, but is not evidence of a wrong answer. Do not start
    // a prerequisite trace based only on skips or a single actual mistake.
    const attempts = s.attempts[id];
    if (s.status[id] && attempts.some(a => a.result === 'skip')) {
      const wrong = attempts.filter(a => a.result === 'wrong').length;
      const correct = attempts.filter(a => a.result === 'correct').length;
      if (wrong < 2) {
        s.stack = round.session.stack.filter(topic => topic !== id);
        if (wrong && correct) s.status[id] = {s: 'shaky', src: 'direct'};
        else if (correct >= confirm) s.status[id] = {s: 'mastered', src: 'direct'};
        else delete s.status[id]; // pending or skipped; resume only on request
      }
    }
    // 本轮及历次明确指定的目标，以及已经作答的先修点，均只能用直接证据定性。
    for (const id of round.targets.concat(Object.keys(s.attempts))) {
      if (s.status[id]?.src === 'inferred') delete s.status[id];
    }
    return s;
  }

  function evidence(session, id) {
    const attempts = session.attempts[id] || [];
    const status = session.status[id];
    let kind = 'unknown';
    if (attempts.length) {
      const wrong = attempts.filter(a => a.result === 'wrong').length;
      const correct = attempts.filter(a => a.result === 'correct').length;
      const skipped = attempts.some(a => a.result === 'skip');
      if (!wrong && !correct) kind = 'skipped';
      else if (status?.src !== 'direct' || (skipped && (
        status.s === 'weak' && wrong < 2 ||
        status.s === 'shaky' && (!wrong || !correct) ||
        status.s === 'mastered' && correct < 2
      ))) kind = 'unconfirmed';
      else kind = status.s;
    } else if (status && status.src === 'inferred') kind = 'inferred';
    return { kind, count: attempts.length };
  }

  function coverage(round) {
    const selected = new Set(round.pool);
    const targets = new Set(round.targets);
    const direct = round.pool.filter(id => round.session.attempts[id]?.length);
    const unanswered = round.pool.filter(id => !round.session.attempts[id]?.length);
    const pending = direct.filter(id => evidence(round.session, id).kind === 'unconfirmed');
    return {
      direct, pending,
      unasked: unanswered.filter(id => targets.has(id)),
      rest: unanswered.filter(id => !targets.has(id)),
      prerequisites: Object.keys(round.session.attempts).filter(id => !selected.has(id))
    };
  }

  function weakRoots(graph, confirmedWeak) {
    const weak = new Set(confirmedWeak);
    return confirmedWeak.filter(id => !(graph.prereqs[id] || []).some(pre => weak.has(pre.id)));
  }

  function historyKey(saved) {
    return 'wizard|' + (saved.runId || [saved.subject, saved.ts, saved.session.seed || ''].join('|'));
  }

  function historyRecord(saved, graph) {
    const session = saved.session;
    const targets = saved.targets || session.targets;
    const pool = saved.pool || [...new Set(targets.concat(saved.rest || []))];
    const seen = coverage({session, targets, pool});
    const buckets = {weak: [], shaky: [], mastered: [], skipped: [], unconfirmed: []};
    for (const id of seen.direct.concat(seen.prerequisites)) {
      const bucket = buckets[evidence(session, id).kind];
      if (bucket) bucket.push(id);
    }
    const counts = Object.fromEntries(Object.entries(buckets).map(([key, ids]) => [key, ids.length]));
    counts.untested = pool.length - seen.direct.length;
    return {key: historyKey(saved), subject: saved.subject, label: saved.line, mode: session.mode || 'target',
      grade: saved.grade, semester: saved.semester, skipped:buckets.skipped, unconfirmed:buckets.unconfirmed,
      items: session.answers.map(a => ({qid:a.qid, topicId:a.id, result:a.result})),
      asked: session.answers.length, savedAt: new Date(saved.ts).toISOString(), counts,
      roots: weakRoots(graph, buckets.weak), weak: buckets.weak, shaky: buckets.shaky, mastered: buckets.mastered,
      targets: targets.length > 6 ? null : targets};
  }

  return { plan, begin, next, answer, evidence, coverage, weakRoots, historyKey, historyRecord };
});
