/* 学情诊断 · 五步向导
 * 科目 → 学期（册次）→ 教材版本 → 知识点 → 报告
 * 诊断计算全部复用 diagnose/engine.js，本文件只负责界面与流程。
 */
(function () {
  'use strict';
  var store = window.SiyueStorage || (typeof localStorage === 'undefined' ? null : localStorage);

  var E = window.DiagEngine;
  var W = window.WizardSession;
  var view = document.getElementById('view');
  var overlay = document.getElementById('overlay');
  var overlayText = document.getElementById('overlay-text');

  var CN = '一二三四五六七八九';
  var SEM_ORDER = { '上': 0, '下': 1, '全': 2 };
  var LS_LAST = 'kg:wizard:lastReport:v1';
  var LS_DRAFT = 'kg:wizard:inProgress:v1';
  var LS_QUOTA = 'kg:wizard:quota:v1';
  /* 现场检测的题量档位。题数是硬上限；「全测」按所选知识点算（每点 2 题）。 */
  var QUOTA_OPTS = [
    { key: '10', label: '10 题', note: '快速' },
    { key: '20', label: '20 题', note: '推荐' },
    { key: '30', label: '30 题', note: '详细' },
    { key: 'full', label: '全测', note: '' }
  ];

  // 学科入口用名称与范围说明区分。
  var SUBJECTS = [
    { key: 'math', name: '数学', desc: '一年级到高中选必三' },
    { key: 'chinese', name: '语文', desc: '一年级到高中选必下' },
    { key: 'english', name: '英语', desc: '三年级到高中选必四' },
    { key: 'physics', name: '物理', desc: '八年级到高中选必三' },
    { key: 'chemistry', name: '化学', desc: '九年级到高中选必三' },
    { key: 'biology', name: '生物', desc: '七年级到高中选必三' },
    { key: 'history', name: '历史', desc: '七年级到高中选必三' },
    { key: 'geography', name: '地理', desc: '七年级到高中选必三' },
    { key: 'science', name: '科学', desc: '一年级到六年级' },
    { key: 'morality', name: '道德与法治', desc: '一年级到九年级' }
  ];

  var EDITIONS = [
    { id: 'hujiao_math', subject: 'math' },
    { id: 'sujiao_math', subject: 'math' },
    { id: 'sd54_math', subject: 'math' },
    { id: 'yilin_english', subject: 'english' }
  ];

  var HS_BOOKS = {
    math: {
      10: ['必修一', '必修第一册'], 11: ['必修二', '必修第二册'],
      12: ['选必一', '选择性必修第一册'], 13: ['选必二', '选择性必修第二册'],
      14: ['选必三', '选择性必修第三册']
    },
    chinese: {
      10: ['必修上', '必修上册'], 11: ['必修下', '必修下册'], 12: ['选必上', '选择性必修上册'],
      13: ['选必中', '选择性必修中册'], 14: ['选必下', '选择性必修下册']
    },
    english: {
      10: ['必修一', '必修第一册'], 11: ['必修二', '必修第二册'], 12: ['必修三', '必修第三册'],
      13: ['选必一', '选择性必修第一册'], 14: ['选必二', '选择性必修第二册'],
      15: ['选必三', '选择性必修第三册'], 16: ['选必四', '选择性必修第四册']
    },
    physics: {
      10: ['必修一', '必修第一册'], 11: ['必修二', '必修第二册'], 12: ['必修三', '必修第三册'],
      13: ['选必一', '选择性必修第一册'], 14: ['选必二', '选择性必修第二册'],
      15: ['选必三', '选择性必修第三册']
    },
    _default: {
      10: ['必修一', '必修第一册'], 11: ['必修二', '必修第二册'], 12: ['选必一', '选择性必修第一册'],
      13: ['选必二', '选择性必修第二册'], 14: ['选必三', '选择性必修第三册']
    }
  };

  var STATUS = {
    mastered: { text: '已掌握', cls: 'mastered' },
    shaky: { text: '不稳', cls: 'shaky' },
    weak: { text: '薄弱', cls: 'weak' },
    unconfirmed: { text: '待确认', cls: 'shaky' },
    skipped: { text: '仅跳过', cls: 'skipped' },
    inferred: { text: '先修推断', cls: '' },
    unknown: { text: '未作答', cls: '' }
  };
  var DIFF = { basic: '基础题', standard: '提高题', challenge: '拓展题', advanced: '拓展题' };

  var state = {
    step: 1,
    subject: null,
    grade: null,
    semester: null,
    editionId: null,     // null = 本学科的基础教材
    selected: new Set(),
    quota: '20',         // 出题量档位：'10' | '20' | '30' | 'full'
    query: ''
  };

  var TOPICS = [];
  var BY_ID = Object.create(null);
  var BY_SUBJECT = Object.create(null);
  var MAPPINGS = Object.create(null);
  var RAW_DEPS = null;
  var RAW_Q = null;
  var baseQuestions = null, roundQuestions = [];
  var graph = null;
  var graphSubject = null;
  var quiz = null;
  var lastSaved = null;
  var draft = null;
  var progressMoved = false;
  var loadPromise = null;
  var starting = false;

  /* ------------------------------------------------------------ 题量换算 */

  function loadQuota() {
    try {
      var v = store.getItem(LS_QUOTA);
      if (v && (v === 'full' || ['10', '20', '30'].indexOf(v) >= 0)) return v;
    } catch (e) { /* 隐私模式 */ }
    return '20';
  }

  /* ------------------------------------------------------------ DOM 小工具 */

  function el(tag, attrs) {
    var node = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v == null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'style') node.setAttribute('style', v);
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (k === 'html') node.innerHTML = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }

  function add(node, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(node, x); }); return; }
    if (c.nodeType) { node.appendChild(c); return; }
    node.appendChild(document.createTextNode(String(c)));
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function subjectMeta(key) {
    for (var i = 0; i < SUBJECTS.length; i++) if (SUBJECTS[i].key === key) return SUBJECTS[i];
    return { key: key, name: key, desc: '' };
  }

  function fmtTime(ms) {
    var s = Math.round(ms / 1000);
    if (s < 60) return s + ' 秒';
    var m = Math.floor(s / 60);
    return m + ' 分 ' + (s % 60) + ' 秒';
  }

  function fmtAgo(ts) {
    var d = Date.now() - ts;
    if (d < 60e3) return '刚刚';
    if (d < 3600e3) return Math.round(d / 60e3) + ' 分钟前';
    if (d < 86400e3) return Math.round(d / 3600e3) + ' 小时前';
    return Math.round(d / 86400e3) + ' 天前';
  }

  /* ------------------------------------------------------------ 数据 */

  function fetchJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      return r.json();
    });
  }

  function boot() {
    var hash = (window.location?.hash || '').slice(1);
    try { hash = decodeURIComponent(hash); } catch (err) { hash = ''; }
    var aliases = hash ? fetchJSON('data/id-aliases.json').catch(function () { return null; }) : null;
    var tasks = [fetchJSON('data/topics.json'), aliases];
    EDITIONS.forEach(function (e) { tasks.push(fetchJSON('data/mappings/' + e.id + '.json').catch(function () { return null; })); });
    return Promise.all(tasks).then(function (res) {
      TOPICS = res[0].filter(function (t) { return !t.external; });
      window.SiyueBank?.setCatalog(TOPICS);
      TOPICS.forEach(function (t) {
        BY_ID[t.id] = t;
        var s = E.subjectOf(t);
        (BY_SUBJECT[s] || (BY_SUBJECT[s] = [])).push(t);
      });
      EDITIONS.forEach(function (e, i) {
        var map = res[i + 2];
        if (map) MAPPINGS[e.id] = map;
      });
      lastSaved = readLastReport();
      draft = readDraft();
      state.quota = loadQuota();
      // 旧首页的知识点书签直接打开图谱；保留原编号，让图谱解释历史别名。
      var aliasId = res[1]?.aliases?.[hash]?.targets?.[0];
      var linkedTopic = BY_ID[hash] || BY_ID[aliasId];
      if (linkedTopic) {
        var subject = E.subjectOf(linkedTopic);
        var path = subject === 'math' ? 'explore/' : 'explore/?subject=' + encodeURIComponent(subject);
        window.location.replace(path + '#' + encodeURIComponent(hash));
        return;
      }
      var param = new URLSearchParams(window.location?.search || '').get('subject');
      if (BY_SUBJECT[param]) {
        state.subject = param;
        state.step = 2;
      }
      render();
    });
  }

  function ensureQuestionData() {
    if (loadPromise) return loadPromise;
    loadOverlay('正在加载题库（约 14 MB），只加载这一次…');
    var questions = window.SiyueQuestionSearch ? window.SiyueQuestionSearch.load() : fetchJSON('data/questions.json');
    loadPromise = Promise.all([fetchJSON('data/dependencies.json'), questions])
      .then(function (res) {
        RAW_DEPS = res[0];
        baseQuestions = RAW_Q = res[1];
        hideOverlay();
      })
      .catch(function (err) {
        loadPromise = null;
        hideOverlay();
        throw err;
      });
    return loadPromise;
  }

  function buildGraph(subjectKey) {
    if (graph && graphSubject === subjectKey) return graph;
    var topics = BY_SUBJECT[subjectKey] || [];
    var allow = Object.create(null);
    topics.forEach(function (t) { allow[t.id] = true; });
    var deps = RAW_DEPS.filter(function (d) { return allow[d.topicId] && allow[d.prerequisiteId]; });
    var qs = RAW_Q.filter(function (q) { return allow[q.topicId]; });
    graph = E.buildGraph(topics, deps, qs);
    graphSubject = subjectKey;
    return graph;
  }

  function loadOverlay(text) {
    overlayText.textContent = text;
    overlay.hidden = false;
    view.inert = true;
  }
  function hideOverlay() {
    overlay.hidden = true;
    view.inert = false;
  }

  /* ------------------------------------------------------------ 册次 */

  function volumeOf(subjectKey, grade, semester) {
    if (grade <= 9) {
      var c = CN.charAt(grade - 1);
      var stage = grade <= 6 ? '小学' : '初中';
      if (semester === '全') return { short: c + '全', title: c + '年级全一册', stage: stage };
      return { short: c + semester, title: c + '年级' + semester + '册', stage: stage };
    }
    var books = HS_BOOKS[subjectKey] || HS_BOOKS._default;
    var b = books[grade] || HS_BOOKS._default[grade] || ['第' + grade + '册', '第' + grade + '册'];
    return { short: b[0], title: b[1], stage: '高中' };
  }

  function volumesFor(subjectKey) {
    var volumes = new Map();
    function include(grade, term, topicId) {
      var key = grade + '|' + term;
      if (!volumes.has(key)) volumes.set(key, Object.assign(volumeOf(subjectKey, grade, term), { grade: grade, semester: term, ids: new Set() }));
      volumes.get(key).ids.add(topicId);
    }
    (BY_SUBJECT[subjectKey] || []).forEach(function (t) { include(t.grade, t.semester, t.id); });
    EDITIONS.filter(function (meta) { return meta.subject === subjectKey; }).forEach(function (meta) {
      (MAPPINGS[meta.id]?.entries || []).forEach(function (entry) {
        var t = BY_ID[entry.topicId];
        if (t && E.subjectOf(t) === subjectKey) include(entry.grade, entry.term, t.id);
      });
    });
    return Array.from(volumes.values()).map(function (v) {
      return { grade: v.grade, semester: v.semester, stage: v.stage, title: v.title, short: v.short, count: v.ids.size };
    }).sort(function (a, b) { return a.grade - b.grade || SEM_ORDER[a.semester] - SEM_ORDER[b.semester]; });
  }

  function currentVolume() {
    if (state.grade == null) return null;
    return volumeOf(state.subject, state.grade, state.semester);
  }

  function volumeTopics() {
    var list = (BY_SUBJECT[state.subject] || []).filter(function (t) {
      return t.grade === state.grade && t.semester === state.semester;
    });
    return list;
  }

  /* ------------------------------------------------------------ 教材版本 */

  function editionOptions() {
    var base = volumeTopics();
    var out = base.length ? [{ id: null, label: baseEdition(state.subject, state.grade), count: base.length,
      pending: base.filter(pendingLesson).length }] : [];
    EDITIONS.forEach(function (meta) {
      var map = MAPPINGS[meta.id];
      if (meta.subject !== state.subject || !map) return;
      var entries = map.entries.filter(function (entry) {
        var t = BY_ID[entry.topicId];
        return entry.grade === state.grade && entry.term === state.semester && t && E.subjectOf(t) === state.subject;
      });
      if (entries.length) out.push({ id: meta.id, label: map.label, count: entries.length, entries: entries, source: map.source, status: map.status });
    });
    return out;
  }

  function baseEdition(subject, grade) {
    if (['chinese', 'history', 'morality'].includes(subject)) return '统编版';
    if (subject === 'science') return '教科版';
    if (subject === 'math' && grade > 9) return '人教 A 版';
    if (subject === 'english' && grade <= 6) return '人教 PEP 版';
    if (subject === 'english' && grade <= 9) return '人教版 Go for it!';
    return '人教版';
  }

  function editionLabel() {
    if (!state.editionId) return baseEdition(state.subject, state.grade);
    var map = MAPPINGS[state.editionId];
    return map && map.label ? map.label : state.editionId;
  }

  /* ------------------------------------------------------------ 知识点分组 */

  function pendingLesson(t) {
    return t.catalog_status === 'body_checked_no_lesson' || t.catalog_status === 'evidence_insufficient';
  }

  function chapterOf(t) {
    if (pendingLesson(t)) return { volume: '', label: '补充技能（尚未确认对应课业）' };
    var c = E.parseChapter(t.chapter);
    var name = c.chapterName;
    // 高中语文按「单元 + 第N课」编排，按课分组太碎，归到单元即可
    if (/^第\d+课$/.test(name || '')) name = '';
    return {
      volume: c.volume || '',
      label: [c.chapterNo, name].filter(Boolean).join(' ') || t.chapter || '未分单元'
    };
  }

  function kpGroups() {
    var groups = [];
    var index = Object.create(null);
    if (state.editionId) {
      var option = editionOptions().find(function (o) { return o.id === state.editionId; });
      if (!option) return [];
      option.entries.forEach(function (e) {
        var t = BY_ID[e.topicId];
        var label = (e && e.unit) || '其他单元';
        if (!index[label]) { index[label] = { label: label, items: [] }; groups.push(index[label]); }
        index[label].items.push({ topic: t, note: e && e.chapter ? e.chapter : '' });
      });
      // 版本目录里的条目按知识点顺序排，单元号会乱；按“第 N 单元 / Unit N”重排
      var numOf = function (label) {
        var m = /(\d+)/.exec(label || '');
        return m ? parseInt(m[1], 10) : 999;
      };
      var pos = Object.create(null);
      groups.forEach(function (g, i) { pos[g.label] = i; });
      groups.sort(function (a, b) { return numOf(a.label) - numOf(b.label) || pos[a.label] - pos[b.label]; });
      return groups;
    }
    volumeTopics().forEach(function (t) {
      var label = chapterOf(t).label;
      if (!index[label]) { index[label] = { label: label, items: [] }; groups.push(index[label]); }
      index[label].items.push({ topic: t, note: '' });
    });
    return groups;
  }

  /* ------------------------------------------------------------ 渲染入口 */

  function render() {
    if (window.SiteNav) window.SiteNav.setSubject(state.step === 1 ? null : state.subject);
    clear(view);
    if (state.step === 1) renderSubjects();
    else if (state.step === 2) renderVolumes();
    else if (state.step === 3) renderEditions();
    else if (state.step === 4) renderTopics();
    else if (state.step === 5) renderQuiz();
    else if (state.step === 6) renderReport();
  }

  var quizReturnStep = 1;
  document.getElementById('page-back').addEventListener('click', function (event) {
    if (state.step === 1 || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (state.step === 6) goStep(1);
    else if (state.step === 5) goStep(quizReturnStep);
    else goStep(state.step - 1);
  });

  function goStep(n) {
    if (n === 5) quizReturnStep = state.step === 4 ? 4 : 1;
    if (state.step === 5 && n !== 5) saveDraft();
    state.step = n;
    if (n !== 1) progressMoved = false;
    state.query = '';
    render();
    var heading = view.querySelector('h1, .q-prompt');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function head(title, desc) {
    return el('div', { class: 'step-head' }, el('h1', { text: title }), desc ? el('p', { text: desc }) : null);
  }

  function btn(label, opts) {
    opts = opts || {};
    var b = el('button', { type: 'button', class: 'btn' + (opts.primary ? ' btn-primary' : '') + (opts.sm ? ' btn-sm' : ''), text: label });
    if (opts.disabled) b.disabled = true;
    if (opts.onClick) b.addEventListener('click', opts.onClick);
    return b;
  }

  /* ------------------------------------------------------------ 第 1 步：科目 */

  function renderSubjects() {
    if (progressMoved) view.appendChild(el('p', { class: 'hint', role: 'status', text: '答题进度已在其他标签页更新。' }));
    if (draft) {
      view.appendChild(el('div', { class: 'last-card' },
        el('div', { class: 'txt' }, el('b', { text: '未完成的诊断 · ' }), draft.line + ' · 已提交 ' + draft.session.answers.length + ' 题'),
        btn('继续本次答题', { onClick: resumeDraft })));
    }
    if (lastSaved) {
      view.appendChild(el('div', { class: 'last-card' },
        el('div', { class: 'txt' }, el('b', { text: '上次诊断：' }), lastSaved.line + ' · ' + fmtAgo(lastSaved.ts)),
        btn('查看报告', { sm: true, onClick: openLastReport })
      ));
    }
    view.appendChild(head('请选择科目'));
    var grid = el('div', { class: 'grid' });
    SUBJECTS.forEach(function (s) {
      var list = BY_SUBJECT[s.key] || [];
      if (!list.length) return;
      var card = el('button', { type: 'button', class: 'pick' });
      add(card, el('strong', { text: s.name }));
      add(card, el('small', { text: s.desc }));
      add(card, el('span', { class: 'pick-count', text: list.length + ' 个知识点' }));
      card.addEventListener('click', function () {
        state.subject = s.key;
        state.grade = null;
        state.semester = null;
        state.editionId = null;
        state.selected = new Set();
        goStep(2);
      });
      grid.appendChild(card);
    });
    view.appendChild(grid);
  }

  /* ------------------------------------------------------------ 第 2 步：学期 */

  function renderVolumes() {
    var meta = subjectMeta(state.subject);
    view.appendChild(head(meta.name + '，现在学到哪一册？',
      '按当前的年级和学期选。上册 / 下册指这学期在学的那本教材。'));
    var vols = volumesFor(state.subject);
    var stages = ['小学', '初中', '高中'];
    stages.forEach(function (stage) {
      var list = vols.filter(function (v) { return v.stage === stage; });
      if (!list.length) return;
      var sub = el('div', { class: 'subhead' }, el('h2', { text: stage }), el('span', { text: list.length + ' 册' }));
      view.appendChild(sub);
      var grid = el('div', { class: 'vol-grid' });
      list.forEach(function (v) {
        var b = el('button', { type: 'button', class: 'vol' });
        add(b, el('b', { text: v.short }));
        add(b, el('small', { text: v.title }));
        add(b, el('em', { text: v.count + ' 个知识点' }));
        b.addEventListener('click', function () {
          state.grade = v.grade;
          state.semester = v.semester;
          state.editionId = null;
          state.selected = new Set();
          goStep(3);
        });
        grid.appendChild(b);
      });
      view.appendChild(grid);
    });
    view.appendChild(actionBar(
      el('div', { class: 'actionbar-info' }, meta.name + ' · ' + vols.length + ' 册'),
      btn('上一步', { onClick: function () { goStep(1); } })
    ));
  }

  /* ------------------------------------------------------------ 第 3 步：教材 */

  function renderEditions() {
    var vol = currentVolume();
    var opts = editionOptions();
    view.appendChild(head('用的是哪个版本的教材？',
      '选版本后，下一步按这个版本的目录列出《' + vol.title + '》的知识点。版本不一样，单元顺序和进度会不同。'));
    var list = el('div', { class: 'ed-list' });
    opts.forEach(function (o) {
      var on = (state.editionId || null) === o.id;
      var b = el('button', { type: 'button', class: 'ed' + (on ? ' on' : '') });
      add(b, el('span', { class: 'ed-mark' }));
      var body = el('span', { class: 'ed-body' });
      var title = el('b', { text: o.label });

      if (o.status && o.id) title.appendChild(el('span', { class: 'ed-tag', text: o.status === 'reviewed' ? '已复核' : '草案映射' }));
      add(body, title);
      add(body, el('small', {
        text: o.id ? '本册已对照 ' + o.count + ' 个知识点，按此范围出题。' : '本册收录 ' + o.count + ' 个知识点。'
      }));
      if (o.pending) add(body, el('small', { text: '其中 ' + o.pending + ' 个为补充技能，尚未确认对应课业。' }));
      if (o.source && o.id) add(body, el('small', { class: 'ed-source', text: '目录依据：' + o.source }));
      add(b, body);
      b.addEventListener('click', function () {
        state.editionId = o.id;
        state.selected = new Set();
        goStep(4);
      });
      list.appendChild(b);
    });
    view.appendChild(list);
    view.appendChild(actionBar(
      el('div', { class: 'actionbar-info' }, vol.title + ' · ' + opts.length + ' 个版本可选'),
      el('div', { class: 'actionbar-actions' },
        btn('上一步', { onClick: function () { goStep(2); } }),
        opts.some(function (o) { return o.id === null; }) ? btn('用' + baseEdition(state.subject, state.grade) + '继续', { primary: true, onClick: function () { state.editionId = null; state.selected = new Set(); goStep(4); } }) : null
      )
    ));
  }

  /* ------------------------------------------------------------ 第 4 步：知识点 */

  function renderTopics() {
    var vol = currentVolume();
    var groups = kpGroups();
    var total = groups.reduce(function (n, g) { return n + g.items.length; }, 0);
    var meta = subjectMeta(state.subject);

    view.appendChild(head('选出这次要考的知识点',
      '可以整单元勾选，也可以只挑几个。出题量在下面自己选：题量不够覆盖全部时，会从所选的点里均匀抽几个代表点来测。'));

    var search = el('input', {
      class: 'search', type: 'search', placeholder: '搜索知识点名称或描述…', value: state.query,
      'aria-label': '搜索知识点'
    });
    var countEl = el('span', { class: 'toolbar-meta' });
    var selectAllBtn = el('button', { type: 'button', class: 'btn btn-sm', text: '全选' });
    var clearBtn = el('button', { type: 'button', class: 'btn btn-sm', text: '清空' });

    var toolbar = el('div', { class: 'toolbar' }, search, countEl, selectAllBtn, clearBtn);

    /* 出题量档位：机构现场检测通常 10–20 分钟，所以做成一眼能选的档位 */
    var quotaOpts = el('div', { class: 'quota-opts', role: 'radiogroup', 'aria-label': '出题量' });
    var quotaBtns = Object.create(null);
    var quotaHint = el('span', { class: 'quota-hint' });

    QUOTA_OPTS.forEach(function (o) {
      var b = el('button', {
        type: 'button', class: 'qopt', role: 'radio', 'aria-checked': 'false', 'data-quota': o.key
      });
      var nameEl = el('b', { text: o.label });
      var noteEl = el('small', { text: o.note });
      b.appendChild(nameEl);
      b.appendChild(noteEl);
      b.addEventListener('click', function () {
        state.quota = o.key;
        try { store.setItem(LS_QUOTA, o.key); } catch (e) { /* 隐私模式 */ }
        syncSelection();
      });
      b.addEventListener('keydown', function (event) {
        var index = QUOTA_OPTS.indexOf(o);
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') index++;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') index--;
        else if (event.key === 'Home') index = 0;
        else if (event.key === 'End') index = QUOTA_OPTS.length - 1;
        else return;
        event.preventDefault();
        var next = QUOTA_OPTS[(index + QUOTA_OPTS.length) % QUOTA_OPTS.length];
        quotaBtns[next.key].btn.focus();
        quotaBtns[next.key].btn.click();
      });
      quotaBtns[o.key] = { btn: b, label: nameEl, note: noteEl };
      quotaOpts.appendChild(b);
    });

    var quotaBar = el('div', { class: 'quota' },
      el('span', { class: 'quota-label', text: '出题量' }), quotaOpts, quotaHint);

    var wrap = el('div', { class: 'kp-groups' });
    var rows = [];

    groups.forEach(function (g) {
      var box = el('section', { class: 'kp-group' });
      var headEl = el('div', { class: 'kp-head' });
      headEl.appendChild(el('h3', { text: g.label, title: g.label }));
      headEl.appendChild(el('span', { class: 'n', text: g.items.length + ' 个' }));
      var gbtn = el('button', { type: 'button', text: '全选本单元' });
      headEl.appendChild(gbtn);
      box.appendChild(headEl);
      var rowWrap = el('div', { class: 'kp-rows' });
      var gRows = [];
      g.items.forEach(function (it) {
        var t = it.topic;
        var input = el('input', { type: 'checkbox', value: t.id });
        input.checked = state.selected.has(t.id);
        var nameEl = el('span', { class: 'kp-name', text: t.name });
        var main = el('span', { class: 'kp-main' }, nameEl);
        var descText = it.note ? ('教材小节：' + it.note) : (t.description || '');
        if (descText) main.appendChild(el('span', { class: 'kp-desc', text: descText, title: descText }));
        var label = el('label', { class: 'kp', 'data-id': t.id, 'data-text': (t.name + ' ' + (t.description || '') + ' ' + (it.note || '')).toLowerCase() }, input, main);
        input.addEventListener('change', function () {
          if (input.checked) state.selected.add(t.id); else state.selected.delete(t.id);
          syncSelection();
        });
        rowWrap.appendChild(label);
        gRows.push({ label: label, input: input });
      });
      gbtn.addEventListener('click', function () {
        gRows.forEach(function (r) {
          if (r.label.classList.contains('dim')) return;
          if (!r.input.checked) { r.input.checked = true; state.selected.add(r.input.value); }
        });
        syncSelection();
      });
      box.appendChild(rowWrap);
      wrap.appendChild(box);
      rows.push({ box: box, rows: gRows });
    });

    if (!groups.length) {
      wrap.appendChild(el('p', { class: 'empty', text: '这个范围没有可诊断的知识点。' }));
    }

    function applyFilter() {
      var q = state.query.trim().toLowerCase();
      var shown = 0;
      rows.forEach(function (g) {
        var vis = 0;
        g.rows.forEach(function (r) {
          var hit = !q || r.label.getAttribute('data-text').indexOf(q) >= 0;
          r.label.classList.toggle('dim', !hit);
          if (hit) vis++;
        });
        g.box.style.display = vis ? '' : 'none';
        shown += vis;
      });
      countEl.textContent = q ? (shown + ' / ' + total + ' 个匹配') : (total + ' 个知识点');
      syncSelection();
    }

    search.addEventListener('input', function () {
      state.query = search.value;
      applyFilter();
    });

    selectAllBtn.addEventListener('click', function () {
      rows.forEach(function (g) {
        g.rows.forEach(function (r) {
          if (r.label.classList.contains('dim')) return;
          if (!r.input.checked) { r.input.checked = true; state.selected.add(r.input.value); }
        });
      });
      syncSelection();
    });
    clearBtn.addEventListener('click', function () {
      state.selected = new Set();
      rows.forEach(function (g) { g.rows.forEach(function (r) { r.input.checked = false; }); });
      syncSelection();
    });

    var info = el('div', { class: 'actionbar-info' });
    function syncSelection() {
      var n = 0;
      rows.forEach(function (g) { g.rows.forEach(function (r) { if (r.input.checked) n++; }); });
      var plan = W.plan(n, state.quota);

      QUOTA_OPTS.forEach(function (o) {
        var ref = quotaBtns[o.key];
        var on = state.quota === o.key;
        ref.btn.classList.toggle('on', on);
        ref.btn.setAttribute('aria-checked', on ? 'true' : 'false');
        ref.btn.tabIndex = on ? 0 : -1;
        if (o.key === 'full') ref.note.textContent = n ? ('最多 ' + plan.need + ' 题') : '';
      });

      clear(info);
      if (!n) {
        info.appendChild(el('span', { text: '还没有选知识点' }));
        info.appendChild(el('small', { text: '至少选 1 个才能开始' }));
      } else {
        info.appendChild(el('span', null,
          el('b', { text: String(n) }), ' 个点 · 最多 ',
          el('b', { text: String(plan.limit) }), ' 题'));
        info.appendChild(el('small', {
          text: plan.limitReached
            ? ('预计 ' + plan.minutes + ' 分钟 · 从各章节抽 ' + plan.slots + ' 个点，另按作答情况追问先修知识。')
            : ('预计 ' + plan.minutes + ' 分钟 · 所选知识点逐一出题，每点通常需要两题确认。')
        }));
      }
      // 手机底部条的副文案会被隐藏，进度提示靠档位条右侧这一行兜住
      quotaHint.textContent = n
        ? ('约 ' + plan.minutes + ' 分钟' + (plan.limitReached ? ' · 抽 ' + plan.slots + ' 个点' : ' · 全部测到'))
        : '';

      startBtn.disabled = n === 0;
    }

    var startBtn = btn('开始诊断', {
      primary: true,
      onClick: function () {
        if (!state.selected.size) return;
        startQuiz(Array.from(state.selected));
      }
    });

    view.appendChild(toolbar);
    view.appendChild(quotaBar);
    view.appendChild(wrap);
    view.appendChild(actionBar(info, el('div', { class: 'actionbar-actions' },
      btn('上一步', { onClick: function () { goStep(3); } }),
      startBtn
    )));

    applyFilter();
  }

  function actionBar(info, actions) {
    return el('div', { class: 'actionbar' },
      el('div', { class: 'actionbar-inner' }, info, actions ? el('div', { class: 'actionbar-actions' }, actions) : null)
    );
  }

  /* ------------------------------------------------------------ 第 5 步：答题 */

  function useRoundQuestions(questions) {
    roundQuestions = Array.isArray(questions) ? questions.filter(q => q && q.sourceKey === 'platform' && BY_ID[q.topicId]) : [];
    RAW_Q = roundQuestions.length ? baseQuestions.concat(roundQuestions) : baseQuestions;
    graph = null;
  }

  async function startQuiz(ids, opts) {
    if (starting) return;
    starting = true;
    opts = opts || {};
    try {
      await ensureQuestionData();
      if (window.SiyueBank) {
        loadOverlay('正在按所选知识点组题…');
        const external = await window.SiyueBank.forTopics(ids, state.subject);
        useRoundQuestions(external);
        hideOverlay();
      }
      buildGraph(state.subject);
      var prior = opts.continueFrom;
      var quota = prior && prior.plan && prior.plan.quota || state.quota;
      // 初测按所选教材目录顺序抽样。续测沿用报告里的顺序，含跨册先修的专项复测亦可直接出题。
      var ordered = ids;
      if (!prior && !opts.retest) {
        var selected = new Set(ids);
        ordered = kpGroups().flatMap(function (group) { return group.items.map(function (item) { return item.topic.id; }); })
          .filter(function (id) { return selected.has(id); });
      }
      var round = W.begin(graph, ordered, { quota: quota, prior: prior, seed: String(Date.now()), avoid: opts.avoid });
      round.runId = prior && prior.runId || (window.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random().toString(36).slice(2));
      round.review = prior ? prior.review.slice() : [];
      round.priorElapsed = prior ? (prior.priorElapsed || 0) + prior.finishedAt - prior.startedAt : 0;
      round.startedAt = Date.now();
      round.retest = !!opts.retest || !!(prior && prior.retest);
      quiz = round;
      window.SiyuePlatform?.event(opts.retest ? 'retest_started' : (prior ? 'diagnostic_resumed' : 'diagnostic_started'), { subject: state.subject });
      claimDraft();
      quiz.current = W.next(graph, quiz);
      if (!quiz.current) { finishQuiz(); return; }
      goStep(5);
    } catch (err) {
      hideOverlay();
      alert('本轮诊断未能开始。' + err.message);
    } finally { starting = false; }
  }

  function renderQuiz() {
    if (!quiz) { goStep(1); return; }
    if (!quiz.current) { finishQuiz(); return; }

    var item = quiz.current;
    var q = item.question;
    var oral = q.type === 'self' || E.requiresSpecialMathInput(q);
    var topic = BY_ID[item.topicId] || { name: item.topicId };
    var answered = quiz.session.answers.length - quiz.before;
    var limit = quiz.plan.limit;
    var currentNumber = answered + (quiz.locked && quiz.feedback && quiz.feedback.result !== 'manual' ? 0 : 1);
    var pct = Math.max(4, Math.round(answered / limit * 100));

    var wrap = el('div', { class: 'quiz-wrap' });
    clear(view);
    if (quiz.draftFailed) wrap.appendChild(el('p', { class: 'hint', role: 'status',
      text: '浏览器未能保存答题进度，请在此页完成诊断。' }));
    var top = el('div', { class: 'quiz-top' },
      el('span', { text: '第 ' + currentNumber + ' 题 · 本轮最多 ' + limit + ' 题' }),
      el('span', { text: subjectMeta(state.subject).name + ' · ' + currentVolume().title })
    );
    wrap.appendChild(top);
    wrap.appendChild(el('div', { class: 'bar' }, el('i', { style: 'width:' + pct + '%' })));
    wrap.appendChild(el('p', { class: 'toolbar-meta', style: 'margin:6px 0 0', text: '已答 ' + answered + ' 题' }));

    var card = el('div', { class: 'q-card', 'data-question-id': q.id });
    var metaRow = el('div', { class: 'q-meta' },
      el('span', { class: 'chip', text: topic.name }),
      el('span', { class: 'chip chip-mute', text: DIFF[q.difficulty] || '诊断题' })
    );
    if (q.sourceLabel) metaRow.appendChild(el('span', {class: 'chip chip-mute', text: q.sourceLabel}));
    card.appendChild(metaRow);
    card.appendChild(el('div', { class: 'q-prompt', text: q.prompt }));

    var fig = figureEl(q.figure);
    if (fig) card.appendChild(fig);

    var type = q.type || 'legacy';
    if (type === 'choice' && Array.isArray(q.choices) && q.choices.length) {
      var isFig = q.choices.some(function (c) { return c.figure; });
      var box = el('div', { class: 'choices' + (isFig ? ' fig' : '') });
      q.choices.forEach(function (c) {
        var b = el('button', { type: 'button', class: 'choice' });
        if (quiz.locked) b.disabled = true;
        if (quiz.locked && (quiz.feedback?.result === 'correct' || quiz.feedback?.result === 'wrong')) {
          if (c.key === q.answer) b.classList.add('right');
          if (c.key === quiz.chosen && quiz.chosen !== q.answer) b.classList.add('bad');
        }
        b.appendChild(el('span', { class: 'choice-key', text: c.key }));
        var cf = figureEl(c.figure);
        if (cf) { cf.classList.add('choice-fig'); b.appendChild(cf); }
        if (q.hideChoiceText && cf) b.setAttribute('aria-label', '选项 ' + c.key + '，' + (c.text || '示意图'));
        if (!q.hideChoiceText || !cf) b.appendChild(el('span', { class: 'choice-text', text: c.text || '' }));
        b.addEventListener('click', function () { answerChoice(c.key); });
        box.appendChild(b);
      });
      card.appendChild(box);
    } else if (oral) {
      if (!quiz.locked) {
        var reveal = btn('查看参考答案并自评', { onClick: function () {
          if (quiz.locked || yieldToOtherTab()) return;
          quiz.locked = true;
          quiz.feedback = { result: 'manual', your: '' };
          renderQuiz();
        } });
        card.appendChild(el('p', { class: 'hint', text: '可以口头作答或写在草稿纸上。' }));
        card.appendChild(reveal);
      }
    } else {
      var input = el('input', {
        class: 'answer-input', type: 'text', 'aria-label': '你的答案', placeholder: type === 'numeric' ? '输入数值，如 12 或 3/4' : '输入答案',
        value: quiz.feedback ? (quiz.feedback.your || '') : '',
        autocomplete: 'off', spellcheck: 'false', inputmode: 'text'
      });
      if (quiz.locked) input.disabled = true;
      var submit = btn('提交', { primary: true, disabled: quiz.locked });
      submit.addEventListener('click', function () { answerText(input.value); });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); answerText(input.value); } });
      card.appendChild(el('div', { class: 'answer-row' }, input, submit));
    }

    if (!quiz.locked) {
      card.appendChild(el('div', { class: 'quiz-tools' },
        el('button', { type: 'button', text: '不会，跳过这题', onclick: answerSkip })
      ));
    }

    if (quiz.feedback) card.appendChild(feedbackBlock(q));
    wrap.appendChild(card);
    view.appendChild(wrap);
    window.SiyueQuestionMath?.render(wrap);
    var readingPoint = view.querySelector(quiz.feedback ? '.feedback-head' : '.q-prompt');
    if (readingPoint) {
      readingPoint.tabIndex = -1;
      readingPoint.focus({ preventScroll: true });
      if (input && !quiz.locked) setTimeout(function () {
        if (input.isConnected && document.activeElement === readingPoint) input.focus({ preventScroll: true });
      }, 60);
    }
    if (quiz.feedback) {
      setTimeout(function () {
        var f = view.querySelector('.feedback');
        if (f) f.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
  }

  function figureEl(svg) {
    if (typeof svg !== 'string' || svg.indexOf('<svg') !== 0) return null;
    if (/<\s*script|foreignObject|<\s*image\b|https?:\/\//i.test(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''))) return null;
    var box = el('div', { class: 'q-figure' });
    box.innerHTML = svg;
    var node = box.querySelector('svg');
    if (!node) return null;
    node.setAttribute('role', 'img');
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('focusable', 'false');
    return box;
  }

  function answerChoice(key) {
    if (quiz.locked) return;
    var q = quiz.current.question;
    quiz.chosen = key;
    quiz.locked = true;
    var j = E.judgeQuestion(q, key);
    if (j.verdict === 'manual') {
      quiz.feedback = { result: 'manual', your: key, judge: j };
      renderQuiz();
      return;
    }
    commit(j.verdict === 'correct' ? 'correct' : 'wrong', key, j);
  }

  function answerText(text) {
    if (quiz.locked) return;
    var q = quiz.current.question;
    var v = String(text == null ? '' : text).trim();
    if (!v) return;
    quiz.chosen = v;
    quiz.locked = true;
    var j = E.judgeQuestion(q, v);
    if (j.verdict === 'manual') {
      quiz.feedback = { result: 'manual', your: v, judge: j };
      renderQuiz();
      return;
    }
    commit(j.verdict === 'correct' ? 'correct' : 'wrong', v, j);
  }

  function answerSkip() {
    if (quiz.locked) return;
    quiz.locked = true;
    quiz.chosen = null;
    commit('skip', '', { verdict: 'skip' });
  }

  function commit(result, your, judge) {
    if (yieldToOtherTab()) return;
    var item = quiz.current;
    var q = item.question;
    quiz.session = W.answer(graph, quiz, result, {
      text: your, qid: q.id, pin: true
    });
    var topic = BY_ID[item.topicId] || { name: item.topicId };
    quiz.review.push({
      topicId: item.topicId,
      topicName: topic.name,
      qid: q.id,
      prompt: q.prompt,
      choices: q.choices || null,
      figure: q.figure,
      your: your,
      correct: q.answer,
      verdict: result,
      manual: judge && judge.verdict === 'manual',
      explanation: q.explanation || '',
      sourceKey: q.sourceKey, sourceRef: q.sourceRef, sourceLabel: q.sourceLabel
    });
    quiz.feedback = { result: result, your: your, judge: judge };
    window.SiyuePlatform?.event('question_answered', { subject: state.subject });
    if (result !== 'correct') recordWrong(q, item.topicId, topic.name, your, result);
    saveDraft();
    renderQuiz();
  }

  /** 答错 / 跳过顺手写进本机错题本（assets/wrongbook.js），错题本页不用再录一遍。 */
  function recordWrong(q, topicId, topicName, your, result) {
    if (!window.SiyueWrong || !q) return;
    try {
      window.SiyueWrong.record({
        qid: q.id,
        topicId: topicId,
        topic: topicName || '',
        subject: state.subject || 'math',
        prompt: q.prompt,
        choices: q.choices,
        figure: q.figure,
        hideChoiceText: q.hideChoiceText,
        answer: q.answer,
        explanation: q.explanation,
        chosen: your,
        kind: result === 'skip' ? 'skip' : 'wrong',
        ts: Date.now()
      });
    } catch (e) { /* 隐私模式或配额满，忽略 */ }
  }

  function selfJudge(ok) {
    var f = quiz.feedback;
    if (!f || f.result !== 'manual') return;
    commit(ok ? 'correct' : 'wrong', f.your, { verdict: 'manual' });
  }

  function feedbackBlock(q) {
    var f = quiz.feedback;
    var result = f.result;
    var cls = { correct: 'ok', wrong: 'bad', skip: 'skipped', manual: 'manual' }[result];
    var title = result === 'correct' ? '答对了' : (result === 'manual' ? '这题要你自己判断' : (result === 'skip' ? '跳过了' : '答错了'));
    var box = el('div', { class: 'feedback ' + cls }, el('div', { class: 'feedback-head', text: title }));

    if (result === 'manual') {
      box.appendChild(el('p', { text: '请将自己的作答与参考答案对照，再选择是否答对。' }));
      box.appendChild(el('p', { class: 'ref' }, el('b', { text: '参考答案：' }), String(q.answer)));
      box.appendChild(el('div', { class: 'feedback-actions' },
        btn('我写对了', { primary: true, onClick: function () { selfJudge(true); } }),
        btn('我写错了', { onClick: function () { selfJudge(false); } })
      ));
      return box;
    }

    if (result !== 'correct' && q.answer != null && q.answer !== '') {
      box.appendChild(el('p', { class: 'ref' }, el('b', { text: '正确答案：' }), String(q.answer)));
    }
    if (q.explanation) box.appendChild(el('p', { class: 'ref', text: q.explanation }));
    box.appendChild(el('div', { class: 'feedback-actions' },
      btn(W.next(graph, quiz) ? '下一题' : '看报告', {
        primary: true,
        onClick: advance
      })
    ));
    return box;
  }

  function advance() {
    if (yieldToOtherTab()) return;
    quiz.feedback = null;
    quiz.locked = false;
    quiz.chosen = null;
    quiz.current = W.next(graph, quiz);
    if (!quiz.current) { finishQuiz(); return; }
    renderQuiz();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // 保存已提交的作答。恢复时由同一出题引擎选择下一题，反馈页不会重复记分。
  function snapshot(time) {
    var vol = currentVolume();
    var line = subjectMeta(state.subject).name + ' · ' + vol.title;
    return {
      ts: time,
      line: line,
      subject: state.subject,
      grade: state.grade,
      semester: state.semester,
      editionId: state.editionId,
      targets: quiz.targets,
      rest: quiz.rest || [],
      pool: quiz.pool || quiz.targets,
      plan: quiz.plan || null,
      before: quiz.before,
      roundTargets: quiz.roundTargets,
      retest: quiz.retest,
      runId: quiz.runId,
      session: quiz.session,
      review: quiz.review,
      roundQuestions: roundQuestions.length ? roundQuestions : undefined,
      elapsed: (quiz.priorElapsed || 0) + Math.max(0, time - quiz.startedAt)
    };
  }

  function readLastReport() {
    try {
      var saved = JSON.parse(store.getItem(LS_LAST) || 'null');
      if (BY_SUBJECT[saved?.subject] && Array.isArray(saved.session?.answers) &&
          Array.isArray(saved.session.targets)) return saved;
    } catch (e) { /* 本机报告无法读取。 */ }
    return null;
  }

  // 向导与高级诊断共用孩子记录协议；未选择孩子时落到固定 guest 档案，保证报告仍可回看。
  function persistHistory(saved) {
    return window.SiyueChildren && window.SiyueChildren.saveRecord('guest', W.historyRecord(saved, graph));
  }

  function readDraft(fallback) {
    try {
      var saved = JSON.parse(store.getItem(LS_DRAFT) || 'null');
      if (saved?.id && BY_SUBJECT[saved.subject] && saved.plan && Array.isArray(saved.pool) &&
          Array.isArray(saved.roundTargets) && Array.isArray(saved.review) && Array.isArray(saved.session?.answers)) return saved;
    } catch (e) { return fallback || null; }
    return null;
  }

  function claimDraft() {
    quiz.draftId = window.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random().toString(36).slice(2);
    saveDraft(true);
  }

  function saveDraft(claim) {
    if (!quiz?.draftId || quiz.finishedAt) return;
    var existing = readDraft(draft);
    // 另一个窗口已接手或完成此进度时，旧窗口不能在离开时覆盖它。
    if (!claim && (existing ? existing.id !== quiz.draftId : quiz.draftPersisted)) {
      draft = existing;
      return;
    }
    var saved = snapshot(Date.now());
    saved.id = quiz.draftId;
    draft = saved;
    try {
      store.setItem(LS_DRAFT, JSON.stringify(saved));
      quiz.draftPersisted = true;
      quiz.draftFailed = false;
    } catch (e) {
      saved.memoryOnly = true;
      quiz.draftFailed = true;
    }
  }

  // 即使后台页尚未收到 storage 事件，提交答案和出报告前也要核对当前进度的归属。
  function yieldToOtherTab() {
    if (!quiz?.draftPersisted) return false;
    var current = readDraft(draft);
    if (current?.id === quiz.draftId) return false;
    quiz = null;
    draft = current;
    lastSaved = readLastReport();
    progressMoved = true;
    goStep(1);
    return true;
  }

  function resumeDraft() {
    ensureQuestionData().then(function () {
      var saved = readDraft() || (draft?.memoryOnly ? draft : null);
      if (!saved) { draft = null; goStep(1); return; }
      state.subject = saved.subject;
      state.grade = saved.grade;
      state.semester = saved.semester;
      state.editionId = saved.editionId || null;
      state.selected = new Set(saved.pool);
      useRoundQuestions(saved.roundQuestions);
      buildGraph(state.subject);
      quiz = {
        session: saved.session, review: saved.review, targets: saved.targets, pool: saved.pool,
        roundTargets: saved.roundTargets, rest: saved.rest, plan: saved.plan, before: saved.before || 0,
        retest: !!saved.retest, priorElapsed: saved.elapsed || 0, startedAt: Date.now()
      };
      window.SiyuePlatform?.event('diagnostic_resumed', { subject: state.subject });
      quiz.runId = saved.runId || saved.id;
      claimDraft();
      quiz.current = W.next(graph, quiz);
      if (!quiz.current) { finishQuiz(); return; }
      goStep(5);
    }).catch(function (err) { alert('恢复答题进度失败：' + err.message); });
  }

  window.addEventListener('pagehide', function (event) {
    if (state.step !== 5) return;
    saveDraft();
    if (event.persisted) quiz.pausedAt = Date.now();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && quiz?.pausedAt) {
      quiz.startedAt += Math.max(0, Date.now() - quiz.pausedAt);
      delete quiz.pausedAt;
    }
  });
  window.addEventListener('storage', function (event) {
    var prefix = window.SiyuePlatform?.formal ? 'diagnostics:' + window.SiyuePlatform.userKey() + ':' : '';
    if (!TOPICS.length || (event.key !== prefix + LS_DRAFT && event.key !== prefix + LS_LAST && event.key !== null)) return;
    if (state.step === 5 && yieldToOtherTab()) return;
    if (state.step === 1) {
      draft = readDraft();
      lastSaved = readLastReport();
      render();
    }
  });

  /* ------------------------------------------------------------ 第 6 步：报告 */

  function finishQuiz() {
    window.SiyuePlatform?.event('diagnostic_completed', { subject: state.subject, count: quiz.session.answers.length });
    var sum = E.summarize(graph, quiz.session);
    quiz.summary = sum;
    quiz.rest = W.coverage(quiz).rest;
    quiz.finishedAt = Date.now();
    lastSaved = snapshot(quiz.finishedAt);
    quiz.saveFailed = false;
    try {
      store.setItem(LS_LAST, JSON.stringify(lastSaved));
    } catch (e) { quiz.saveFailed = true; }
    quiz.historySaved = persistHistory(lastSaved);
    if (!quiz.saveFailed) {
      try { if (readDraft()?.id === quiz.draftId) store.removeItem(LS_DRAFT); } catch (e) { /* 报告已经保存。 */ }
      draft = readDraft();
    }
    state.step = 6;
    render();
    window.scrollTo({ top: 0 });
  }

  function statusPill(s) {
    var m = STATUS[s] || STATUS.unknown;
    return el('span', { class: 'pill ' + m.cls, text: m.text });
  }

  function reviewItem(r, i) {
    var verdict = {
      correct: { cls: 'mastered', label: '答对' },
      wrong: { cls: 'weak', label: '答错' },
      skip: { cls: 'skipped', label: '跳过' }
    }[r.verdict] || { cls: '', label: '待核对' };
    var q = el('div', { class: 'review-q', 'data-question-id': r.qid });
    q.appendChild(el('div', { class: 'top' },
      el('span', { text: '第 ' + (i + 1) + ' 题' }),
      el('span', { text: r.topicName }),
      r.manual ? el('span', { text: '学生自评' }) : null,
      el('span', { class: 'pill ' + verdict.cls, text: verdict.label })
    ));
    q.appendChild(el('div', { class: 'txt', text: r.prompt }));
    if (r.sourceRef) q.appendChild(el('small', {text:[r.sourceLabel,r.sourceRef].filter(Boolean).join(' · ')}));
    // 新报告保留作答当时的选项和图。旧版报告只在题干一致时借用现有题库。
    var item = r;
    if (!Object.prototype.hasOwnProperty.call(r, 'choices')) {
      item = E.questionById(graph, r.qid);
      if (item?.prompt !== r.prompt) item = null;
    }
    if (item) {
      add(q, figureEl(item.figure));
      if (item.choices) {
        var choices = el('ul', { class: 'review-choices' });
        item.choices.forEach(function (c) {
          choices.appendChild(el('li', null, c.key + '. ' + (c.text || ''), figureEl(c.figure)));
        });
        q.appendChild(choices);
      }
    }
    var ans = el('div', { class: 'ans' });
    ans.appendChild(el('span', null, '你的答案：', el('b', { class: r.verdict === 'wrong' ? 'mine-bad' : '', text: r.verdict === 'skip' ? '跳过' : r.your || (r.manual ? '口头或纸上自评' : '（未填）') })));
    ans.appendChild(el('span', { text: '　参考答案：' }));
    ans.appendChild(el('b', { text: String(r.correct) }));
    q.appendChild(ans);
    if (r.explanation) q.appendChild(el('div', { class: 'ans', text: '解析：' + r.explanation }));
    window.SiyueQuestionMath?.render(q);
    return q;
  }

  function renderReport() {
    window.SiyuePlatform?.event('report_opened', { subject: state.subject });
    var sum = quiz && quiz.summary;
    if (!sum) { goStep(1); return; }
    var vol = currentVolume();
    var meta = subjectMeta(state.subject);
    var elapsed = (quiz.priorElapsed || 0) + (quiz.finishedAt || Date.now()) - quiz.startedAt;
    var coverage = W.coverage(quiz);
    var selectedMap = state.editionId ? (MAPPINGS[state.editionId]?.entries || []) : [];
    var mapped = new Map(selectedMap.map(function (entry) { return [entry.topicId, entry]; }));
    function topicVolume(t) {
      var entry = mapped.get(t.id);
      if (entry) return volumeOf(state.subject, entry.grade, entry.term).title;
      if (!t.grade) return '';
      var title = volumeOf(state.subject, t.grade, t.semester).title;
      return (state.editionId ? baseEdition(state.subject, t.grade) + '对照 · ' : '') + title;
    }
    var measured = coverage.direct.concat(coverage.prerequisites);
    var knownWeak = measured.filter(function (id) { return W.evidence(quiz.session, id).kind === 'weak'; });
    var pathShown = sum.path.filter(function (p) { return quiz.session.attempts[p.id]?.length; });
    var measuredRoots = W.weakRoots(graph, knownWeak);
    // A continuation cannot repeat a question. Offer a separate retest once
    // all questions for a pending point have been used in this session.
    var exhausted = new Set(coverage.pending.filter(function (id) {
      return !E.pickQuestion(graph, quiz.session, id, quiz.session.attempts[id].length + 1);
    }));
    var followUp = coverage.unasked.concat(coverage.pending.filter(function (id) { return !exhausted.has(id); }));
    var restIds = coverage.rest;
    var pendingLessons = state.editionId ? 0 : quiz.pool.filter(function (id) { return BY_ID[id] && pendingLesson(BY_ID[id]); }).length;
    var answered = quiz.session.answers.length;
    var skippedAnswers = quiz.session.answers.filter(function (a) { return a.result === 'skip'; }).length;
    var metaText = editionLabel() + (quiz.retest ? ' · 知识点专项复测' : '')
      + ' · 累计答了 ' + answered + ' 题' + (skippedAnswers ? '（含跳过 ' + skippedAnswers + ' 题）' : '') + ' · 作答用时 ' + fmtTime(elapsed);

    var head = el('div', { class: 'report-head' },
      el('div', { class: 'eyebrow', text: '诊断报告 · ' + new Date(quiz.finishedAt || Date.now()).toLocaleString('zh-CN', { hour12: false }) }),
      el('h1', { text: meta.name + ' · ' + vol.title }),
      el('div', { class: 'meta', text: metaText })
    );
    if (quiz.historySaved) {
      head.appendChild(el('a', { class: 'btn btn-sm register-student', href: 'children/history.html?child=guest&record=' + encodeURIComponent(W.historyKey(lastSaved)), text: '登记学生信息' }));
    } else {
      head.appendChild(el('p', { role: 'status', text: '诊断历史保存失败，请检查浏览器的本机存储空间。' }));
    }
    view.appendChild(head);
    if (quiz.saveFailed) view.appendChild(el('p', { class: 'hint', role: 'status', text: '浏览器未能保存本次报告，请在关闭页面前打印或存为 PDF。' }));

    window.SiyueReportInsights?.attach(view, {record:W.historyRecord(lastSaved, graph), owner:quiz.historySaved ? 'guest' : null,
      edges:RAW_DEPS, byId:BY_ID, questions:RAW_Q, base:''});

    /* 学习路径 */
    if (pathShown.length) {
      var pathPanel = el('details', { class: 'review report-print-detail' },
        el('summary', { text: '学习路径（' + pathShown.length + ' 个知识点）' })
      );
      var list = el('ul', { class: 'path-list' });
      pathShown.forEach(function (p, i) {
        var t = BY_ID[p.id] || { name: p.id };
        var volumeTitle = topicVolume(t);
        var nm = el('div', { class: 'nm', text: t.name });
        if (measuredRoots.includes(p.id)) nm.appendChild(el('span', { class: 'pill root', text: '优先复习', style: 'margin-left:6px' }));
        if (quiz.pool.includes(p.id)) nm.appendChild(el('span', { class: 'pill', text: '所选范围', style: 'margin-left:6px' }));
        list.appendChild(el('li', { class: 'path-item' },
          el('span', { class: 'no', text: String(i + 1) }),
          el('div', { class: 'body' }, nm, volumeTitle ? el('div', { class: 'where', text: volumeTitle }) : null),
          statusPill(W.evidence(quiz.session, p.id).kind)
        ));
      });
      pathPanel.appendChild(list);
      view.appendChild(pathPanel);
    }

    var byChapter = new Map();
    var testedSet = new Set(coverage.direct);
    var detail = el('details', { class: 'review coverage report-print-detail' },
      el('summary', { text: '诊断范围（所选 ' + quiz.pool.length + ' 个，已作答 ' + coverage.direct.length + ' 个）' }));
    var scope = ['抽到未答 ' + coverage.unasked.length, '尚待抽测 ' + restIds.length];
    if (coverage.prerequisites.length) scope.push('追问先修 ' + coverage.prerequisites.length);
    if (pendingLessons) scope.push('待确认教材课业 ' + pendingLessons);
    detail.appendChild(el('p', { class: 'hint', text: scope.join(' · ') }));
    var items = el('ul', { class: 'coverage-list' });
    quiz.pool.concat(coverage.prerequisites).forEach(function (id) {
      var t = BY_ID[id];
      if (!t) return;
      var ev = W.evidence(quiz.session, id);
      var inPool = quiz.pool.includes(id);
      var unit = mapped.get(id);
      var chapter = unit ? volumeOf(state.subject, unit.grade, unit.term).short + ' · ' + (unit.unit || unit.chapter) :
        (state.editionId ? '人教对照 · ' : '') + chapterOf(t).label;
      if (inPool) {
        var counts = byChapter.get(chapter) || { total: 0, direct: 0 };
        counts.total++;
        if (testedSet.has(id)) counts.direct++;
        byChapter.set(chapter, counts);
      }
      var questions = (quiz.session.attempts[id] || []).map(function (a) {
        return a.result === 'correct' ? '对' : a.result === 'skip' ? '跳过' : '错';
      });
      items.appendChild(el('li', null, el('span', null, t.name + (inPool ? '' : '（追问先修）')),
        statusPill(ev.kind), el('small', { text: questions.join('、') || (restIds.includes(id) ? '尚待抽测' : '尚无直接作答') })));
    });
    var tbl = el('table', { class: 'tbl' });
    tbl.appendChild(el('thead', null, el('tr', null, ['单元 / 章','所选','已作答'].map(function (label) {
      return el('th', { scope: 'col', text: label });
    }))));
    var tb = el('tbody');
    byChapter.forEach(function (c, name) {
      tb.appendChild(el('tr', null, el('th', { class: 'name', scope: 'row', text: name }),
        [c.total, c.direct].map(function (n) { return el('td', { class: 'num', text: String(n) }); })));
    });
    tbl.appendChild(tb);
    detail.appendChild(el('div', { class: 'tbl-wrap' }, tbl));
    detail.appendChild(items);
    view.appendChild(detail);

    /* 答题明细 */
    if (quiz.review.length) {
      var det = el('details', { class: 'review' });
      det.appendChild(el('summary', { text: '逐题作答与解析（' + quiz.review.length + ' 题）' }));
      var body = el('div', { class: 'review-body' });
      quiz.review.forEach(function (r, i) { body.appendChild(reviewItem(r, i)); });
      det.appendChild(body);
      view.appendChild(det);
    }

    /* 操作 */
    var retestIds = measured.filter(function (id) { return exhausted.has(id) || ['weak', 'shaky', 'skipped'].includes(W.evidence(quiz.session, id).kind); });
    var retestSkips = retestIds.filter(function (id) { return W.evidence(quiz.session, id).kind === 'skipped'; }).length;
    var retestLabel = exhausted.size ? '单独复测待确认或待巩固点' : retestSkips === retestIds.length ? '单独复测仅跳过的点' :
      retestSkips ? '单独复测待巩固或仅跳过的点' : '单独复测待巩固点';
    var acts = el('div', { class: 'report-actions' });
    if (followUp.length) {
      acts.appendChild(btn('补测未答或待确认（' + followUp.length + '）', {
        primary: !retestIds.length,
        onClick: function () {
          startQuiz(followUp, { continueFrom: quiz });
        }
      }));
    }
    if (retestIds.length) {
      acts.appendChild(btn(retestLabel + '（' + retestIds.length + '）', {
        primary: true,
        onClick: function () {
          state.selected = new Set(retestIds);
          startQuiz(retestIds, { retest: true, avoid: quiz.session.answers.map(function (a) { return a.qid; }) });
        }
      }));
    }
    if (restIds.length) {
      acts.appendChild(btn('接着测其余 ' + restIds.length + ' 个点', {
        onClick: function () {
          startQuiz(restIds, { continueFrom: quiz });
        }
      }));
    }
    acts.appendChild(btn('换一批知识点', { onClick: function () { goStep(4); } }));
    acts.appendChild(btn('从头再来', { onClick: function () {
      state.subject = null; state.grade = null; state.semester = null;
      state.editionId = null; state.selected = new Set(); quiz = null;
      goStep(1);
    } }));
    acts.appendChild(btn('打印 / 存 PDF', { onClick: function () { window.print(); } }));
    view.appendChild(acts);

  }

  var openedForPrint = [];
  window.addEventListener('beforeprint', function () {
    var closed = Array.from(view.querySelectorAll('.report-print-detail:not([open])'));
    closed.forEach(function (detail) { detail.open = true; });
    openedForPrint = openedForPrint.concat(closed);
  });
  window.addEventListener('afterprint', function () {
    openedForPrint.forEach(function (detail) { detail.open = false; });
    openedForPrint = [];
  });

  /* ------------------------------------------------------------ 恢复上次报告 */

  function openLastReport() {
    if (!lastSaved) return;
    ensureQuestionData().then(function () {
      useRoundQuestions(lastSaved.roundQuestions);
      state.subject = lastSaved.subject;
      state.grade = lastSaved.grade;
      state.semester = lastSaved.semester;
      state.editionId = lastSaved.editionId || null;
      buildGraph(state.subject);
      var session = lastSaved.session;
      var targets = lastSaved.targets || session.targets;
      var pool = lastSaved.pool || Array.from(new Set(targets.concat(lastSaved.rest || [])));
      var review = lastSaved.review || session.answers.map(function (answer) {
        var q = E.questionById(graph, answer.qid) || {};
        return { topicId: answer.id, topicName: BY_ID[answer.id]?.name || answer.id, qid: answer.qid,
          prompt: q.prompt || answer.prompt || '', correct: q.answer || '', explanation: q.explanation || '',
          your: answer.text || '', verdict: answer.result };
      });
      quiz = {
        session: session, review: review, current: null, summary: E.summarize(graph, session),
        startedAt: lastSaved.ts - (lastSaved.elapsed || 0), finishedAt: lastSaved.ts,
        priorElapsed: 0, targets: targets, rest: lastSaved.rest || [], pool: pool,
        before: lastSaved.before || 0, roundTargets: lastSaved.roundTargets || targets,
        retest: !!lastSaved.retest, plan: lastSaved.plan || null
      };
      quiz.runId = W.historyKey(lastSaved).slice('wizard|'.length);
      quiz.historySaved = window.SiyueChildren?.hasRecord('guest', W.historyKey(lastSaved)) || persistHistory(lastSaved);
      state.selected = new Set(quiz.pool);
      state.step = 6;
      render();
      window.scrollTo({ top: 0 });
    }).catch(function (err) {
      alert('读取上次报告失败：' + err.message);
    });
  }

  /* ------------------------------------------------------------ 启动 */

  window.addEventListener('error', function (e) {
    if (!TOPICS.length) renderError(e.message);
  });

  function renderError(msg) {
    clear(view);
    view.appendChild(el('div', { class: 'error-card' },
      el('p', null, '页面加载失败：', msg),
      el('p', { style: 'margin-top:8px' }, '请双击项目里的「启动知识诊断.command」，然后打开 ', el('a', { href: 'http://127.0.0.1:8010/', text: '本机知识诊断' }), '。')
    ));
  }

  boot().catch(function (err) {
    renderError(err.message);
  });
})();
