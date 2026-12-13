(function (win) {
  'use strict';

  const subjects = {math:'数学', chinese:'语文', english:'英语', physics:'物理', chemistry:'化学',
    biology:'生物', history:'历史', geography:'地理'};
  const exams = {jinan:'济南中考', gaokao:'全国高考'};
  const percent = new Intl.NumberFormat('zh-CN', {style:'percent', maximumFractionDigits:2});
  const pageSize = 12;

  function normalize(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase()
      .replace(/(?:iii|三|3)卷/g, 'iii卷')
      .replace(/(?:ii|二|2)卷/g, 'ii卷')
      .replace(/(?:i|一|1)卷/g, 'i卷');
  }

  function tokenize(query) {
    return normalize(query)
      .replace(/第\s*(\d+)\s*题|第\s*(\d+)(?=\s|$)|(\d+)\s*(?:题|号)/g,
        (_, numbered, prefix, suffix) => ' #' + Number(numbered || prefix || suffix) + ' ')
      .split(/[\s,，、;；]+/).filter(Boolean);
  }

  function matches(row, tokens, subject, exam, getTopic) {
    if ((subject && row.paper.subject !== subject) || (exam && row.exam !== exam)) return false;
    const terms = [row.paper.label, row.paper.series, row.paper.year, row.paper.year + '年',
      subjects[row.paper.subject], exams[row.exam], row.kind, row.number];
    for (const id of row.topics) terms.push(id, getTopic(id)?.name);
    return tokens.every(token => /^#?\d{1,3}$/.test(token)
      ? row.number === token.replace(/^#/, '')
      : terms.some(term => normalize(term).includes(token)));
  }

  function add(tag, value, cls) {
    const el = document.createElement(tag);
    if (value) el.textContent = value;
    if (cls) el.className = cls;
    return el;
  }

  function button(label, onClick) {
    const el = add('button', label);
    el.type = 'button';
    el.addEventListener('click', onClick);
    return el;
  }

  function link(label, href) {
    const el = add('a', label);
    el.href = href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return el;
  }

  function card(row, getTopic) {
    const article = add('article', '', 'bank-item');
    const {paper, number, points, kind, topics, source} = row;
    const paperName = paper.label.includes(String(paper.year)) ? paper.label : paper.year + '年 · ' + paper.label;
    article.append(
      add('h3', paperName + ' · 第 ' + number + ' 题'),
      add('small', [exams[row.exam], subjects[paper.subject], kind, '原卷索引'].filter(Boolean).join(' · ')),
      add('p', '整题 ' + points + ' 分 / 全卷 ' + paper.total + ' 分 · 占全卷 ' + percent.format(points / paper.total))
    );
    const knowledge = add('div', '', 'bank-actions exam-knowledge');
    for (const id of topics) {
      const topic = getTopic(id);
      if (!topic) continue;
      const query = new URLSearchParams({subject:paper.subject});
      knowledge.append(link(topic.name, 'explore/?' + query + '#' + encodeURIComponent(id)));
    }
    const sources = add('div', '', 'bank-actions');
    const host = new URL(source.url).hostname;
    sources.append(link((source.label === '查看来源' ? '打开原卷出处' : source.label) + ' · ' + host, source.url));
    article.append(knowledge, sources);
    return article;
  }

  let dialog;
  let turn = 0;
  function open(query = '', subject = '', exam = '') {
    if (!dialog) setup();
    const {q, examSubject, examType} = dialog.querySelector('form').elements;
    q.value = query.slice(0, q.maxLength);
    examSubject.value = Object.hasOwn(subjects, subject) ? subject : '';
    examType.value = Object.hasOwn(exams, exam) ? exam : '';
    if (!dialog.open) dialog.showModal();
    run(1);
  }

  function setup() {
    dialog = add('dialog', '', 'bank-dialog exam-lookup');
    dialog.setAttribute('aria-labelledby', 'exam-lookup-title');
    dialog.innerHTML = '<div class="bank-shell"><header><h2 id="exam-lookup-title">中高考真题</h2><button type="button" class="bank-close" aria-label="关闭真题检索">×</button></header>' +
      '<div class="bank-actions bank-switch"></div><form class="bank-query"><label>考试<select name="examType"><option value="">全部考试</option></select></label>' +
      '<label>学科<select name="examSubject"><option value="">全部学科</option></select></label>' +
      '<label class="bank-keyword">关键词<input type="search" name="q" maxlength="120" placeholder="如 相反数 2022 第1题"></label>' +
      '<div class="exam-actions"><button type="submit">搜索</button><button type="reset">清空</button></div></form>' +
      '<p class="exam-note">题干见原卷出处。试卷和题目以已收录的样本为准，分值按整题计算。</p>' +
      '<div class="bank-status" role="status"></div><div class="bank-results"></div>';
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    for (const [id, name] of Object.entries(subjects)) form.elements.examSubject.add(new Option(name, id));
    for (const [id, name] of Object.entries(exams)) form.elements.examType.add(new Option(name, id));
    dialog.querySelector('.bank-switch').append(button('搜索练习题', () => {
      dialog.close();
      win.SiyueBankBrowse.open('', form.elements.examSubject.value || 'math');
    }));
    form.addEventListener('submit', event => {event.preventDefault(); run(1, true);});
    form.addEventListener('reset', () => queueMicrotask(() => run(1)));
    form.addEventListener('change', event => {
      if (event.target.tagName === 'SELECT') run(1);
    });
    dialog.querySelector('.bank-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {turn++;});
  }

  async function run(page, audit = false) {
    const {q, examSubject, examType} = dialog.querySelector('form').elements;
    const status = dialog.querySelector('.bank-status');
    const results = dialog.querySelector('.bank-results');
    const current = ++turn;
    const subject = examSubject.value, exam = examType.value;
    const tokens = tokenize(q.value);
    const getTopic = win.SiyueBank.getTopic;
    status.textContent = '正在读取真题索引…';
    results.replaceChildren();
    try {
      const data = await win.SiyueExamEvidence.examRows('./');
      if (current !== turn || !dialog.open) return;
      if (data.unavailable && !data.rows.length) throw new Error('未能读取真题资料');
      const hits = data.rows.filter(row => matches(row, tokens, subject, exam, getTopic));
      if (audit) win.SiyuePlatform?.event('bank_searched', {subject, count:hits.length});
      const totalPages = Math.ceil(hits.length / pageSize);
      const count = hits.length ? '共 ' + hits.length + ' 道 · 第 ' + page + ' / ' + totalPages + ' 页'
        : '没有匹配的真题索引。';
      status.textContent = (data.unavailable ? '部分资料暂时无法读取。' : '') + count;
      results.append(...hits.slice((page - 1) * pageSize, page * pageSize).map(row => card(row, getTopic)));
      if (totalPages > 1) {
        const nav = add('div', '', 'bank-page');
        const selectPage = target => {dialog.scrollTop = 0; status.focus(); run(target);};
        status.tabIndex = -1;
        const prev = button('上一页', () => selectPage(page - 1));
        const next = button('下一页', () => selectPage(page + 1));
        prev.disabled = page === 1;
        next.disabled = page === totalPages;
        nav.append(prev, add('span', page + ' / ' + totalPages), next);
        results.append(nav);
      }
    } catch {
      if (current === turn) status.textContent = '暂时无法读取真题索引，请重新搜索。';
    }
  }

  win.SiyueExamLookup = {open};
  if (typeof module === 'object' && module.exports) module.exports = {tokenize, matches};
})(typeof window === 'undefined' ? {} : window);
