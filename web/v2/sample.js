/* 示例报告页：复用 v2/report-roles.js 的渲染器，喂一份内置示例数据。
   真实记录的入口在 v2/report.html?record=<id>，示例页不读接口、不需要登录态。
   三件套：家长版 / 学生版 / 老师版 同一份数据三种版式，?role= 可直达。 */
(function () {
  'use strict';
  var root = document.getElementById('rpt-root');
  if (!root) return;
  if (!window.SiyueReport || !window.SIYUE_SAMPLE) {
    root.innerHTML = '<div class="rpt-error">示例数据没加载成功，请刷新页面；如果仍然空白，说明 <b>v2/sample-demo.js</b> 没跟着发布。</div>';
    return;
  }

  var ROLES = ['parent', 'student', 'teacher'];

  /* 每版一句用法 + 一条硬提醒，和老板的《使用说明》一致 */
  var USAGE = {
    parent: {
      who: '发给家长',
      pages: '2 页 · A4 正反两面',
      line: '讲清「这次考得怎么样、丢的那几道为什么丢、现在在哪个班型」，不出现难题解析，避免家长越看越焦虑。',
      mark: '整份打印'
    },
    student: {
      who: '发给学生',
      pages: '8–9 页 · 先做后对',
      line: '前三部分是错题重做、同类题、解析答案；答案不展开就是练习册，解析留到下次课再给。',
      mark: '只打印到解析前'
    },
    teacher: {
      who: '任课老师自用',
      pages: '3 页 · 现场诊断',
      line: '17 题全量逐题性质、三类失分归因、层次定位与学习建议，不放错题解析和同类题。',
      mark: '整份打印'
    }
  };

  function readRole() {
    var p = new URLSearchParams(location.search);
    var r = p.get('role');
    return ROLES.indexOf(r) >= 0 ? r : 'parent';
  }

  var print = document.getElementById('rpt-print');
  if (print) print.addEventListener('click', function () { window.print(); });

  var note = document.getElementById('rpt-role-note');
  var usage = document.getElementById('rpt-usage');
  var usagePop = document.getElementById('usage-pop');

  /* 用法浮层：点空白处或按 Esc 收起，别挡着报告 */
  if (usagePop) {
    /* 窄屏浮层用 fixed，top 跟着图标量，避免压在切换按钮上 */
    function placeUsage() {
      if (!usagePop.open || !usage) return;
      if (!window.matchMedia('(max-width: 960px)').matches) { usage.style.top = ''; return; }
      var r = usagePop.getBoundingClientRect();
      usage.style.top = Math.round(r.bottom + 8) + 'px';
    }
    usagePop.addEventListener('toggle', placeUsage);
    window.addEventListener('resize', placeUsage);
    window.addEventListener('scroll', function () {
      if (usagePop.open && window.matchMedia('(max-width: 960px)').matches) usagePop.open = false;
    }, { passive: true });
    document.addEventListener('click', function (e) {
      if (usagePop.open && !usagePop.contains(e.target)) usagePop.open = false;
    });
    document.addEventListener('keydown', function (e) {
      if (usagePop.open && e.key === 'Escape') usagePop.open = false;
    });
  }

  function paintChrome(role) {
    var u = USAGE[role] || USAGE.parent;
    var btn = document.querySelector('[data-role-btn="' + role + '"]');
    if (note) {
      note.textContent = '示例数据 · ' + (btn ? btn.textContent : '') + ' · ' + u.pages;
    }
    if (usage) {
      usage.innerHTML = '<span class="who">' + u.who + '</span>' +
        '<span><b>' + u.pages + '</b><span class="mark">' + u.mark + '</span></span>' +
        '<span>' + u.line + '</span>';
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-role-btn]'), function (b) {
      var on = b.getAttribute('data-role-btn') === role;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-role-btn]'), function (b) {
    b.addEventListener('click', function () {
      var role = b.getAttribute('data-role-btn');
      try {
        window.SiyueReport.setRole(role, root);
      } catch (err) {
        root.innerHTML = '<div class="rpt-error"><b>切换版式失败：</b>' + String(err && err.message || err) + '</div>';
        return;
      }
      paintChrome(role);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  var role = readRole();
  try {
    window.SiyueReport.render(root, window.SIYUE_SAMPLE, { readonly: true, role: role });
    paintChrome(role);
  } catch (err) {
    root.innerHTML = '<div class="rpt-error"><b>排版失败：</b>' + String(err && err.message || err) + '</div>';
  }
})();
