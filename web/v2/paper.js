/* 试卷诊断：三份上传 → 逐题核对 → 单次诊断报告 → 学生记录。
   判定结果存服务器（/diagnostics/api/paper/*），原图也一并存服务器。 */
(function (win) {
  'use strict';

  var API = 'api/paper/';
  var STORE_KEY = 'siyueChildren.v1';
  var MAX_EDGE = 1600;
  var JPEG_Q = 0.72;
  var REASONS = ['概念不清', '计算失误', '审题偏差', '步骤缺失', '时间不够', '书写不规范', '其他'];

  var state = {
    students: [],
    studentId: '',
    studentName: '',
    sessionId: '',
    scanRevision: '',
    pages: { original: [], student: [], answer: [] },
    view: 'original',
    page: 1,
    items: [],
    topics: null,
    report: null,
    autoBusy: false,
    autoTimer: null,
    uploads: 0,
    defType: '选择',
    defFull: 3
  };

  function $(sel) { return document.querySelector(sel); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  // Do not fall back to a previous teacher's unscoped storage if the platform script is missing.
  function store() {
    if (win.SiyueStorage) return win.SiyueStorage;
    var owner = $('meta[name="siyue-diagnostics-user"]');
    if (!owner || !owner.content) return win.sessionStorage;
    var prefix = 'diagnostics:' + owner.content + ':';
    return {
      getItem: function (key) { return win.localStorage.getItem(prefix + key); },
      setItem: function (key, data) { win.localStorage.setItem(prefix + key, data); },
      removeItem: function (key) { win.localStorage.removeItem(prefix + key); }
    };
  }
  function setStatus(node, text, bad) {
    if (!node) return;
    node.textContent = text || '';
    node.classList.toggle('is-bad', !!bad);
  }

  /* ---------- 学生 ---------- */
  /* 老版本档案存在 cnm 前缀的键里；首次打开时搬到新键，避免学员名册丢失。 */
  (function migrateOldKeys() {
    try {
      var s = store();
      var oldV = s.getItem('cnmChildren.v1');
      if (oldV !== null && s.getItem(STORE_KEY) === null) {
        s.setItem(STORE_KEY, oldV);
        s.removeItem('cnmChildren.v1');
      }
    } catch (e) { /* 忽略 */ }
  })();

  function readStudents() {
    try {
      var raw = store().getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      var list = data && Array.isArray(data.children) ? data.children : [];
      state.students = list.filter(function (c) { return c && c.id && c.name; });
    } catch (e) { state.students = []; }
    return state.students;
  }

  function createStudent() {
    var name = (win.prompt('学生姓名（最多 12 个字）') || '').trim();
    if (!name) return;
    var grade = (win.prompt('年级，如 初一 / 初二 / 高一') || '').trim();
    var data;
    try { data = JSON.parse(store().getItem(STORE_KEY) || 'null') || { v: 1, current: null, children: [] }; }
    catch (e) { data = { v: 1, current: null, children: [] }; }
    if (!Array.isArray(data.children)) data.children = [];
    var id = 's' + (win.crypto.randomUUID ? win.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
    data.children.push({ id: id, name: name.slice(0, 12), grade: grade, textbook: '', createdAt: new Date().toISOString() });
    try { store().setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { win.alert('浏览器不让写本地存储，学生没保存成功。'); return; }
    readStudents();
    renderStudents(id);
    onStudentChange();
  }

  function renderStudents(selected) {
    var sel = $('#student');
    sel.innerHTML = '';
    if (!state.students.length) {
      var empty = el('option', null, '还没有学生档案，先新建一个');
      empty.value = '';
      sel.appendChild(empty);
    }
    state.students.forEach(function (c) {
      var opt = el('option', null, c.name + (c.grade ? ' · ' + c.grade : ''));
      opt.value = c.id;
      sel.appendChild(opt);
    });
    var add = el('option', null, '＋ 新建学生…');
    add.value = '__new';
    sel.appendChild(add);
    if (selected) sel.value = selected;
  }

  function onStudentChange() {
    var sel = $('#student');
    if (sel.value === '__new') { createStudent(); return; }
    var hit = state.students.filter(function (c) { return c.id === sel.value; })[0];
    state.studentId = hit ? hit.id : '';
    state.studentName = hit ? hit.name : '';
    $('#student-hint').textContent = hit
      ? '当前学生：' + hit.name + (hit.grade ? '（' + hit.grade + '）' : '')
      : '学生从「学生档案」里选，也可以先建一个。';
    loadHistory();
  }

  /* ---------- 文件 → 页面图 ---------- */
  function loadScript(src) {
    if (src === 'assets/vendor/pdf.min.js' && win.pdfjsLib) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function imageToBlob(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('图片压缩失败')); }, 'image/jpeg', JPEG_Q);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('这张图读不出来')); };
      img.src = url;
    });
  }

  function pdfToBlobs(file) {
    return loadScript('assets/vendor/pdf.min.js').then(function () {
      if (!win.pdfjsLib) throw new Error('PDF 组件没加载上');
      win.pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdf.worker.min.js';
      return file.arrayBuffer();
    }).then(function (buffer) {
      return win.pdfjsLib.getDocument({ data: buffer }).promise;
    }).then(function (pdf) {
      var out = [];
      var chain = Promise.resolve();
      for (var i = 1; i <= pdf.numPages; i++) {
        (function (pageNo) {
          chain = chain.then(function () { return pdf.getPage(pageNo); }).then(function (page) {
            var base = page.getViewport({ scale: 1 });
            var viewport = page.getViewport({ scale: Math.min(2.4, MAX_EDGE / base.width) });
            var canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            return page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise.then(function () {
              return new Promise(function (resolve, reject) {
                canvas.toBlob(function (blob) {
                  if (!blob) { reject(new Error('PDF 页面转换失败，请重新上传。')); return; }
                  out.push(blob);
                  resolve(blob);
                }, 'image/jpeg', JPEG_Q);
              });
            });
          });
        })(i);
      }
      return chain.then(function () { return out; });
    });
  }

  function collectFiles(role, files) {
    var list = Array.prototype.slice.call(files);
    // A change to an empty FileList is a clear, never consent to reuse the old scan.
    state.pages[role] = [];
    updateDrop(role, 0, false);
    if (!list.length) return Promise.resolve([]);
    state.uploads += 1;
    $('#go-review').disabled = true;
    var chain = Promise.resolve();
    var out = [];
    list.forEach(function (file) {
      chain = chain.then(function () {
        if (/^application\/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) return pdfToBlobs(file);
        if (/^image\//i.test(file.type)) return imageToBlob(file).then(function (b) { return [b]; });
        throw new Error(file.name + ' 不是图片也不是 PDF');
      }).then(function (blobs) {
        blobs.forEach(function (b) { out.push(b); });
        updateDrop(role, out.length, true);
      });
    });
    return chain.then(function () {
      if (!out.length || out.some(function (blob) { return !blob; })) throw new Error('页面图片转换失败，请重新选择文件。');
      state.pages[role] = out;
      updateDrop(role, out.length, true);
      return out;
    }).catch(function (error) {
      updateDrop(role, 0, false);
      throw error;
    }).finally(function () {
      state.uploads -= 1;
      $('#go-review').disabled = state.uploads > 0;
    });
  }

  function updateDrop(role, count, filled) {
    var box = document.querySelector('.drop[data-role="' + role + '"]');
    if (!box) return;
    box.classList.toggle('is-filled', !!filled);
    box.querySelector('.drop-count').textContent = count ? count + ' 页' : '未选择';
  }

  /* ---------- 上传 ---------- */
  function api(path, opts) {
    opts = opts || {};
    return fetch(API + path, opts).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var message = t;
          try { var data = JSON.parse(t); message = data.error || data.message || t; } catch (ignore) { /* plain response */ }
          throw new Error(message || ('接口返回 ' + res.status));
        });
      }
      if (res.status === 204) return null;
      var type = res.headers.get('Content-Type') || '';
      return type.indexOf('json') >= 0 ? res.json() : res.text();
    });
  }

  function startSession() {
    var params = new URLSearchParams({
      student: state.studentId || '未命名',
      name: state.studentName || '未命名',
      title: $('#paper-title').value.trim() || defaultTitle(),
      subject: $('#subject').value,
      grade: (state.students.filter(function (c) { return c.id === state.studentId; })[0] || {}).grade || ''
    });
    return api('start?' + params.toString(), { method: 'POST', credentials: 'same-origin' });
  }

  function defaultTitle() {
    var d = $('#paper-date').value || new Date().toISOString().slice(0, 10);
    return d + ' 试卷';
  }

  function revisionQuery(revision) {
    return revision ? '&scanRevision=' + encodeURIComponent(revision) : '';
  }

  function uploadPages(statusNode, id) {
    var order = ['original', 'student', 'answer'];
    var total = order.reduce(function (n, r) { return n + state.pages[r].length; }, 0);
    var done = 0;
    var chain = Promise.resolve();
    order.forEach(function (role) {
      state.pages[role].forEach(function (blob, index) {
        chain = chain.then(function (revision) {
          return api('page?id=' + encodeURIComponent(id) + '&role=' + role + '&page=' + (index + 1) + '&ext=jpg' + revisionQuery(revision), {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob
          });
        }).then(function (data) {
          done += 1;
          setStatus(statusNode, '正在上传 ' + done + ' / ' + total + ' 页…');
          return data.scanRevision;
        });
      });
    });
    return chain;
  }

  /* ---------- 核对 ---------- */
  function enterReview() {
    if (state.uploads) { setStatus($('#status'), '正在转换上传文件，请稍候。'); return; }
    var missing = [];
    if (!state.pages.original.length) missing.push('原卷');
    if (!state.pages.student.length) missing.push('学生作答');
    if (!state.pages.answer.length) missing.push('标准答案');
    if (missing.length) { setStatus($('#status'), '还缺：' + missing.join('、'), true); return; }

    var btn = $('#go-review');
    btn.disabled = true;
    var inputs = document.querySelectorAll('.drop input');
    inputs.forEach(function (input) { input.disabled = true; });
    setStatus($('#status'), '正在创建本次诊断…');
    var request = ++recordRequestGeneration;
    startSession().then(function (data) {
      if (request !== recordRequestGeneration) return;
      state.sessionId = data.id;
      state.items = [];
      return uploadPages($('#status'), data.id);
    }).then(function (revision) {
      if (request !== recordRequestGeneration) return;
      state.scanRevision = revision;
      setStatus($('#status'), '三份已上传，开始核对。');
      $('#pane-compose').hidden = true;
      $('#pane-review').hidden = false;
      setStep(3);
      drawPage();
      drawItems();
      rememberRecord();
      loadHistory();
    }).catch(function (err) {
      setStatus($('#status'), err.message || '上传失败', true);
    }).finally(function () {
      btn.disabled = false;
      inputs.forEach(function (input) { input.disabled = false; });
    });
  }

  function drawPage() {
    var role = state.view;
    var pages = state.pages[role];
    var total = pages.length || 1;
    if (state.page > total) state.page = total;
    if (state.page < 1) state.page = 1;
    $('#page-label').textContent = state.page + ' / ' + total;
    var img = $('#page-image');
    var blob = pages[state.page - 1];
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    if (blob) {
      var url = URL.createObjectURL(blob);
      img.dataset.url = url;
      img.src = url;
    } else {
      img.removeAttribute('src');
      delete img.dataset.url;
    }
  }

  function blankItem(no) {
    return {
      n: no, topicId: '', topic: '', verdict: 'right', reason: '',
      type: state.defType, full: state.defFull, got: state.defFull,
      avg: null, level: '', mod: ''
    };
  }

  function addItem(no) {
    if (state.items.some(function (i) { return i.n === no; })) return;
    state.items.push(blankItem(no));
    drawItems();
  }

  /* 判定/满分变化时把得分顺手填对，老师仍可手改 */
  function syncGot(item) {
    if (item.autoGot === false) {
      item.verdict = scoreVerdict(item);
      return;
    }
    if (!validPoints(item.full) || item.full <= 0 || item.verdict === 'unknown') { item.got = null; return; }
    item.got = item.verdict === 'right' ? item.full
      : item.verdict === 'half' ? Math.ceil(Math.round(item.full * 100) / 2) / 100 : 0;
    if (item.verdict === 'half' && item.got === item.full) item.got = null;
  }

  function drawItems() {
    var list = $('#judge-list');
    list.innerHTML = '';
    if (!state.items.length) {
      var hint = el('div', 'judge-empty', '还没有题目。在下面填题号加一题，或用「按题号批量标对」。');
      list.appendChild(hint);
      return;
    }
    state.items.forEach(function (item, index) {
      var row = el('div', 'item');
      row.dataset.open = item.more ? '1' : '';
      row.dataset.needsReview = item.needsReview ? 'true' : 'false';
      row.dataset.number = item.n;

      /* 第一行：题号 · 题型 · 满分 · 判定 · 得分 · 删除 */
      var head = el('div', 'item-head');
      head.appendChild(el('div', 'no', item.n));

      var type = el('select', 'i-type');
      ['选择', '填空', '解答', '其他'].forEach(function (t) {
        var o = el('option', null, t); o.value = t;
        if (item.type === t) o.selected = true;
        type.appendChild(o);
      });
      type.addEventListener('change', function () { item.type = type.value; });
      head.appendChild(type);

      var fullWrap = el('label', 'i-num');
      fullWrap.appendChild(el('span', null, '满分'));
      var full = el('input');
      full.type = 'number'; full.min = '0.01'; full.max = '200'; full.step = '0.01';
      full.value = item.full == null ? '' : item.full;
      full.addEventListener('input', function () {
        var v = parseFloat(full.value);
        item.full = Number.isFinite(v) && v > 0 && v <= 200 ? v : null;
        syncGot(item);
        got.value = item.got == null ? '' : item.got;
        highlightVerdict();
      });
      fullWrap.appendChild(full);
      head.appendChild(fullWrap);

      var verdict = el('div', 'verdict');
      function highlightVerdict() {
        Array.prototype.forEach.call(verdict.children, function (c) {
          c.classList.toggle('is-on', c.dataset.v === item.verdict);
        });
      }
      [['right', '对'], ['half', '半对'], ['wrong', '错']].forEach(function (pair) {
        var b = el('button', null, pair[1]);
        b.type = 'button';
        b.dataset.v = pair[0];
        if (item.verdict === pair[0]) b.classList.add('is-on');
        b.addEventListener('click', function () {
          item.verdict = pair[0];
          Array.prototype.forEach.call(verdict.children, function (c) { c.classList.toggle('is-on', c === b); });
          item.autoGot = true;
          syncGot(item);
          got.value = item.got == null ? '' : item.got;
        });
        verdict.appendChild(b);
      });
      head.appendChild(verdict);

      var gotWrap = el('label', 'i-num');
      gotWrap.appendChild(el('span', null, '得分'));
      var got = el('input');
      got.type = 'number'; got.min = '0'; got.step = '0.01';
      got.value = item.got == null ? '' : item.got;
      got.addEventListener('input', function () {
        var v = parseFloat(got.value);
        item.got = Number.isFinite(v) && v >= 0 ? v : null;
        item.autoGot = false;
        syncGot(item);
        highlightVerdict();
      });
      gotWrap.appendChild(got);
      head.appendChild(gotWrap);

      var more = el('button', 'more', '⋯');
      more.type = 'button';
      more.title = '难度 / 班均';
      more.addEventListener('click', function () {
        item.more = !item.more;
        row.dataset.open = item.more ? '1' : '';
      });
      head.appendChild(more);

      var del = el('button', 'del', '×');
      del.type = 'button';
      del.title = '删掉这题';
      del.addEventListener('click', function () {
        state.items.splice(index, 1);
        drawItems();
      });
      head.appendChild(del);
      row.appendChild(head);

      /* 第二行：知识点 + 错因 */
      var mid = el('div', 'item-mid');
      var topic = el('input', 'i-topic');
      topic.type = 'text';
      topic.placeholder = '知识点（可搜索，如 相反数）';
      topic.value = item.topic;
      topic.setAttribute('list', 'topic-options');
      topic.addEventListener('input', function () {
        item.topic = topic.value;
        var hit = (state.topics || []).filter(function (t) { return t.n === topic.value; })[0];
        item.topicId = hit ? hit.i : '';
        item.mod = hit ? (hit.chapter || hit.domain || '') : item.mod;
      });
      mid.appendChild(topic);

      var reason = el('select', 'i-reason');
      var blank = el('option', null, '错因（可选）');
      blank.value = '';
      reason.appendChild(blank);
      REASONS.forEach(function (r) {
        var o = el('option', null, r); o.value = r;
        reason.appendChild(o);
      });
      reason.value = item.reason || '';
      reason.addEventListener('change', function () { item.reason = reason.value; });
      mid.appendChild(reason);
      row.appendChild(mid);

      /* 第三行：难度 + 班均（默认收起） */
      var extra = el('div', 'item-extra');
      var lv = el('select', 'i-level');
      [['', '未标注'], ['易', '易'], ['中', '中'], ['难', '难']].forEach(function (p) {
        var o = el('option', null, p[1]); o.value = p[0];
        if (item.level === p[0]) o.selected = true;
        lv.appendChild(o);
      });
      lv.addEventListener('change', function () { item.level = lv.value; });
      var lvWrap = el('label', 'i-num');
      lvWrap.appendChild(el('span', null, '难度'));
      lvWrap.appendChild(lv);
      extra.appendChild(lvWrap);

      var avgWrap = el('label', 'i-num');
      avgWrap.appendChild(el('span', null, '班均'));
      var avg = el('input');
      avg.type = 'number'; avg.min = '0'; avg.step = '0.01';
      avg.placeholder = '可留空';
      avg.value = item.avg == null ? '' : item.avg;
      avg.addEventListener('input', function () {
        var v = parseFloat(avg.value);
        item.avg = isFinite(v) ? v : null;
      });
      avgWrap.appendChild(avg);
      extra.appendChild(avgWrap);
      extra.appendChild(el('span', 'i-hint', '班均填了才会在报告里画班级对照线'));
      row.appendChild(extra);

      if (item.note || item.studentAnswer || item.expectedAnswer || item.needsReview) {
        var evidence = el('div', 'model-evidence');
        if (item.studentAnswer) evidence.appendChild(el('p', null, '学生作答　' + item.studentAnswer));
        if (item.expectedAnswer) evidence.appendChild(el('p', null, '标准答案　' + item.expectedAnswer));
        if (item.note) evidence.appendChild(el('p', null, item.note));
        if (item.needsReview) {
          evidence.appendChild(el('strong', null, '本题待核对'));
          var confirm = el('button', 'btn btn-ghost', '已核对分值与判定');
          confirm.type = 'button';
          confirm.addEventListener('click', function () {
            if (!validScore(item)) {
              setStatus($('#save-status'), '请先补全第 ' + item.n + ' 题的分值并核对判定，分数最多两位小数。', true);
              return;
            }
            item.needsReview = false;
            drawItems();
            setStatus($('#save-status'), '第 ' + item.n + ' 题已核对。');
          });
          evidence.appendChild(confirm);
        }
        row.appendChild(evidence);
      }

      list.appendChild(row);
    });
  }

  function bulkMark() {
    var range = (win.prompt('批量标对：填题号范围，如 1-15；也可以用逗号分隔 1,2,5', '1-10') || '').trim();
    if (!range) return;
    var numbers = [];
    range.split(/[,，、\s]+/).forEach(function (part) {
      var m = part.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
      if (m) {
        var a = +m[1], b = +m[2];
        for (var i = Math.min(a, b); i <= Math.max(a, b); i++) numbers.push(String(i));
      } else if (/^\S+$/.test(part)) {
        numbers.push(part);
      }
    });
    numbers.forEach(function (n) { if (!state.items.some(function (i) { return i.n === n; })) state.items.push(blankItem(n)); });
    drawItems();
  }

  function loadTopics() {
    if (state.topics) return Promise.resolve(state.topics);
    return fetch('data/topics.json').then(function (r) { return r.json(); }).then(function (list) {
      state.topics = list.map(function (t) {
        return { i: t.id || t.i, n: t.name || t.n, chapter: t.chapter || '', domain: t.domain || '' };
      });
      var dl = document.createElement('datalist');
      dl.id = 'topic-options';
      state.topics.slice(0, 4000).forEach(function (t) {
        if (!t.n) return;
        var o = document.createElement('option');
        o.value = t.n;
        dl.appendChild(o);
      });
      document.body.appendChild(dl);
      return state.topics;
    }).catch(function () { return []; });
  }

  /* ---------- 保存与报告 ---------- */
  function validPoints(value) {
    return Number.isFinite(value) && value >= 0 && value <= 200 && Math.round(value * 100) / 100 === value;
  }

  function scoreVerdict(item) {
    if (!validPoints(item.full) || !item.full || !validPoints(item.got) || item.got > item.full) return 'unknown';
    return item.got === item.full ? 'right' : item.got === 0 ? 'wrong' : 'half';
  }

  function validScore(item) {
    return item.verdict !== 'unknown' && item.verdict === scoreVerdict(item)
      && (item.avg == null || (validPoints(item.avg) && item.avg <= item.full));
  }

  function save() {
    if (!state.items.length) { setStatus($('#save-status'), '至少录一题再保存。', true); return; }
    var pending = state.items.find(function (item) { return item.needsReview || !validScore(item); });
    if (pending) { setStatus($('#save-status'), '第 ' + pending.n + ' 题还需核对分值和判定，分数最多两位小数。', true); return; }
    var btn = $('#save');
    var savedId = state.sessionId;
    var saveRequest = recordRequestGeneration;
    btn.disabled = true;
    setStatus($('#save-status'), '正在保存…');
    api('save?id=' + encodeURIComponent(savedId) + revisionQuery(state.scanRevision), {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verdicts: state.items.filter(function (i) { return i.n; }).map(function (i) {
          return {
            n: i.n, topic: i.topic, topicId: i.topicId, verdict: i.verdict, reason: i.reason,
            type: i.type, level: i.level, mod: i.mod,
            full: i.full, got: i.got, avg: i.avg, note: i.note || '', needsReview: !!i.needsReview,
            prompt: i.prompt || '', studentAnswer: i.studentAnswer || '', expectedAnswer: i.expectedAnswer || '', blank: i.blank
          };
        }),
        note: $('#paper-note').value.trim()
      })
    }).then(function () {
      setStatus($('#save-status'), '已保存。');
      return api('get?id=' + encodeURIComponent(savedId), { credentials: 'same-origin' });
    }).then(function (record) {
      if (saveRequest !== recordRequestGeneration || state.sessionId !== savedId) return;
      showReport(record);
      loadHistory();
    }).catch(function (err) {
      setStatus($('#save-status'), err.message || '保存失败', true);
    }).then(function () { btn.disabled = false; });
  }

  function pct(score, total) {
    if (!total) return 0;
    return Math.round((score / total) * 1000) / 10;
  }

  var importGeneration = 0;
  var recordRequestGeneration = 0;
  function clearAssessmentImport() {
    importGeneration += 1;
    var panel = $('#assessment-import');
    panel.hidden = true;
    panel.replaceChildren();
  }

  function showReport(record) {
    clearAssessmentImport();
    var generation = importGeneration;
    if (record.id && record.status === 'done' && $('meta[name="siyue-assessment-import"]')) {
      import('./assessment-import.js').then(function (module) {
        if (generation === importGeneration) module.mountAssessmentImport($('#assessment-import'), String(record.id), function () { return generation === importGeneration; });
      }).catch(function () { /* 可选功能不可用，不影响诊断报告 */ });
    }
    state.report = record;
    if (record.student && record.student !== state.studentId) {
      state.studentId = record.student;
      state.studentName = record.student_name || state.studentName;
      var sel = $('#student');
      var has = Array.prototype.some.call(sel.options, function (o) { return o.value === record.student; });
      if (has) sel.value = record.student;
      loadHistory();
    }
    var body = $('#report-body');
    body.innerHTML = '';
    var verdicts = (record.verdicts || []).map(function (item) {
      // Display historical scores consistently without rewriting saved grades.
      var verdict = scoreVerdict(item);
      return verdict === 'unknown' ? item : Object.assign({}, item, {verdict: verdict});
    });
    var score = record.score || 0;
    var total = record.total || verdicts.length;
    var rate = pct(score, total);

    var head = el('div', 'report-head');
    var left = el('div');
    left.appendChild(el('h2', null, record.title || '试卷诊断'));
    left.appendChild(el('div', 'meta',
      (record.student_name || '') + ' · ' + subjectName(record.subject) + ' · ' + (record.created_at || '').slice(0, 10)));
    if (record.note) left.appendChild(el('div', 'meta', '总评：' + record.note));
    var big = el('div', 'score-big', String(rate) + '%');
    big.appendChild(el('small', null, '得分 ' + score + ' / ' + total + ' 分'));
    head.appendChild(left);
    head.appendChild(big);
    body.appendChild(head);

    var cta = el('div', 'report-cta');
    var go = el('a', 'btn btn-primary', '生成完整诊断报告');
    go.href = 'v2/report.html?record=' + encodeURIComponent(record.id);
    cta.appendChild(go);
    cta.appendChild(el('span', 'hint', '报头、成绩速览、逐题明细、模块雷达、层次定位、错题解析、学习建议、巩固练习；可直接打印成 A4 PDF 或生成分享链接发家长。'));
    body.appendChild(cta);

    var wrong = verdicts.filter(function (v) { return v.verdict === 'wrong'; });
    var half = verdicts.filter(function (v) { return v.verdict === 'half'; });
    var right = verdicts.filter(function (v) { return v.verdict === 'right'; });

    var grid = el('div', 'report-grid');

    var summary = el('div', 'panel');
    summary.appendChild(el('h3', null, '这次卷子的情况'));
    var ul = el('ul');
    ul.appendChild(el('li', null, '共 ' + verdicts.length + ' 题：对 ' + right.length + '，半对 ' + half.length + '，错 ' + wrong.length));
    var weakest = {};
    verdicts.forEach(function (v) {
      if (v.verdict === 'right') return;
      var key = v.topic || '未标注知识点';
      weakest[key] = (weakest[key] || 0) + 1;
    });
    var top = Object.keys(weakest).sort(function (a, b) { return weakest[b] - weakest[a]; }).slice(0, 5);
    if (top.length) ul.appendChild(el('li', null, '最需要补的：' + top.map(function (k) { return k + '（' + weakest[k] + ' 题）'; }).join('、')));
    else ul.appendChild(el('li', null, '这次没有错题，可以试着加一档难度再测。'));
    summary.appendChild(ul);
    grid.appendChild(summary);

    var reasons = el('div', 'panel');
    reasons.appendChild(el('h3', null, '错因分布'));
    var counts = {};
    verdicts.forEach(function (v) {
      if (v.verdict === 'right') return;
      var r = v.reason || '未标注';
      counts[r] = (counts[r] || 0) + 1;
    });
    var ru = el('ul');
    var rk = Object.keys(counts);
    if (rk.length) rk.forEach(function (k) { ru.appendChild(el('li', null, k + '：' + counts[k] + ' 题')); });
    else ru.appendChild(el('li', null, '还没有标错因。'));
    reasons.appendChild(ru);
    grid.appendChild(reasons);
    body.appendChild(grid);

    var table = el('table', 'verdicts');
    var thead = el('thead');
    var tr = el('tr');
    ['题号', '判定', '知识点', '错因'].forEach(function (t) { tr.appendChild(el('th', null, t)); });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = el('tbody');
    verdicts.forEach(function (v) {
      var row = el('tr');
      row.appendChild(el('td', null, v.n));
      var label = v.verdict === 'right' ? '对' : v.verdict === 'half' ? '半对' : '错';
      var cell = el('td', 'v-' + v.verdict, label);
      row.appendChild(cell);
      var topicCell = el('td');
      if (v.topicId) {
        var a = el('a', null, v.topic || v.topicId);
        a.href = 'explore/#' + v.topicId;
        topicCell.appendChild(a);
      } else {
        topicCell.textContent = v.topic || '—';
      }
      row.appendChild(topicCell);
      row.appendChild(el('td', null, v.reason || '—'));
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    body.appendChild(table);

    $('#pane-review').hidden = true;
    $('#pane-compose').hidden = true;
    $('#pane-report').hidden = false;
    showShareState(record);
    setStep(4);
    $('#pane-report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function subjectName(code) {
    return ({ math: '数学', chinese: '语文', english: '英语', physics: '物理', chemistry: '化学', biology: '生物',
      history: '历史', geography: '地理', science: '科学', morality: '道德与法治' })[code] || '试卷';
  }

  /* ---------- 只读分享 ---------- */
  function showShareState(record) {
    var token = record.share_token || '';
    $('#share-create').hidden = !!token;
    $('#share-revoke').hidden = !token;
    $('#share-link').hidden = !token;
    $('#share-status').textContent = '';
    if (token) $('#share-url').value = win.location.origin + '/diagnostics/s/' + token;
  }

  function bindShare() {
    $('#share-create').addEventListener('click', function () {
      if (!state.report || !state.report.id) { setStatus($('#share-status'), '先保存这次诊断。', true); return; }
      var btn = this;
      btn.disabled = true;
      setStatus($('#share-status'), '正在生成…');
      api('share?id=' + encodeURIComponent(state.report.id), { method: 'POST', credentials: 'same-origin' })
        .then(function (data) {
          state.report.share_token = data.token;
          showShareState(state.report);
          setStatus($('#share-status'), '已生成，复制发给对方即可。');
        })
        .catch(function (err) { setStatus($('#share-status'), err.message || '生成失败', true); })
        .then(function () { btn.disabled = false; });
    });
    $('#share-revoke').addEventListener('click', function () {
      if (!state.report || !state.report.id) return;
      if (!win.confirm('撤销后这条链接立即失效，确定吗？')) return;
      var btn = this;
      btn.disabled = true;
      api('unshare?id=' + encodeURIComponent(state.report.id), { method: 'POST', credentials: 'same-origin' })
        .then(function () {
          state.report.share_token = '';
          showShareState(state.report);
          setStatus($('#share-status'), '已撤销。');
        })
        .catch(function (err) { setStatus($('#share-status'), err.message || '撤销失败', true); })
        .then(function () { btn.disabled = false; });
    });
    $('#share-copy').addEventListener('click', function () {
      var input = $('#share-url');
      input.select();
      var done = function () { setStatus($('#share-status'), '已复制。'); };
      if (win.navigator.clipboard && win.navigator.clipboard.writeText) {
        win.navigator.clipboard.writeText(input.value).then(done, function () { document.execCommand('copy'); done(); });
      } else { document.execCommand('copy'); done(); }
    });
  }

  /* ---------- 记录 ---------- */
  function loadHistory() {
    var box = $('#history-list');
    var sec = box.parentNode;
    if (!state.studentId) { box.innerHTML = ''; if (sec) sec.hidden = true; return; }
    if (sec) sec.hidden = false;
    api('list?student=' + encodeURIComponent(state.studentId), { credentials: 'same-origin' })
      .then(function (rows) {
        box.innerHTML = '';
        if (!rows.length) { box.innerHTML = '<p class="hint">这个学生还没有试卷诊断记录。</p>'; return; }
        rows.forEach(function (r) {
          var btn = el('button', 'rec');
          btn.type = 'button';
          btn.appendChild(el('b', null, r.title || '未命名试卷'));
          var pages = 0;
          try { var p = typeof r.pages === 'string' ? JSON.parse(r.pages) : (r.pages || {}); pages = (p.student || 0); } catch (e) { pages = 0; }
          btn.appendChild(el('small', null, (r.created_at || '').slice(0, 10) + ' · ' + subjectName(r.subject) + (pages ? ' · ' + pages + ' 页' : '')));
          if (r.status === 'done' && r.total) {
            btn.appendChild(el('div', 'rate', pct(r.score, r.total) + '%'));
          } else {
            btn.appendChild(el('div', 'rate', '未保存'));
          }
          btn.addEventListener('click', function () {
            clearAssessmentImport();
            var request = ++recordRequestGeneration;
            api('get?id=' + encodeURIComponent(r.id), { credentials: 'same-origin' })
              .then(function (record) { if (request === recordRequestGeneration) return record.status === 'done' ? showReport(record) : resumePaper(record); })
              .catch(function (error) { if (request === recordRequestGeneration) setStatus($('#status'), error.message, true); });
          });
          box.appendChild(btn);
        });
      })
      .catch(function () { box.innerHTML = '<p class="hint">记录没读出来。</p>'; });
  }

  /* ---------- 步骤条 ---------- */
  function setStep(n) {
    Array.prototype.forEach.call(document.querySelectorAll('#steps li'), function (li) {
      var step = +li.dataset.step;
      li.classList.toggle('is-on', step === n);
      li.classList.toggle('is-done', step < n);
    });
  }

  function rememberRecord() {
    var url = new URL(win.location.href);
    url.searchParams.set('record', state.sessionId);
    win.history.replaceState(null, '', url.href);
  }

  function setAutoBusy(busy) {
    state.autoBusy = busy;
    $('#auto-judge').disabled = busy;
    $('#save').disabled = busy;
  }

  function showAutoState(data) {
    if (data.status === 'running') {
      setAutoBusy(true);
      setStatus($('#judge-hint'), (data.message || '正在自动判题…') + (data.totalPages ? '（' + (data.completedPages || 0) + ' / ' + data.totalPages + ' 页）' : ''));
      clearTimeout(state.autoTimer);
      var id = state.sessionId;
      state.autoTimer = setTimeout(function () { pollAuto(id); }, 1200);
      return;
    }
    setAutoBusy(false);
    if (data.status === 'done') {
      (data.items || []).forEach(function (item) {
        if (!state.items.some(function (existing) { return existing.n === item.n; })) {
          var row = Object.assign(blankItem(item.n), {full: null, got: null, verdict: 'unknown', autoGot: false}, item);
          row.needsReview = item.needsReview !== false || !validScore(row);
          state.items.push(row);
        }
      });
      drawItems();
      var pending = state.items.filter(function (item) { return item.needsReview; }).length;
      setStatus($('#judge-hint'), '自动判题完成，共 ' + data.items.length + ' 题。' + (pending ? '其中 ' + pending + ' 题需要核对分值或卷面。' : '请核对后保存诊断。'));
    } else if (data.status === 'failed' || data.status === 'interrupted') {
      setStatus($('#judge-hint'), data.message || '本次判题未完成，可以重试。', true);
    }
  }

  function pollAuto(id) {
    if (id !== state.sessionId) return;
    return api('auto?id=' + encodeURIComponent(id) + revisionQuery(state.scanRevision), { credentials: 'same-origin' })
      .then(function (data) { if (id === state.sessionId) showAutoState(data); })
      .catch(function (error) {
        if (id !== state.sessionId) return;
        setAutoBusy(false);
        setStatus($('#judge-hint'), error.message + ' 点击自动判题可继续查看进度。', true);
      });
  }

  function resumePaper(record) {
    clearAssessmentImport();
    clearTimeout(state.autoTimer);
    state.sessionId = record.id;
    state.scanRevision = record.scanRevision;
    state.studentId = record.student;
    state.studentName = record.student_name;
    state.items = record.verdicts || [];
    var pages = record.pages || {};
    var generation = importGeneration;
    $('#paper-title').value = record.title || '';
    $('#subject').value = record.subject;
    setStatus($('#status'), '正在载入已上传的卷面…');
    return Promise.all(['original', 'student', 'answer'].map(function (role) {
      var requests = [];
      for (var page = 1; page <= (pages[role] || 0); page++) {
        requests.push(fetch(API + 'file?id=' + encodeURIComponent(record.id) + '&role=' + role + '&page=' + page, { credentials: 'same-origin' })
          .then(function (response) { if (!response.ok) throw new Error('卷面载入失败，请刷新重试。'); return response.blob(); }));
      }
      return Promise.all(requests);
    })).then(function (loadedPages) {
      if (generation !== importGeneration) return;
      ['original', 'student', 'answer'].forEach(function (role, index) { state.pages[role] = loadedPages[index]; });
      $('#pane-compose').hidden = true;
      $('#pane-report').hidden = true;
      $('#pane-review').hidden = false;
      state.page = 1;
      setStep(3);
      drawPage();
      drawItems();
      rememberRecord();
      setStatus($('#status'), '');
      return pollAuto(record.id);
    });
  }

  /* ---------- 绑定 ---------- */
  function bind() {
    $('#student').addEventListener('change', onStudentChange);
    Array.prototype.forEach.call(document.querySelectorAll('.drop input'), function (input) {
      input.addEventListener('change', function () {
        var role = input.closest('.drop').dataset.role;
        setStatus($('#status'), '正在处理 ' + role + ' 的文件…');
        input.disabled = true;
        collectFiles(role, input.files).then(function () {
          setStatus($('#status'), '');
          if (state.pages.original.length && state.pages.student.length && state.pages.answer.length) setStep(3);
          else setStep(2);
        }).catch(function (err) {
          input.value = '';
          setStatus($('#status'), err.message || '文件处理失败', true);
        }).finally(function () { input.disabled = false; });
      });
    });
    $('#go-review').addEventListener('click', enterReview);

    Array.prototype.forEach.call(document.querySelectorAll('.viewer-tabs button'), function (btn) {
      btn.addEventListener('click', function () {
        state.view = btn.dataset.view;
        state.page = 1;
        Array.prototype.forEach.call(document.querySelectorAll('.viewer-tabs button'), function (b) {
          b.classList.toggle('is-on', b === btn);
        });
        drawPage();
      });
    });
    $('#page-prev').addEventListener('click', function () { state.page -= 1; drawPage(); });
    $('#page-next').addEventListener('click', function () { state.page += 1; drawPage(); });

    $('#add-item').addEventListener('click', function () {
      var input = $('#add-no');
      var no = input.value.trim();
      if (!no) return;
      addItem(no);
      input.value = '';
      input.focus();
    });
    $('#add-no').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $('#add-item').click(); }
    });
    $('#all-right').addEventListener('click', bulkMark);
    $('#save').addEventListener('click', save);
    bindShare();

    /* 新加题的默认题型/满分，以及「满分应用到全部」 */
    var defType = $('#def-type');
    var defFull = $('#def-full');
    if (defType) defType.addEventListener('change', function () { state.defType = defType.value; });
    if (defFull) defFull.addEventListener('input', function () {
      var v = parseFloat(defFull.value);
      if (validPoints(v) && v > 0) state.defFull = v;
    });
    var applyAll = $('#apply-all');
    if (applyAll) applyAll.addEventListener('click', function () {
      var v = parseFloat(defFull ? defFull.value : '');
      if (!validPoints(v) || v <= 0) { win.alert('满分须大于 0 且不超过 200，最多两位小数。'); return; }
      state.defFull = v;
      state.items.forEach(function (item) {
        item.full = v;
        syncGot(item);
        item.type = item.type || state.defType;
      });
      drawItems();
    });

    $('#auto-judge').addEventListener('click', function () {
      if (!state.sessionId) { win.alert('先把三份传上去。'); return; }
      clearTimeout(state.autoTimer);
      setAutoBusy(true);
      setStatus($('#judge-hint'), '正在请求自动判题…');
      var requestedPaper = state.sessionId;
      api('auto?id=' + encodeURIComponent(requestedPaper) + revisionQuery(state.scanRevision), { method: 'POST', credentials: 'same-origin' })
        .then(function (data) { if (requestedPaper === state.sessionId) showAutoState(data); })
        .catch(function (error) {
          if (requestedPaper !== state.sessionId) return;
          setAutoBusy(false);
          setStatus($('#judge-hint'), error.message || '本次判题未完成，可以重试。', true);
        });
    });
  }

  function init() {
    readStudents();
    renderStudents();
    var today = new Date();
    $('#paper-date').value = today.toISOString().slice(0, 10);
    bind();
    loadTopics();
    onStudentChange();
    setStep(1);

    var params = new URLSearchParams(win.location.search);
    var openRecord = params.get('record');
    if (openRecord) {
      var request = ++recordRequestGeneration;
      api('get?id=' + encodeURIComponent(openRecord), { credentials: 'same-origin' })
        .then(function (record) { if (request === recordRequestGeneration) return record.status === 'done' ? showReport(record) : resumePaper(record); })
        .catch(function () { if (request === recordRequestGeneration) setStatus($('#status'), '这次诊断没读出来，可能已经被删除。', true); });
      return;
    }
    var pick = params.get('student');
    if (pick) {
      var hit = state.students.filter(function (c) { return c.id === pick; })[0];
      if (hit) { $('#student').value = hit.id; onStudentChange(); }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
