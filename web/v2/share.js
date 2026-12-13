/* 免登录只读分享页：按 token 取单次诊断，用同一套报告渲染器展示（只读）。 */
(function (win) {
  'use strict';

  var base = win.location.pathname.replace(/\/$/, '');
  var root = document.getElementById('rpt-root');

  function fail(msg) {
    root.innerHTML = '<div class="share-error"><h1>打不开这份报告</h1><p>' +
      (msg || '链接可能已失效，或者创建者已经撤销分享。') + '</p></div>';
  }

  function bar() {
    var node = document.createElement('div');
    node.className = 'share-bar';
    node.innerHTML = '<span class="share-tag">只读分享</span>' +
      '<span class="share-note">本页只展示这一次试卷的诊断结果，不能修改。' +
      '建议用 Chrome / Edge 打开后按 Cmd + P 存为 PDF。</span>';
    return node;
  }

  function papers(record) {
    var pages = record.pages || {};
    var roles = [['original', '原卷'], ['student', '学生作答'], ['answer', '标准答案']];
    var has = roles.some(function (r) { return (pages[r[0]] || 0) > 0; });
    if (!has) return null;
    var box = document.createElement('details');
    box.className = 'share-papers';
    box.innerHTML = '<summary>查看三份卷面原图（原卷 / 学生作答 / 标准答案）</summary>';
    roles.forEach(function (pair) {
      var n = pages[pair[0]] || 0;
      if (!n) return;
      var sec = document.createElement('section');
      sec.className = 'paper-set';
      var head = document.createElement('h3');
      head.textContent = pair[1] + ' · ' + n + ' 页';
      sec.appendChild(head);
      for (var i = 1; i <= n; i++) {
        var img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = pair[1] + ' 第 ' + i + ' 页';
        img.src = base + '/file?role=' + pair[0] + '&page=' + i;
        sec.appendChild(img);
      }
      box.appendChild(sec);
    });
    return box;
  }

  function render(record) {
    if (!win.SiyueReport) { fail('报告组件没加载上，请刷新重试。'); return; }
    win.SiyueReport.render(root, record, { readonly: true, role: 'parent' });
    root.insertBefore(bar(), root.firstChild);
    var foot = document.createElement('p');
    foot.className = 'share-foot';
    foot.textContent = '思跃培优 · 学情诊断';
    var p = papers(record);
    if (p) root.appendChild(p);
    root.appendChild(foot);
  }

  fetch(base + '/data', { credentials: 'omit' }).then(function (res) {
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }).then(render).catch(function (err) {
    fail(err && err.message === '404' ? '' : '读取失败，请检查网络后重试。');
  });
})(window);
