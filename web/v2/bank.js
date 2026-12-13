(function (win) {
  'use strict';
  const api = new URL('../api/bank/search', document.currentScript.src);
  const subjects = {math:'数学', chinese:'语文', english:'英语', physics:'物理', chemistry:'化学', biology:'生物',
    history:'历史', geography:'地理', science:'科学', morality:'道德与法治'};
  const pages = new Map();
  let topics = new Map();
  function setCatalog(rows) { topics = new Map(rows.map(t => [t.id, t])); }
  function subjectKey(subject) {
    return Object.hasOwn(subjects, subject) ? subject : Object.keys(subjects).find(k => subjects[k] === subject) || 'math';
  }
  function stageOf(grade) { return grade <= 6 ? '小学' : grade <= 9 ? '初中' : '高中'; }

  async function upstream(term, options) {
    const key = win.SiyuePlatform?.userKey();
    if (!key) throw new Error('校区题库需要工作台登录');
    const url = new URL(api);
    const {subject, stage, page, point, exclude} = options;
    url.searchParams.set('subject', subjects[subjectKey(subject)]);
    if (stage) url.searchParams.set('stage', stage);
    if (term) url.searchParams.set('q', term);
    if (page) url.searchParams.set('page', page);
    if (point) url.searchParams.set('point', point);
    for (const id of exclude || []) url.searchParams.append('exclude', id);
    const ctrl = new AbortController();
    const timeout = win.setTimeout(() => ctrl.abort(), point ? 5200 : 16000);
    try {
      const res = await fetch(url, {credentials:'same-origin', cache:'no-store', signal:ctrl.signal,
        headers:{'X-Diagnostics-User':key, Accept:'application/json'}});
      if (!res.ok) throw new Error('校区题库暂时无法读取');
      return await res.json();
    } finally { win.clearTimeout(timeout); }
  }
  function fromLocal(q) {
    const topic = topics.get(q.topicId);
    return {id:q.id, sourceKey:'diagnostic', sourceLabel:'学情诊断题库', sourceRef:q.id,
      originalQuestion:q, stem:q.prompt, subject:subjects[topic?.subject || win.SiyueQuestionSearch.subjectOf(q.topicId)],
      grade:topic?.grade, pointId:q.topicId, pointName:topic?.name || '', options:(q.choices||[]).map(c=>c.text),
      kind:q.type === 'choice' ? 'choice' : q.type === 'numeric' || q.type === 'text' ? 'fill' : 'reference',
      answer:q.answer, analysis:q.explanation, autoGrade:q.type !== 'self' && q.type !== 'sample'};
  }
  async function localSearch(term, key, stage, page) {
    const normalized = win.SiyueQuestionSearch.normalize(term);
    const allowed = new Set(), matches = new Set();
    for (const t of topics.values()) {
      if ((t.subject || 'math') !== key || (stage && stageOf(t.grade) !== stage)) continue;
      allowed.add(t.id);
      if (normalized && (t.name.includes(normalized) || t.id === normalized)) matches.add(t.id);
    }
    const end = page * 12;
    const rows = await win.SiyueQuestionSearch.search(term, {subject:key, topicIds:matches,
      allowedTopics:topics.size ? allowed : undefined, limit:end+1});
    return {items:rows.slice(end-12,end).map(fromLocal), hasMore:rows.length>end};
  }
  async function searchAll(term, options = {}) {
    const key = subjectKey(options.subject), stage = options.stage || '', page = options.page || 1;
    const cursor = JSON.stringify([win.SiyuePlatform?.userKey(), term, key, stage]);
    if (page === 1) { pages.clear(); pages.set(cursor, new Map([[1,[]]])); }
    const history = pages.get(cursor);
    const exclude = history?.get(page) || [];
    const [diagnostic, external] = await Promise.allSettled([
      localSearch(term, key, stage, page), upstream(term,{subject:key,stage,page,exclude})
    ]);
    const local = diagnostic.value || {items:[], hasMore:false};
    const remote = external.value || {items:[],sources:{platform:{status:'unavailable'},materials:{status:'unavailable'}}};
    const next = new Set(exclude);
    for (const q of remote.items) if (q.sourceKey === 'platform') next.add(q.id.slice('platform:'.length));
    if (next.size <= 100) history?.set(page + 1,[...next]);
    return {items:local.items.concat(remote.items), sources:{...remote.sources,
      diagnostic:{status:diagnostic.status === 'fulfilled' ? 'ok' : 'unavailable',hasMore:local.hasMore}}};
  }
  function toQuestion(q) {
    return {id:q.quizId, topicId:q.pointId, prompt:q.stem, type:q.kind === 'choice' ? 'choice' : 'numeric',
      choices:q.options.map((text,i)=>({key:'ABCDEFGH'[i],text})), answer:q.answer, explanation:q.analysis,
      difficulty:'standard', sourceKey:q.sourceKey, sourceRef:q.sourceRef, sourceLabel:q.sourceLabel, sourceUrl:q.sourceUrl};
  }
  async function forTopics(ids, subject) {
    if (!win.SiyuePlatform?.userKey() || !ids.length) return [];
    // Include the beginning, middle and end of a large selection without delaying a class for dozens of reads.
    const probes = [...new Set([ids[0],ids[Math.floor(ids.length/2)],ids[ids.length-1]])];
    const result = await Promise.allSettled(probes.map(point => upstream('', {subject,point})));
    const seen = new Set(), questions = [];
    for (const group of result) for (const item of group.value?.items || []) {
      if (!item.autoGrade || !ids.includes(item.pointId) || seen.has(item.id) || !['fill','choice'].includes(item.kind)) continue;
      seen.add(item.id); questions.push(toQuestion(item));
    }
    return questions;
  }
  win.SiyueBank = {setCatalog, searchAll, forTopics, getTopic: id => topics.get(id)};
})(window);
