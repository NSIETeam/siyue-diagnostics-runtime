/* 错题本页：按孩子查看诊断时答错 / 不会的题，可删除、清空，并打印成重做练习页。数据来自 assets/wrongbook.js（localStorage）。 */
(function () {
  'use strict';
  var CC = window.SiyueChildren;
  var CW = window.SiyueWrong;
  var GUEST = CW.GUEST;
  var SUBJECT_NAME = CW.SUBJECT_NAME;
  var picker = document.getElementById('picker');
  var content = document.getElementById('content');
  var childId = GUEST;
  var subjectSel = '';
  var answersShown = false;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function pad(n) { return ('0' + n).slice(-2); }
  function fmt(ts) {
    var d = new Date(ts);
    if (isNaN(d)) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function subjectName(key) { return SUBJECT_NAME[key] || key || '数学'; }
  function childName() {
    var c = childId !== GUEST ? CC.get(childId) : null;
    return c ? c.name : '';
  }

  function renderPicker(kids) {
    picker.textContent = '';
    var guestN = CW.count(GUEST);
    if (!kids.length && !guestN) return;
    if (kids.length) {
      var label = el('label', 'wb-field', '学生');
      label.setAttribute('for', 'kid-select');
      var sel = el('select');
      sel.id = 'kid-select';
      kids.forEach(function (c) {
        var o = el('option', null, c.name + '（' + c.grade + '）');
        o.value = c.id;
        sel.appendChild(o);
      });
      var g = el('option', null, '未建档时收集的（' + guestN + '）');
      g.value = GUEST;
      sel.appendChild(g);
      sel.value = childId;
      sel.addEventListener('change', function () {
        childId = sel.value;
        subjectSel = '';
        if (childId !== GUEST) CC.setCurrent(childId);
        history.replaceState(null, '', location.pathname + '?child=' + encodeURIComponent(childId));
        render();
      });
      label.appendChild(sel);
      picker.appendChild(label);
    }
    var manage = el('a', 'btn', '管理档案');
    manage.href = '../children/';
    picker.appendChild(manage);
  }

  function subjectFilter(subjects) {
    var lab = el('label', 'wb-field', '学科');
    lab.setAttribute('for', 'wb-subject');
    var sel = el('select');
    sel.id = 'wb-subject';
    var all = el('option', null, '全部');
    all.value = '';
    sel.appendChild(all);
    subjects.forEach(function (s) {
      var o = el('option', null, subjectName(s));
      o.value = s;
      sel.appendChild(o);
    });
    sel.value = subjectSel;
    sel.addEventListener('change', function () { subjectSel = sel.value; render(); });
    lab.appendChild(sel);
    picker.insertBefore(lab, picker.lastChild);

  }

  function toolbar(total, shown, printable) {
    var bar = el('div', 'wb-bar no-print');
    bar.appendChild(el('span', 'wb-total', subjectSel
      ? '共 ' + total + ' 题，当前显示 ' + shown + ' 题'
      : '共 ' + total + ' 题'));

    var print = el('button', 'primary', '打印练习页');
    print.type = 'button';
    print.id = 'wb-print';
    print.disabled = !printable;
    print.addEventListener('click', function () { window.SiyuePlatform?.event('wrongbook_printed', { count: shown }); window.print(); });
    bar.appendChild(print);

    var withAns = el('label', 'wb-check');
    var cb = el('input');
    cb.type = 'checkbox';
    cb.id = 'wb-print-answers';
    cb.disabled = !printable;
    cb.checked = document.body.classList.contains('print-answers');
    cb.addEventListener('change', function () { document.body.classList.toggle('print-answers', cb.checked); });
    withAns.appendChild(cb);
    withAns.appendChild(document.createTextNode(' 打印时附答案'));
    bar.appendChild(withAns);

    var clr = el('button', 'danger', '清空错题本');
    clr.type = 'button';
    clr.id = 'wb-clear';
    clr.addEventListener('click', function () {
      var who = childName();
      if (!confirm('清空' + (who ? '「' + who + '」的' : '') + '错题本里的全部 ' + total + ' 道题？清空后无法恢复。')) return;
      CW.clear(childId);
      subjectSel = '';
      render();
    });
    bar.appendChild(clr);
    return bar;
  }

  function badge(cls, text) { return el('span', 'wb-tag ' + cls, text); }

  function appendFigure(parent, svg, description) {
    if (typeof svg !== 'string' || !svg.startsWith('<svg')) return false;
    var img = el('img', 'wb-figure');
    img.alt = description;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    parent.appendChild(img);
    return true;
  }

  function questionCard(e, no) {
    var art = el('article', 'wb-card');
    var head = el('div', 'wb-q');
    head.appendChild(el('span', 'wb-no', no + '.'));
    head.appendChild(el('span', 'wb-prompt', e.prompt));
    art.appendChild(head);
    appendFigure(art, e.figure, '本题示意图');

    if (e.choices && e.choices.length) {
      var figuresOnly = e.hideChoiceText && e.choices.every(function (c) { return c.figure; });
      var ul = el('ul', 'wb-choices' + (figuresOnly ? ' wb-figure-options' : ''));
      e.choices.forEach(function (c) {
        var li = el('li', null, c.key + '. ');
        var hasImage = appendFigure(li, c.figure, '选项 ' + c.key + ' 示意图');
        if (!hasImage || !e.hideChoiceText) li.appendChild(document.createTextNode(c.text));
        ul.appendChild(li);
      });
      art.appendChild(ul);
    }
    art.appendChild(el('div', 'wb-write'));

    var info = el('div', 'wb-info no-print');
    var tags = el('div', 'wb-tags');
    tags.appendChild(badge(e.kind === 'skip' ? 'skip' : 'wrong', e.kind === 'skip' ? '不会' : '答错'));
    tags.appendChild(badge('count', '收集 ' + (e.count || 1) + ' 次'));
    tags.appendChild(el('span', 'wb-date', fmt(e.ts)));
    info.appendChild(tags);
    info.appendChild(el('p', 'wb-line', e.kind === 'skip' ? '学生作答：（点了「不会」）' : '学生作答：' + (e.chosen || '（空）')));
    info.appendChild(el('p', 'wb-line wb-right', '正确答案：' + e.answer));
    if (e.explanation) info.appendChild(el('p', 'wb-line wb-explain', '解析：' + e.explanation));
    var del = el('button', 'danger small', '删除');
    del.type = 'button';
    del.addEventListener('click', function () { CW.remove(childId, e.qid); render(); });
    info.appendChild(del);
    art.appendChild(info);
    window.SiyueQuestionMath?.render(art);
    return art;
  }

  function groupRows(rows) {
    var order = [];
    var by = {};
    rows.forEach(function (e) {
      var k = e.subject + '|' + (e.topicId || e.topic);
      if (!by[k]) { by[k] = { subject: e.subject, topic: e.topic || e.topicId, rows: [] }; order.push(k); }
      by[k].rows.push(e);
    });
    return order.map(function (k) { return by[k]; });
  }

  function render() {
    var kids = CC.list();
    if (childId === GUEST && kids.length && !CW.count(GUEST) && new URLSearchParams(location.search).get('child') !== GUEST) {
      var cur = CC.current();
      childId = (cur && cur.id) || kids[0].id;
    }
    renderPicker(kids);
    if (location.protocol === 'file:' || ['127.0.0.1', 'localhost'].includes(location.hostname)) {
      var learner = childId !== GUEST && CC.get(childId);
      var vocab = el('a', 'btn', '打开英语词汇考察');
      var link = 'http://127.0.0.1:4317/#vocabulary';
      if (learner) {
        var params = new URLSearchParams({ owner: learner.id, name: learner.name, grade: learner.grade });
        link += '/from-diagnostic?' + params.toString();
      }
      vocab.href = link;
      picker.appendChild(vocab);
    }
    window.ClassroomExchange?.mount(document.getElementById('wrong-exchange'), {
      owner: childId,
      name: childName() || '诊断未建档记录',
      onChange: render
    });
    content.textContent = '';
    var all = CW.list(childId);
    if (!all.length) {
      var empty = el('section', 'wb-empty no-print');
      empty.appendChild(el('h2', null, '还没有错题'));
      empty.appendChild(el('p', null, '诊断中答错或跳过的题目会出现在这里。'));
      var go = el('a', 'btn btn-primary no-print', '去做诊断');
      go.href = '../diagnose/';
      empty.appendChild(go);
      content.appendChild(empty);
      return;
    }
    var subjects = [];
    all.forEach(function (e) { if (subjects.indexOf(e.subject) < 0) subjects.push(e.subject); });
    if (subjectSel && subjects.indexOf(subjectSel) < 0) subjectSel = '';
    var rows = subjectSel ? all.filter(function (e) { return e.subject === subjectSel; }) : all;
    subjectFilter(subjects);
    function english(q) {
      return ['english', 'en', '英语', '英文'].indexOf(String(q.subject).trim().toLowerCase()) >= 0 ||
        ['wordmatch', 'word-defense', 'vocabplay', 'antura'].indexOf(q.topicId) >= 0;
    }
    var printable = rows.filter(function(q) { return !english(q); }).length;
    content.appendChild(toolbar(all.length, rows.length, printable));
    if (printable < rows.length) content.appendChild(el('p', 'no-print', '英语使用分课词汇考察单。'));

    var who = childName();
    var title = el('div', 'wb-print-title');
    title.appendChild(el('h2', null, '错题重做练习' + (who ? ' · ' + who : '')));
    title.appendChild(el('p', null, (subjectSel ? subjectName(subjectSel) + ' · ' : '') + '共 ' + printable + ' 题 · ' + fmt(Date.now()) +
      '　姓名：__________　得分：______'));
    if (printable) content.appendChild(title);

    var groups = groupRows(rows);
    var no = 0;
    var numbered = [];
    groups.forEach(function (g) {
      var sec = el('section', 'wb-group');
      if (g.rows.every(english)) sec.classList.add('no-print');
      sec.appendChild(el('h2', 'wb-group-title', subjectName(g.subject) + ' · ' + g.topic));
      g.rows.forEach(function (e) {
        if (!english(e)) no++;
        numbered.push({ no: english(e) ? '英语' : no, e: e });
        sec.appendChild(questionCard(e, english(e) ? '英语' : no));
      });
      content.appendChild(sec);
    });

    var sheet = el('section', 'wb-answers' + (answersShown ? ' shown' : ''));
    sheet.id = 'wb-answers';
    sheet.appendChild(el('h2', null, '参考答案'));
    var ol = el('ul', 'wb-answer-list');
    numbered.forEach(function (n) { ol.appendChild(el('li', english(n.e) ? 'no-print' : null, n.no + '. ' + n.e.answer)); });
    sheet.appendChild(ol);

    var toggle = el('button', 'no-print', answersShown ? '收起参考答案' : '查看参考答案');
    toggle.type = 'button';
    toggle.id = 'wb-toggle-answers';
    toggle.addEventListener('click', function () { answersShown = !answersShown; render(); });
    content.appendChild(el('div', 'wb-answers-toggle no-print')).appendChild(toggle);
    if (!printable) sheet.classList.add('no-print');
    content.appendChild(sheet);
  }

  function init() {
    var kids = CC.list();
    var want = new URLSearchParams(location.search).get('child');
    var cur = CC.current();
    childId = (want === GUEST && GUEST) || (want && CC.get(want) && want) || (cur && cur.id) || (kids[0] && kids[0].id) || GUEST;
    render();
  }
  init();
})();
