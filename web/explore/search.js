/* 图谱顶栏搜索复用导航链接、图谱数据，以及详情页的册次名称。 */
(function () {
  'use strict';

  const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  var EN_BOOK = {
    10: ['必修一', '必修一 · 必修第一册'],
    11: ['必修二', '必修二 · 必修第二册'],
    12: ['必修三', '必修三 · 必修第三册'],
    13: ['选必一', '选必一 · 选择性必修第一册'],
    14: ['选必二', '选必二 · 选择性必修第二册'],
    15: ['选必三', '选必三 · 选择性必修第三册'],
    16: ['选必四', '选必四 · 选择性必修第四册']
  };
  // 化学沿用数学式分册：12 是选必一，不是英语/物理的必修三。
  var CHEM_BOOK = {
    10: ['必修一', '必修一 · 必修第一册'],
    11: ['必修二', '必修二 · 必修第二册'],
    12: ['选必一', '选必一 · 选择性必修第一册'],
    13: ['选必二', '选必二 · 选择性必修第二册'],
    14: ['选必三', '选必三 · 选择性必修第三册']
  };
  // 化学、历史、地理、生物按册编号：12 是选必一，不是英语/物理的必修三。
  var SENIOR_BOOK_TITLE = {
    history: {
      10: ['必修一', '必修一 · 中外历史纲要（上）'], 11: ['必修二', '必修二 · 中外历史纲要（下）'],
      12: ['选必一', '选必一 · 选择性必修第一册 国家制度与社会治理'], 13: ['选必二', '选必二 · 选择性必修第二册 经济与社会生活'],
      14: ['选必三', '选必三 · 选择性必修第三册 文化交流与传播']
    },
    geography: {
      10: ['必修一', '必修一 · 必修第一册'], 11: ['必修二', '必修二 · 必修第二册'],
      12: ['选必一', '选必一 · 选择性必修第一册 自然地理基础'], 13: ['选必二', '选必二 · 选择性必修第二册 区域发展'],
      14: ['选必三', '选必三 · 选择性必修第三册 资源、环境与国家安全']
    },
    biology: {
      10: ['必修一', '必修一 · 必修1 分子与细胞'], 11: ['必修二', '必修二 · 必修2 遗传与进化'],
      12: ['选必一', '选必一 · 选择性必修1 稳态与调节'], 13: ['选必二', '选必二 · 选择性必修2 生物与环境'],
      14: ['选必三', '选必三 · 选择性必修3 生物技术与工程']
    }
  };
  function seniorBook(grade, subjectKey) {
    if (subjectKey === 'chemistry') return CHEM_BOOK[grade];
    return (SENIOR_BOOK_TITLE[subjectKey] || {})[grade];
  }
  var ZH_BOOK = {
    10: ['必修上', '必修上'],
    11: ['必修下', '必修下'],
    12: ['选必上', '选必上'],
    13: ['选必中', '选必中'],
    14: ['选必下', '选必下']
  };
  function gradeWord(grade, subject) {
    if (subject === 'chinese' && ZH_BOOK[grade]) return ZH_BOOK[grade][0];
    var book = seniorBook(grade, subject);
    if (book) return book[0];
    if ((subject === 'english' || subject === 'physics') && EN_BOOK[grade]) return EN_BOOK[grade][0];
    if (grade === 10) return '高一';
    if (grade === 11) return '高二';
    if (grade === 12) return '选必一';
    if (grade === 13) return '选必二';
    if (grade === 14) return '选必三';
    return CN[grade] + '年级';
  }
  function gradeLabel(topic) {
    var key = topic.subject || 'math';
    if (key === 'chinese' && ZH_BOOK[topic.grade]) return ZH_BOOK[topic.grade][1];
    var book = seniorBook(topic.grade, key);
    if (book) return book[1];
    if ((key === 'english' || key === 'physics') && EN_BOOK[topic.grade]) return EN_BOOK[topic.grade][1];
    if (topic.grade === 10) return '高一 · 必修第一册';
    if (topic.grade === 11) return '高二 · 必修第二册';
    if (topic.grade === 12) return '选必一 · 选择性必修第一册';
    if (topic.grade === 13) return '选必二 · 选择性必修第二册';
    if (topic.grade === 14) return '选必三 · 选择性必修第三册';
    if (topic.semester === '全') return CN[topic.grade] + '年级全一册';
    return CN[topic.grade] + '年级' + topic.semester + '册';
  }
  const nav = window.SiteNav;
  const bank = window.SiyueQuestionSearch;
  const form = document.getElementById('atlas-search');
  const input = document.getElementById('atlas-search-input');
  const box = document.getElementById('atlas-results');
  const subjectLinks = Array.from(document.querySelectorAll('#atlas-menu .subject-link'));
  const subjectNames = new Map(subjectLinks.map(link => [link.dataset.subject, link.textContent.trim()]));
  const subjectKeys = new Map([...subjectNames].map(([key, label]) => [label, key]));
  subjectKeys.set('道德与法治', 'morality');
  let topicIndex = [];
  let byId = new Map();
  let selectTopic;
  let catalogRequest;
  let catalogReady = false;
  let request = 0;
  let results = [];
  let active = -1;
  let composing = false;
  let enterWhenReady = false;

  function normalize(value) {
    return String(value || '').replace(/²/g, '^2').replace(/³/g, '^3').normalize('NFKC').toLowerCase().trim();
  }
  function setTopics(topics, aliases, subject, select) {
    if (select) selectTopic = select;
    catalogReady = true;
    topicIndex = topics.map(topic => {
      const key = topic.subject || 'math';
      const label = subjectNames.get(key);
      const grade = gradeLabel(topic);
      const stage = topic.grade <= 6 ? '小学' : topic.grade <= 9 ? '初中' : '高中';
      return {
        kind: 'topic', title: topic.name, name: normalize(topic.name), id: topic.id, subject: key, grade,
        detail: [label, grade, topic.chapter].filter(Boolean).join(' · '),
        keywords: normalize([topic.name, topic.id, key, label, stage, grade, topic.grade + '年级',
          topic.chapter, topic.domain].join(' '))
      };
    });
    byId = new Map(topicIndex.map(topic => [topic.id, topic]));
    for (const [id, alias] of Object.entries(aliases)) {
      if (!alias.targets?.length) continue;
      topicIndex.push({kind: 'topic', title: alias.name || id, name: normalize(alias.name || id),
        id, subject: 'math', detail: '数学 · 旧编号', keywords: normalize([alias.name, id, '数学'].join(' '))});
    }
    bank.setTopics(topics);
    if (nav.isGraph && !box.hidden && document.activeElement === input) render();
  }
  function loadCatalog() {
    if (catalogReady || nav.isGraph) return Promise.resolve();
    if (!catalogRequest) {
      const file = async name => {
        const response = await fetch(new URL('data/' + name, nav.base));
        if (!response.ok) throw new Error('知识点加载失败');
        return response.json();
      };
      catalogRequest = Promise.all([file('topics.json'), file('id-aliases.json')])
        .then(([topics, aliases]) => setTopics(topics, aliases.aliases || {}))
        .catch(error => { catalogRequest = null; throw error; });
    }
    return catalogRequest;
  }
  function parseQuery(value) {
    let query = normalize(value);
    const scopes = {题目: 'question', 知识点: 'topic', 快捷操作: 'action'};
    const scope = query.match(/^(题目|知识点|快捷操作)(?:\s+|:\s*|$)/);
    if (scope) query = query.slice(scope[0].length).trim();
    let subject;
    let term = query;
    for (const [label, key] of subjectKeys) {
      if (query.startsWith(label)) {
        subject = key;
        term = query.slice(label.length).trim();
        break;
      }
    }
    return {query, term, subject, mode: scope ? scopes[scope[1]] : ''};
  }
  function topicMatches({query, term, subject}) {
    const words = term.split(/\s+/).filter(Boolean);
    const hits = [];
    for (const t of topicIndex) {
      const literal = query && t.keywords.includes(query);
      if (!literal && ((subject && t.subject !== subject) || !words.every(w => t.keywords.includes(w)))) continue;
      const nameTerm = literal && t.name.includes(query) ? query : term;
      const rank = t.id === query || t.name === nameTerm ? 0 : t.name.startsWith(nameTerm) ? 1 : t.name.includes(nameTerm) ? 2 : 3;
      hits.push({t, rank: rank * 2 + Number(t.subject !== nav.subject)});
    }
    hits.sort((a, b) => a.rank - b.rank);
    return hits.map(hit => hit.t);
  }
  function actionMatches({query}) {
    const actions = window.SiyueSearchActions.discover(query).map(action => ({
      kind: 'action', id: action.id, title: action.label, href: action.href, target: action.target,
      node: action.node, exact: action.exact
    }));
    if (query) for (const link of subjectLinks) {
      const key = link.dataset.subject;
      if (subjectKeys.get(query) === key || key === query) {
        actions.unshift({kind: 'action', id: key, title: link.textContent, detail: '切换学科', exact: true, href: link.href});
      }
    }
    return actions;
  }
  function topicURL(id, subject) {
    const url = nav.isGraph && subject === nav.subject ? new URL(location.href) : new URL('explore/', nav.base);
    if (subject !== 'math') url.searchParams.set('subject', subject);
    url.hash = id;
    return url.href;
  }
  function questionResult(q) {
    const topic = byId.get(q.topicId);
    const subject = topic?.subject || bank.subjectOf(q.topicId);
    return {kind: 'question', id: q.id, question: q, subject, title: q.prompt,
      detail: [subjectNames.get(subject), topic?.grade, topic?.title].filter(Boolean).join(' · ')};
  }
  function close() {
    enterWhenReady = false;
    request++;
    active = -1;
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function draw(actions, topics, questions, status, parsed) {
    const selected = results[active];
    const groups = [
      ['快捷操作', actions, actions[0]?.exact ? 0 : 3],
      ['知识点', topics.slice(0, parsed.mode ? 16 : 6), topics[0]?.id === parsed.term || topics[0]?.name === parsed.term ? 0 : 2],
      ['题目', questions, questions[0]?.id === parsed.term || normalize(questions[0]?.title) === parsed.query ? 0 : 4]
    ];
    groups.sort((a, b) => a[2] - b[2]);
    results = [];
    active = -1;
    input.removeAttribute('aria-activedescendant');
    const fragment = document.createDocumentFragment();
    for (const [label, rows] of groups) {
      if (!rows.length) continue;
      const group = document.createElement('div');
      group.className = 'atlas-group';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      const heading = document.createElement('div');
      heading.className = 'atlas-group-title';
      heading.setAttribute('aria-hidden', 'true');
      heading.textContent = label;
      group.append(heading);
      rows.forEach(row => {
        const href = row.kind === 'topic' ? topicURL(row.id, row.subject) : row.href;
        const option = document.createElement(href ? 'a' : 'button');
        if (href) option.href = href;
        else option.type = 'button';
        if (row.target) { option.target = row.target; option.rel = 'noopener noreferrer'; }
        const index = results.length;
        results.push(row);
        option.className = 'atlas-result';
        option.id = 'atlas-result-' + index;
        option.dataset.index = index;
        option.dataset.kind = row.kind;
        option.setAttribute('role', 'option');
        option.tabIndex = -1;
        const isActive = selected?.kind === row.kind && selected.id === row.id;
        option.setAttribute('aria-selected', String(isActive));
        if (isActive) { active = index; input.setAttribute('aria-activedescendant', option.id); }
        const title = document.createElement('strong');
        title.textContent = row.title;
        if (row.kind === 'question') window.SiyueQuestionMath?.render(title);
        option.append(title);
        if (row.detail) {
          const detail = document.createElement('small');
          detail.textContent = row.detail;
          option.append(detail);
        }
        group.append(option);
      });
      fragment.append(group);
    }
    if (status || !results.length) {
      const text = document.createElement('div');
      text.className = 'atlas-empty';
      text.setAttribute('role', 'status');
      text.textContent = status || '没有找到匹配内容';
      fragment.append(text);
    }
    box.replaceChildren(fragment);
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  async function render() {
    if (!input.value.trim()) { close(); return; }
    const turn = ++request;
    const parsed = parseQuery(input.value);
    const wants = kind => !parsed.mode || parsed.mode === kind;
    const actions = wants('action') ? actionMatches(parsed) : [];
    if (window.SiyueBankBrowse && wants('question') && parsed.term) {
      actions.push({kind:'action', id:'merged-bank', title:'在联合题库查找「'+parsed.term+'」',
        detail:'学情诊断、思跃共享题库和校区教材', run:() => window.SiyueBankBrowse.open(parsed.term, parsed.subject || nav.subject || 'math')});
    }
    const examPrefix = parsed.term.match(/^(济南中考|全国高考|中考|高考|真题)[：:\s]*(.*)$/);
    if (wants('question') && examPrefix) {
      const [, label, term] = examPrefix;
      const url = new URL('v2/', nav.base);
      url.searchParams.set('exam', term.trim());
      if (label.endsWith('中考')) url.searchParams.set('examType', 'jinan');
      if (label.endsWith('高考')) url.searchParams.set('examType', 'gaokao');
      if (parsed.subject) url.searchParams.set('examSubject', parsed.subject);
      actions.unshift({kind:'action', id:'exam-lookup', title:term ? '查真题「'+term.trim()+'」' : '打开'+label+'题库',
        detail:label.endsWith('中考') ? '济南中考原卷索引' : label.endsWith('高考') ? '全国高考原卷索引' : '中高考原卷索引',
        href:url.href, exact:true});
    }
    let hits = wants('topic') || wants('question') ? topicMatches(parsed) : [];
    const topics = () => wants('topic') ? hits : [];
    const needsBank = wants('question') && Boolean(parsed.term || parsed.subject || parsed.mode);
    const needsCatalog = !catalogReady && !nav.isGraph && (wants('topic') || wants('question'));
    draw(actions, topics(), [], needsBank || needsCatalog ? '正在搜索…' : '', parsed);
    if (!needsBank && !needsCatalog) return;
    let issue = '';
    // 并行读取两份数据。目录提供知识点名称、学科和题目归属关系。
    const [catalog, loaded] = await Promise.allSettled([
      needsCatalog ? loadCatalog() : undefined, needsBank ? bank.load() : undefined
    ]);
    if (turn !== request) return;
    if (catalog.status === 'rejected') issue = '知识点暂时无法加载';
    if (needsCatalog) hits = topicMatches(parsed);
    let questions = [];
    if (loaded.status === 'rejected') issue = [issue, '题库暂时无法加载'].filter(Boolean).join('，');
    else if (needsBank) {
      const topicIds = new Set(hits.map(t => t.id));
      const found = await bank.search(parsed.term, {subject: parsed.subject, fullQuery: parsed.query, preferredSubject: nav.subject, topicIds, limit: 12});
      questions = found.map(questionResult);
    }
    if (turn !== request) return;
    draw(actions, topics(), questions, issue, parsed);
    if (enterWhenReady) {
      enterWhenReady = false;
      box.querySelector('[role=option]')?.click();
    }
  }
  input.addEventListener('input', event => {
    if (!composing && !event.isComposing) { enterWhenReady = false; active = -1; render(); }
  });
  input.addEventListener('compositionstart', () => { composing = true; enterWhenReady = false; request++; });
  input.addEventListener('compositionend', () => { composing = false; active = -1; render(); });
  input.addEventListener('focus', render);
  input.addEventListener('click', () => { if (box.hidden) render(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (composing || box.hidden) return;
    const option = box.querySelectorAll('[role=option]')[Math.max(0, active)];
    if (option) option.click();
    else enterWhenReady = true;
  });
  input.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key === 'Tab') { close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (box.hidden) render();
    const options = box.querySelectorAll('[role=option]');
    if (!options.length) return;
    if (active >= 0) options[active].setAttribute('aria-selected', 'false');
    const forward = event.key === 'ArrowDown';
    active = active < 0 ? (forward ? 0 : options.length - 1) : (active + (forward ? 1 : -1) + options.length) % options.length;
    const option = options[active];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({block: 'nearest'});
  });
  box.addEventListener('click', event => {
    const option = event.target.closest('[data-index]');
    if (!option || event.button !== 0 || (option.href && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey))) return;
    const result = results[Number(option.dataset.index)];
    close();
    if (result.kind === 'question') {
      const q = result.question;
      window.AtlasQuestionPreview.open(q, {
        description: [subjectNames.get(result.subject), byId.get(q.topicId)?.grade, q.type === 'sample' ? '样题' : q.id].filter(Boolean).join(' · '),
        topicName: byId.get(q.topicId)?.title, topicHref: topicURL(q.topicId, result.subject),
        onClose: followingLink => {
          if (followingLink) { input.value = ''; close(); return; }
          input.focus({preventScroll: true});
          if (box.hidden) render();
        }
      });
      return;
    }
    input.value = '';
    if (result.run) { result.run(); return; }
    if (result.kind === 'topic' && selectTopic && result.subject === nav.subject) {
      event.preventDefault();
      selectTopic(result.id);
    } else if (result.node && !result.href) {
      result.node.click();
      input.focus({preventScroll: true});
    }
  });
  function closeOutside(event) { if (!form.contains(event.target)) close(); }
  document.addEventListener('click', closeOutside);
  document.addEventListener('focusin', closeOutside);
  window.AtlasSearch = { setTopics, gradeLabel, gradeWord };
})();
