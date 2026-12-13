/* 学业诊断报告：按「老板版式」渲染单次试卷诊断。
   数据来源：/diagnostics/api/paper/get?id=<记录id> 返回的 record（含 verdicts 与 report 文本）。
   同一个渲染器也供免登录分享页复用（只读）。 */
(function (win) {
  'use strict';

  var API = 'api/paper/';
  var CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  var SUBJECTS = { math: '数学', chinese: '语文', english: '英语', physics: '物理', chemistry: '化学',
    biology: '生物', history: '历史', geography: '地理', science: '科学', morality: '道德与法治' };
  var SUBJECT_EN = { math: 'Math', chinese: 'Chinese', english: 'English', physics: 'Physics',
    chemistry: 'Chemistry', biology: 'Biology', history: 'History', geography: 'Geography',
    science: 'Science', morality: 'Civics' };
  var LEVEL_CLASS = { '易': 'b-easy', '中': 'b-mid', '难': 'b-hard' };

  var state = { record: null, report: null, questions: [], readonly: true, onChange: null };

  /* ---------------- 工具 ---------------- */
  function $(s, root) { return (root || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* 允许 **加粗**、`公式`、换行；其余一律转义 */
  function rich(s) {
    var t = esc(s);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    t = t.replace(/`([^`]+)`/g, '<span class="eq">$1</span>');
    t = t.replace(/\n/g, '<br>');
    return t;
  }
  function num(v, dflt) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : (dflt == null ? null : dflt);
  }
  function one(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function pf(n) { return one(n).replace(/\.0$/, ''); }
  function pct(a, b) { return b ? a / b * 100 : 0; }
  function todayCN(d) {
    d = d || new Date();
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }

  /* ---------------- 判定 → 逐题数据 ---------------- */
  function guessType(full) { return full >= 8 ? '解答' : '选择'; }

  function normalizeQuestions(record) {
    return (record.verdicts || []).map(function (v) {
      var verdict = v.verdict || 'right';
      var full = num(v.full, null);
      var type = v.type || '';
      if (full == null) full = type === '解答' ? 10 : 3;
      var got = num(v.got, null);
      if (got == null) got = verdict === 'right' ? full : verdict === 'half' ? Math.round(full / 2 * 10) / 10 : 0;
      return {
        no: v.n, type: type || guessType(full), know: v.topic || '未标注知识点',
        level: v.level || '中', full: full, got: Math.min(got, full), avg: num(v.avg, null),
        mod: v.mod || '', verdict: verdict, reason: v.reason || '', topicId: v.topicId || ''
      };
    });
  }

  /* ---------------- 报告初稿 ---------------- */
  function defaultBands(full) {
    if (Math.abs(full - 100) < 0.01) {
      return [{ name: 'A 班', min: 30, max: 60, desc: '夯实基础' },
        { name: 'S 班', min: 60, max: 80, desc: '把会做的做满' },
        { name: 'S+ 班', min: 80, max: 100, desc: '冲击压轴' }];
    }
    var f = function (r) { return Math.round(full * r * 10) / 10; };
    return [{ name: 'A 班', min: f(0.3), max: f(0.6), desc: '夯实基础' },
      { name: 'S 班', min: f(0.6), max: f(0.8), desc: '把会做的做满' },
      { name: 'S+ 班', min: f(0.8), max: full, desc: '冲击压轴' }];
  }

  function draft(record) {
    var qs = normalizeQuestions(record);
    var full = qs.reduce(function (s, q) { return s + q.full; }, 0);
    var date = (record.created_at || '').slice(0, 10);
    var meta = {
      name: record.student_name || '—',
      school: record.school || '',
      grade: record.grade || '',
      className: '',
      exam: record.title || (SUBJECTS[record.subject] || '') + '试卷诊断',
      date: date ? date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, function (_, y, m, d) {
        return y + ' 年 ' + (+m) + ' 月 ' + (+d) + ' 日';
      }) : todayCN()
    };
    var wrongs = qs.filter(function (q) { return q.got < q.full; }).map(function (q) {
      return {
        n: q.no, title: q.know, mine: '', right: '', know: '',
        levelDesc: '', errFlag: q.reason || '', errText: '', steps: '', tip: '', summary: ''
      };
    });
    return {
      meta: meta,
      full: full,
      classAvg: null,
      classSize: null,
      bands: defaultBands(full),
      wrongs: wrongs,
      advice: { goal: '', dims: [
        { idx: '一', title: '知识模块与题型', sub: '按失分从多到少排序 · 先补缺口最大的', items: [] },
        { idx: '二', title: '学习习惯', sub: '审题 → 答题 → 复查，三步都要落成动作', items: [] },
        { idx: '三', title: '解题方法', sub: '该用通法的地方别靠感觉，该用简法的地方别绕远', items: [] }
      ] },
      practice: []
    };
  }

  /* 把服务器上存的报告与默认结构合并，保证缺字段也能渲染 */
  function fillReport(record) {
    var base = draft(record);
    var r = record.report;
    if (!r || typeof r !== 'object') return base;
    var qs = normalizeQuestions(record);
    var out = {
      meta: Object.assign({}, base.meta, r.meta || {}),
      full: num(r.full, base.full) || base.full,
      classAvg: num(r.classAvg, null),
      classSize: num(r.classSize, null),
      bands: Array.isArray(r.bands) && r.bands.length >= 2 ? r.bands : base.bands,
      wrongs: Array.isArray(r.wrongs) ? r.wrongs : base.wrongs,
      advice: r.advice && typeof r.advice === 'object'
        ? { goal: r.advice.goal || '', dims: Array.isArray(r.advice.dims) && r.advice.dims.length ? r.advice.dims : base.advice.dims }
        : base.advice,
      practice: Array.isArray(r.practice) ? r.practice : []
    };
    // 新增的错题（判定改了）自动补进 wrongs
    qs.forEach(function (q) {
      if (q.got >= q.full) return;
      if (!out.wrongs.some(function (w) { return String(w.n) === String(q.no); })) {
        out.wrongs.push({ n: q.no, title: q.know, mine: '', right: '', know: '',
          levelDesc: '', errFlag: q.reason || '', errText: '', steps: '', tip: '', summary: '' });
      }
    });
    return out;
  }

  /* ---------------- 汇总 ---------------- */
  function summarize(qs) {
    var totalGot = 0, totalFull = 0, totalAvg = 0, avgKnown = 0;
    qs.forEach(function (q) {
      totalGot += q.got; totalFull += q.full;
      if (q.avg != null) { totalAvg += q.avg; avgKnown++; }
    });
    var lost = qs.filter(function (q) { return q.got < q.full; });
    return {
      qs: qs, totalGot: totalGot, totalFull: totalFull, totalAvg: totalAvg,
      avgKnown: avgKnown, lost: lost, rate: pct(totalGot, totalFull)
    };
  }

  function buildModules(qs) {
    var map = new Map();
    qs.forEach(function (q) {
      var key = q.mod || '其他';
      if (!map.has(key)) map.set(key, { name: key, got: 0, full: 0, avg: 0, hasAvg: false, n: 0 });
      var m = map.get(key);
      m.got += q.got; m.full += q.full; m.n++;
      if (q.avg != null) { m.avg += q.avg; m.hasAvg = true; }
    });
    var list = Array.from(map.values()).map(function (m) {
      return { name: m.name, got: m.got, full: m.full, n: m.n, hasAvg: m.hasAvg,
        rate: pct(m.got, m.full), avgRate: m.hasAvg ? pct(m.avg, m.full) : null };
    });
    if (list.length > 6) {
      list.sort(function (a, b) { return b.full - a.full; });
      var tail = list.slice(5);
      var merged = tail.reduce(function (acc, m) {
        acc.got += m.got; acc.full += m.full; acc.avg += m.avg; acc.n += m.n; acc.hasAvg = acc.hasAvg || m.hasAvg;
        return acc;
      }, { name: '其他模块', got: 0, full: 0, avg: 0, n: 0, hasAvg: false });
      merged.rate = pct(merged.got, merged.full);
      merged.avgRate = merged.hasAvg ? pct(merged.avg, merged.full) : null;
      list = list.slice(0, 5).concat([merged]);
    }
    return list;
  }

  function pickBand(bands, score) {
    var hit = bands.filter(function (b) { return score >= b.min && score < b.max; })[0];
    if (hit) return hit;
    return score >= bands[bands.length - 1].max ? bands[bands.length - 1] : bands[0];
  }

  /* ---------------- 渲染片段 ---------------- */
  function secHead(ord, title, note) {
    return '<section><div class="sec-head"><span class="sec-ord">' + ord + '、</span>' +
      '<div class="sec-title">' + esc(title) + '</div>' +
      (note ? '<div class="sec-note">' + note + '</div>' : '') + '</div>';
  }

  function viewHead(m) {
    var r = m.report, meta = r.meta;
    return '<header class="report-head">' +
      '<div class="head-top"><span class="eyebrow">' + esc(SUBJECT_EN[m.record.subject] || 'Academic') + ' Diagnostic Report</span>' +
      '<h1>' + esc(SUBJECTS[m.record.subject] || '学业') + '学业诊断报告</h1>' +
      '<div class="sub">' + esc(meta.exam) + '</div></div>' +
      '<div class="id-row">' +
        '<div class="id-cell"><div class="id-label">姓名 NAME</div><div class="id-value">' + esc(meta.name) + '</div></div>' +
        '<div class="id-cell"><div class="id-label">学校 SCHOOL</div><div class="id-value">' + esc(meta.school || '—') + '</div></div>' +
        '<div class="id-cell"><div class="id-label">年级 GRADE</div><div class="id-value">' + esc(meta.grade || '—') + '</div></div>' +
        '<div class="id-cell score"><div class="id-label">分数 SCORE</div><div class="id-value"><span>' +
          pf(m.totalGot) + '</span><small>/' + pf(m.totalFull) + '</small></div></div>' +
        '<div class="id-cell"><div class="id-label">报告日期 DATE</div><div class="id-value date">' + esc(meta.date) + '</div></div>' +
      '</div></header>';
  }

  function viewGlance(m) {
    var r = m.report;
    var diff = r.classAvg != null ? m.totalGot - r.classAvg : null;
    var band = r.bands && r.bands.length ? pickBand(r.bands, m.totalGot) : null;
    var cells = [
      { k: '本次总分', v: pf(m.totalGot) + '<em>/ ' + pf(m.totalFull) + '</em>', d: '得分率 ' + pf(m.rate) + '%', accent: true },
      { k: '班级平均分', v: r.classAvg != null ? one(r.classAvg) : '—',
        d: diff == null ? '未填写班均' : (diff >= 0 ? '高于班均 ' + one(diff) + ' 分' : '低于班均 ' + one(Math.abs(diff)) + ' 分') },
      { k: '层次定位', v: band ? band.name : '—', big: true, d: band ? band.min + '–' + band.max + ' 分区间' : '未设置分段' },
      { k: '失分题数', v: '<span style="color:var(--hard)">' + m.lost.length + '</span><em>题</em>', d: '共扣 ' + pf(m.totalFull - m.totalGot) + ' 分' }
    ];
    return secHead('一', '成绩速览', '全卷 ' + m.qs.length + ' 题 · 满分 ' + pf(m.totalFull) + ' 分') +
      '<div class="glance">' + cells.map(function (c) {
        return '<div class="stat' + (c.accent ? ' accent' : '') + '"><div class="k">' + c.k + '</div>' +
          '<div class="v"' + (c.big ? ' style="font-size:22px"' : '') + '>' + c.v + '</div>' +
          '<div class="d">' + c.d + '</div></div>';
      }).join('') + '</div></section>';
  }

  function viewTable(m) {
    var rows = m.qs.map(function (q) {
      var r = pct(q.got, q.full);
      return '<tr class="' + (q.got < q.full ? 'row-wrong' : '') + '">' +
        '<td class="c-no">' + esc(q.no) + '</td>' +
        '<td class="c-type">' + esc(q.type) + '</td>' +
        '<td class="c-know">' + esc(q.know) + '</td>' +
        '<td><span class="badge ' + (LEVEL_CLASS[q.level] || 'b-mid') + '">' + esc(q.level) + '</span></td>' +
        '<td class="num"><span class="got' + (q.got === 0 ? ' zero' : '') + '">' + pf(q.got) + '</span> <span class="of">/ ' + pf(q.full) + '</span></td>' +
        '<td class="num">' + (q.avg != null ? '<span style="color:var(--ink-2)">' + one(q.avg) + '</span> <span class="of">/ ' + pf(q.full) + '</span>' : '<span class="of">—</span>') + '</td>' +
        '<td class="rate-cell"><span class="ratebar"><i style="width:' + r.toFixed(1) + '%"></i></span>' +
        '<span style="font-size:12.5px;color:' + (r < 60 ? 'var(--hard)' : 'var(--ink-2)') + ';font-weight:600">' + pf(r) + '%</span></td></tr>';
    }).join('');
    var foot = '<tr><td colspan="4">合计</td>' +
      '<td class="num">' + pf(m.totalGot) + ' <span class="of">/ ' + pf(m.totalFull) + '</span></td>' +
      '<td class="num">' + (m.avgKnown ? one(m.totalAvg) + ' <span class="of">/ ' + pf(m.totalFull) + '</span>' : '<span class="of">—</span>') + '</td>' +
      '<td class="rate-cell"><span class="ratebar"><i style="width:' + m.rate.toFixed(1) + '%"></i></span>' +
      '<span style="font-size:12.5px">' + pf(m.rate) + '%</span></td></tr>';
    return secHead('二', '逐题得分明细', '底纹标出的题目为失分题') +
      '<div class="table-wrap"><table><thead><tr>' +
      '<th style="width:64px">题号</th><th style="width:74px">题型</th><th>知识点</th><th style="width:66px">难度</th>' +
      '<th style="width:92px;text-align:right">你的得分</th><th style="width:96px;text-align:right">总体平均</th>' +
      '<th style="width:126px">本题得分率</th></tr></thead><tbody>' + rows + '</tbody><tfoot>' + foot + '</tfoot></table></div></section>';
  }

  function viewRadar(m, modules) {
    if (!modules.length) return '';
    var W = 600, H = 500, cx = 292, cy = 248, R = 152;
    var n = modules.length;
    function ang(i) { return (-90 + i * 360 / n) * Math.PI / 180; }
    function pt(i, v) { var a = ang(i), r = R * v / 100; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
    function poly(vals) { return vals.map(function (v, i) { return pt(i, v).map(function (x) { return x.toFixed(1); }).join(','); }).join(' '); }

    var grid = '', rings = [20, 40, 60, 80, 100];
    rings.forEach(function (rr) {
      var outer = rr === 100;
      grid += '<polygon points="' + Array.from({ length: n }, function (_, i) {
        return pt(i, rr).map(function (x) { return x.toFixed(1); }).join(',');
      }).join(' ') + '" fill="' + (outer ? '#FFFBF6' : 'none') + '" stroke="#EFE0CE" stroke-width="' + (outer ? 1.4 : 1) + '"' +
        (outer ? '' : ' stroke-dasharray="3 3"') + '/>';
    });
    var spokes = '';
    for (var i = 0; i < n; i++) {
      var p = pt(i, 100);
      spokes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="#EFE0CE" stroke-width="1"/>';
    }
    var ticks = '';
    [20, 40, 60, 80].forEach(function (rr) {
      var y = cy - R * rr / 100;
      ticks += '<text x="' + (cx - 9) + '" y="' + (y + 3.2) + '" text-anchor="end" font-size="9.5" fill="#B7A38C" stroke="#FFFFFF" stroke-width="3" paint-order="stroke" stroke-linejoin="round">' + rr + '</text>';
    });
    var hasAvg = modules.some(function (m2) { return m2.avgRate != null; });
    var avgPts = hasAvg ? poly(modules.map(function (m2) { return m2.avgRate == null ? 0 : m2.avgRate; })) : '';
    var myPts = poly(modules.map(function (m2) { return m2.rate; }));
    var dots = modules.map(function (m2, k) {
      var d = pt(k, m2.rate);
      return '<circle cx="' + d[0].toFixed(1) + '" cy="' + d[1].toFixed(1) + '" r="4.6" fill="#F97316" stroke="#fff" stroke-width="2"/>';
    }).join('');
    var labels = modules.map(function (m2, k) {
      var a = ang(k), lx = cx + (R + 34) * Math.cos(a), ly = cy + (R + 34) * Math.sin(a);
      var cosv = Math.cos(a), anchor = 'middle';
      if (cosv > 0.3) anchor = 'start'; else if (cosv < -0.3) anchor = 'end';
      var dy = 0;
      if (Math.sin(a) < -0.5) dy = -10; else if (Math.sin(a) > 0.5) dy = 14;
      return '<text x="' + lx.toFixed(1) + '" y="' + (ly + dy).toFixed(1) + '" text-anchor="' + anchor + '" font-size="13" font-weight="700" fill="#2A1B0E" font-family="\'PingFang SC\',sans-serif">' + esc(m2.name) + '</text>' +
        '<text x="' + lx.toFixed(1) + '" y="' + (ly + dy + 16).toFixed(1) + '" text-anchor="' + anchor + '" font-size="12" font-weight="700" fill="' + (m2.rate < 50 ? '#B33A16' : '#E2570B') + '">' + pf(m2.rate) + '%</text>';
    }).join('');

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="display:block;max-width:620px;margin:0 auto" role="img" aria-label="模块得分率雷达图">' +
      grid + spokes + ticks +
      (hasAvg ? '<polygon points="' + avgPts + '" fill="rgba(150,132,110,.06)" stroke="#A89684" stroke-width="1.8" stroke-dasharray="6 5" stroke-linejoin="round"/>' : '') +
      '<polygon points="' + myPts + '" fill="rgba(249,115,22,.18)" stroke="#E2570B" stroke-width="2.6" stroke-linejoin="round"/>' +
      dots + labels + '</svg>';

    var legend = '<div class="legend"><div class="lg-item"><div class="lg-line">' +
      '<svg viewBox="0 0 30 14"><line x1="1" y1="7" x2="29" y2="7" stroke="#E2570B" stroke-width="2.6" stroke-linecap="round"/><circle cx="15" cy="7" r="3.6" fill="#F97316" stroke="#fff" stroke-width="1.6"/></svg>' +
      '</div><div class="lg-text"><b>本人得分率（实线）</b><span>各模块的实际掌握程度</span></div></div>' +
      (hasAvg ? '<div class="lg-item"><div class="lg-line"><svg viewBox="0 0 30 14"><line x1="1" y1="7" x2="29" y2="7" stroke="#A89684" stroke-width="2" stroke-dasharray="4 3.4" stroke-linecap="round"/></svg></div>' +
        '<div class="lg-text"><b>班级平均得分率（虚线）</b><span>作为横向参照的水平线</span></div></div>' : '') + '</div>';

    var list = '<ul class="modlist">' + modules.map(function (m2) {
      var d = m2.avgRate != null ? m2.rate - m2.avgRate : null;
      var arrow = d == null ? '' : (d >= 0 ? '<span class="delta up">▲' + pf(d) + '</span>' : '<span class="delta down">▼' + pf(Math.abs(d)) + '</span>');
      return '<li><span class="mname">' + esc(m2.name) + '</span><span class="mval ' + (m2.rate < 55 ? 'low' : 'hi') + '">' + pf(m2.rate) + '%' + arrow + '</span></li>';
    }).join('') + '</ul>';

    return secHead('三', '模块得分率雷达图', hasAvg ? '实线为本人 · 虚线为班级平均' : '按知识模块汇总') +
      '<div class="card"><div class="radar-flex"><div class="radar-box"><div>' + svg + '</div></div>' +
      '<div class="radar-side">' + legend + list + '</div></div></div></section>';
  }

  function viewBand(m) {
    var r = m.report;
    if (!r.bands || r.bands.length < 2) return '';
    var bands = r.bands, min = bands[0].min, max = bands[bands.length - 1].max, span = max - min || 1;
    var cls = ['seg-a', 'seg-b', 'seg-c'];
    var track = bands.map(function (b, i) {
      var grow = (b.max - b.min) / span * 100;
      var edge = (i === 0 ? ' first' : '') + (i === bands.length - 1 ? ' last' : '');
      return '<div class="band-seg ' + (cls[i] || 'seg-b') + edge + '" style="flex:0 0 ' + grow.toFixed(2) + '%">' +
        esc(b.name) + ' · ' + b.min + '–' + b.max + ' 分</div>';
    }).join('') + '<div class="marker" style="left:' + Math.max(0, Math.min(100, (m.totalGot - min) / span * 100)).toFixed(2) + '%">' +
      '<i></i><div class="flag">' + pf(m.totalGot) + ' 分</div></div>';

    var scale = bands.map(function (b) {
      return '<span style="left:' + ((b.min - min) / span * 100).toFixed(2) + '%">' + b.min + '</span>';
    }).join('') + '<span style="left:100%">' + max + '</span>';

    var band = pickBand(bands, m.totalGot);
    var next = bands.filter(function (b) { return b.min > m.totalGot; }).sort(function (a, b) { return a.min - b.min; })[0];
    var gap = next ? next.min - m.totalGot : 0;
    var lostTxt = m.lost.map(function (q) { return '第 ' + q.no + ' 题（扣 ' + pf(q.full - q.got) + ' 分）'; }).join('、');
    var note = '本次总分 <b>' + pf(m.totalGot) + '</b> 分，落在 <b>' + esc(band.name) + '</b> 区间（' + band.min + '–' + band.max + ' 分）。' +
      (next
        ? '距 ' + esc(next.name) + ' 线（' + next.min + ' 分）还差 <b>' + pf(gap) + ' 分</b>' +
          (lostTxt ? '，本卷失分集中在：' + esc(lostTxt) + '，合计扣 ' + pf(m.totalFull - m.totalGot) + ' 分。' : '。')
        : '已进入最高层次，下一阶段的重点是把压轴题的解答过程写完整、写严谨。') +
      (band.desc ? '<br>该层次的训练重点是：<b>' + esc(band.desc) + '</b>。' : '');

    return secHead('四', '层次定位', '按本次总分划分') +
      '<div class="card"><div class="band-wrap"><div class="band-track">' + track + '</div>' +
      '<div class="band-scale">' + scale + '</div></div>' +
      '<div class="band-note">' + note + '</div></div></section>';
  }

  function stepsHtml(steps) {
    var lines = String(steps || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (!lines.length) return '';
    return '<ol class="points">' + lines.map(function (line) {
      var hit = line.match(/^([^：:|]{1,22})[：:]\s*(.+)$/);
      if (hit) return '<li><b>' + esc(hit[1].replace(/[。.]$/, '')) + '。</b>' + rich(hit[2]) + '</li>';
      return '<li>' + rich(line.replace(/^[\d]+[.、)）]\s*/, '')) + '</li>';
    }).join('') + '</ol>';
  }

  function viewWrongs(m) {
    var r = m.report;
    var cards = (r.wrongs || []).slice();
    cards.sort(function (a, b) {
      var qa = m.qs.filter(function (q) { return String(q.no) === String(a.n); })[0] || { full: 0, got: 0 };
      var qb = m.qs.filter(function (q) { return String(q.no) === String(b.n); })[0] || { full: 0, got: 0 };
      return (qb.full - qb.got) - (qa.full - qa.got);
    });
    if (!cards.length) return '';

    var html = cards.map(function (w, i) {
      var q = m.qs.filter(function (q2) { return String(q2.no) === String(w.n); })[0] || {};
      var full = q.full != null ? q.full : null, got = q.got != null ? q.got : null;
      var meta = [];
      if (q.type) meta.push(esc(q.type));
      if (full != null) meta.push(pf(full) + ' 分');
      meta.push('难度 <b>' + esc(q.level || '中') + '</b>');
      if (got != null) meta.push('得 <b>' + pf(got) + '</b> / ' + pf(full) + ' 分');

      var body = '';
      body += '<div class="step"><div class="step-b"><div class="lb">【题目】</div><div class="q-text">' +
        (w.question ? rich(w.question) : '见原卷<b>第 ' + esc(w.n) + ' 题</b>') + '</div></div></div>';

      if (w.mine || w.right) {
        body += '<div class="step"><div class="step-b"><div class="lb">【你的答案 / 正确答案】</div><div class="ans-pair">' +
          '<div class="ans-box ans-mine"><span class="lb">你的答案</span><span class="v">' + (w.mine ? rich(w.mine) : '—') + '</span></div>' +
          '<div class="ans-box ans-right"><span class="lb">正确答案</span><span class="v">' + (w.right ? rich(w.right) : '—') + '</span></div>' +
          '</div></div></div>';
      }
      if (w.know) body += '<div class="step"><div class="step-b"><div class="lb">【题目考点】</div><div class="txt">' + rich(w.know) + '</div></div></div>';
      if (w.levelDesc) body += '<div class="step"><div class="step-b"><div class="lb">【题目难度】</div><div class="txt">' +
        '<span class="badge ' + (LEVEL_CLASS[q.level] || 'b-mid') + '">' + esc(q.level || '中') + '</span>　' + rich(w.levelDesc) + '</div></div></div>';
      if (w.errText || w.errFlag) body += '<div class="step"><div class="step-b"><div class="lb">【错误点】</div><div class="txt">' +
        (w.errFlag ? '<span class="err-flag">' + esc(w.errFlag) + '</span>' : '') + rich(w.errText || '') + '</div></div></div>';
      var st = stepsHtml(w.steps);
      if (st || w.tip) body += '<div class="step"><div class="step-b"><div class="lb">【解析过程】</div>' + st +
        (w.tip ? '<div class="tip">' + rich(w.tip) + '</div>' : '') + '</div></div>';
      if (w.summary) body += '<div class="step"><div class="step-b"><div class="lb">【总结】</div><div class="txt">' + rich(w.summary) + '</div></div></div>';

      return '<div class="wrong-card"><div class="wrong-head"><span class="wtag">错题 ' + (i + 1) + '</span>' +
        '<span class="wtitle">第 ' + esc(w.n) + ' 题 · ' + esc(w.title || q.know || '') + '</span>' +
        '<span class="wmeta">' + meta.map(function (t) { return '<span>' + t + '</span>'; }).join('') + '</span></div>' +
        '<div class="wrong-body">' + body + '</div></div>';
    }).join('');

    var note = '全卷 ' + m.lost.length + ' 题失分 · 共扣 ' + pf(m.totalFull - m.totalGot) + ' 分 · 下列为 ' + cards.length + ' 道重点错题';
    return secHead('五', '错题分析', note) + html + '</section>';
  }

  function lossPanel(title, sub, rows, foot) {
    var max = Math.max.apply(null, [1].concat(rows.map(function (r) { return r.v; })));
    var body = rows.map(function (r) {
      var none = r.v === 0;
      var w = none ? 100 : Math.max(5, r.v / max * 100);
      return '<div class="loss-row"><span class="loss-name" title="' + esc(r.name) + '">' + esc(r.name) + '</span>' +
        '<span class="loss-track' + (none ? ' none' : '') + '"><i class="loss-fill" style="width:' + w.toFixed(1) + '%"></i></span>' +
        '<span class="loss-val' + (none ? ' safe' : '') + '">' + (none ? '0 分' : pf(r.v) + ' 分') + '</span></div>';
    }).join('');
    return '<div class="loss-panel"><div class="lp-title">' + title + '<small>' + sub + '</small></div>' + body +
      '<div class="lp-total">' + foot + '</div></div>';
  }

  function viewAdvice(m) {
    var r = m.report, adv = r.advice;
    if (!adv || !Array.isArray(adv.dims) || !adv.dims.some(function (d) { return (d.items || []).length; })) return '';

    var modLoss = new Map(), typeLoss = new Map();
    m.qs.forEach(function (q) {
      var l = q.full - q.got;
      modLoss.set(q.mod || '其他', (modLoss.get(q.mod || '其他') || 0) + l);
      typeLoss.set(q.type || '未分类', (typeLoss.get(q.type || '未分类') || 0) + l);
    });
    function rank(map) {
      return Array.from(map.entries()).map(function (kv) { return { name: kv[0], v: kv[1] }; })
        .sort(function (a, b) { return b.v - a.v; });
    }
    var totalLost = m.totalFull - m.totalGot;
    var modRows = rank(modLoss), typeRows = rank(typeLoss);
    var topMods = modRows.slice(0, 2).filter(function (x) { return x.v > 0; });
    var topModsTxt = topMods.map(function (x) { return esc(x.name) + '（' + pf(x.v) + ' 分）'; }).join('、');
    var topType = typeRows[0] || { name: '—', v: 0 };

    function itemsHtml(items) {
      return '<div class="advice">' + items.map(function (it, i) {
        var rank2 = it.rank || i + 1;
        return '<div class="adv"><h3><span class="ord">' + rank2 + '.</span>' + esc(it.title || '') +
          (it.tag ? '<span class="tag">' + esc(it.tag) + '</span>' : '') +
          (it.sevText ? '<span class="sev sev-' + (it.sev == null ? 1 : it.sev) + '">' + esc(it.sevText) + '</span>' : '') +
          '</h3>' + (it.desc ? '<p>' + rich(it.desc) + '</p>' : '') +
          (it.act ? '<div class="act">▸ 建议动作：' + rich(it.act) + '</div>' : '') + '</div>';
      }).join('') + '</div>';
    }

    var dims = adv.dims.map(function (d, i) {
      var extra = '';
      if (i === 0 && totalLost > 0) {
        extra = '<div class="loss-grid">' +
          lossPanel('知识模块失分', '从多到少', modRows,
            '合计失分 <b>' + pf(totalLost) + '</b> 分' + (topModsTxt ? '；缺口最大的是 ' + topModsTxt + '。' : '。')) +
          lossPanel('题型失分', '从多到少', typeRows,
            '失分最多的题型是 <b>' + esc(topType.name) + '</b>，占全部失分的 ' + pf(pct(topType.v, totalLost)) + '%。') +
          '</div>';
      }
      return '<div class="dim"><div class="dim-head"><div class="dim-title">维度' + esc(d.idx || '') + ' · ' + esc(d.title || '') + '</div>' +
        (d.sub ? '<div class="dim-sub">' + esc(d.sub) + '</div>' : '') + '</div>' +
        '<div class="dim-body">' + extra + itemsHtml((d.items || []).slice().sort(function (a, b) { return (a.rank || 9) - (b.rank || 9); })) + '</div></div>';
    }).join('');

    return secHead('六', '学习建议', '按失分优先级排序') + dims +
      (adv.goal ? '<div class="adv-note">' + rich(adv.goal) + '</div>' : '') + '</section>';
  }

  function viewPractice(m) {
    var list = m.report.practice || [];
    if (!list.length) return '';
    var html = list.map(function (p) {
      return '<div class="prac"><div class="prac-h"><span class="prac-n">' + esc(p.tag || '练习') + '</span>' +
        '<span class="t">' + esc(p.from || '') + '</span><span class="from">同类变式</span></div>' +
        '<div class="prac-b"><div>' + rich(p.body || '') + '</div>' +
        (p.sol ? '<details><summary>查看解析与答案</summary><div class="sol">' + rich(p.sol) + '</div></details>' : '') +
        '</div></div>';
    }).join('');
    return secHead('七', '同类型巩固练习', '先做前 3 道，挑战题选做') + html + '</section>';
  }

  function viewFoot(m) {
    return '<footer class="report-foot"><div>本报告依据本次试卷的实际作答情况逐题统计生成，数据仅用于教学诊断。<br>' +
      '分数层次：' + (m.report.bands || []).map(function (b) { return esc(b.name) + ' ' + b.min + '–' + b.max + ' 分'; }).join(' · ') + '</div>' +
      '<div class="sign">任课教师签名：<span class="line"></span><br><span id="footDate">' + esc(m.report.meta.date) + '</span></div></footer>';
  }

  /* ---------------- 渲染入口 ---------------- */
  function render(container, record, opts) {
    opts = opts || {};
    state.record = record;
    state.readonly = !!opts.readonly;
    state.report = record.report && record.report.meta ? record.report : fillReport(record);
    var qs = normalizeQuestions(record);
    state.questions = qs;

    var m = summarize(qs);
    m.report = state.report;
    m.record = record;

    var modules = buildModules(qs);
    var sections = [];
    sections.push(viewHead(m));
    sections.push(viewGlance(m));
    if (qs.length) sections.push(viewTable(m));
    if (modules.length >= 3) sections.push(viewRadar(m, modules));
    sections.push(viewBand(m));
    sections.push(viewWrongs(m));
    sections.push(viewAdvice(m));
    sections.push(viewPractice(m));
    sections.push(viewFoot(m));

    // 章节序号统一重排（有章节可能被跳过）
    var ord = 0;
    var body = sections.filter(Boolean).map(function (html) {
      if (html.indexOf('<section>') === 0) {
        html = html.replace('<section><div class="sec-head"><span class="sec-ord">', '<section><div class="sec-head"><span class="sec-ord" data-autonum>');
        ord++;
      }
      return html;
    }).join('');

    container.innerHTML = '<div class="page">' + body + '</div>';
    // 补序号
    var k = 0;
    Array.prototype.forEach.call(container.querySelectorAll('[data-autonum]'), function (node) {
      node.textContent = (CN[k] || (k + 1)) + '、';
      node.removeAttribute('data-autonum');
      k++;
    });
    return m;
  }

  /* ---------------- 业主端（带编辑） ---------------- */
  function qs(name) {
    var p = new URLSearchParams(win.location.search);
    return p.get(name) || '';
  }

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(API + path, opts).then(function (res) {
      if (!res.ok) return res.text().then(function (t) { throw new Error(t || ('接口返回 ' + res.status)); });
      if (res.status === 204) return null;
      var ct = res.headers.get('Content-Type') || '';
      return ct.indexOf('json') >= 0 ? res.json() : res.text();
    });
  }

  function mountOwner() {
    var id = qs('record') || qs('id');
    var root = document.getElementById('rpt-root');
    if (!id) {
      root.innerHTML = '<div class="rpt-error">这个地址缺少诊断记录编号。<br>请从<a href="v2/paper.html">试卷诊断</a>里打开某条记录。</div>';
      return;
    }
    root.innerHTML = '<div class="rpt-loading">正在读取诊断记录…</div>';
    api('get?id=' + encodeURIComponent(id)).then(function (record) {
      if (!record || !record.id) throw new Error('没有找到这条记录');
      state.record = record;
      render(root, record, { readonly: false });
      bindToolbar(record, root);
      if (qs('edit') === '1') openEditor(record, root);
    }).catch(function (err) {
      root.innerHTML = '<div class="rpt-error"><b>读不出来：</b>' + esc(err.message || '未知错误') +
        '<br><br>可能是这条记录不存在，或登录状态过期。回到<a href="v2/paper.html">试卷诊断</a>再打开一次。</div>';
    });
  }

  function bindToolbar(record, root) {
    var btnPrint = document.getElementById('rpt-print');
    var btnToggle = document.getElementById('rpt-toggle');
    var btnEdit = document.getElementById('rpt-edit');
    var btnBack = document.getElementById('rpt-back');

    if (btnPrint) btnPrint.addEventListener('click', function () { win.print(); });
    if (btnToggle) btnToggle.addEventListener('click', function () {
      var ds = Array.prototype.slice.call(document.querySelectorAll('details'));
      var anyClosed = ds.some(function (d) { return !d.open; });
      ds.forEach(function (d) { d.open = anyClosed; });
    });
    if (btnBack) btnBack.href = 'v2/paper.html?record=' + record.id;
    if (btnEdit) btnEdit.addEventListener('click', function () { openEditor(record, root); });
  }

  /* ---------- 编辑抽屉 ---------- */
  function field(label, value, opts) {
    opts = opts || {};
    var val = value == null ? '' : String(value);
    var control;
    if (opts.textarea) {
      control = '<textarea rows="' + (opts.rows || 4) + '" data-k="' + opts.key + '"' +
        (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + '>' + esc(val) + '</textarea>';
    } else {
      control = '<input type="' + (opts.number ? 'number' : 'text') + '"' +
        (opts.number ? ' step="' + (opts.step || '0.1') + '"' : '') +
        ' data-k="' + opts.key + '"' +
        (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') +
        ' value="' + esc(val) + '">';
    }
    return '<label class="ed-field' + (opts.wide ? ' wide' : '') + '"><span>' + esc(label) + '</span>' +
      control + (opts.hint ? '<small>' + esc(opts.hint) + '</small>' : '') + '</label>';
  }

  function openEditor(record, root) {
    var draftCopy = JSON.parse(JSON.stringify(state.report));
    var mask = document.createElement('div');
    mask.className = 'editor-mask';
    var panel = document.createElement('aside');
    panel.className = 'editor';
    panel.innerHTML = '<div class="editor-head"><h2>编辑报告内容</h2><span class="sub">只有填了的部分才会出现在报告里</span></div>' +
      '<div class="editor-body" id="ed-body"></div>' +
      '<div class="editor-foot"><span class="status" id="ed-status"></span>' +
      '<button class="btn" type="button" id="ed-cancel">取消</button>' +
      '<button class="btn solid" type="button" id="ed-save">保存</button></div>';
    document.body.appendChild(mask);
    document.body.appendChild(panel);
    requestAnimationFrame(function () { mask.classList.add('on'); panel.classList.add('on'); });

    var body = panel.querySelector('#ed-body');

    function secMeta() {
      var meta = draftCopy.meta;
      return '<div class="ed-sec"><h3>基本信息</h3><div class="ed-grid">' +
        field('学生姓名', meta.name, { key: 'meta.name' }) +
        field('学校', meta.school, { key: 'meta.school', ph: '如：杭州文汇中学' }) +
        field('年级', meta.grade, { key: 'meta.grade', ph: '如：七年级' }) +
        field('班级', meta.className, { key: 'meta.className', ph: '如：七年级（3）班' }) +
        field('考试名称', meta.exam, { key: 'meta.exam', wide: true }) +
        field('报告日期', meta.date, { key: 'meta.date', wide: true, ph: '2026 年 12 月 6 日' }) +
        '</div></div>';
    }
    function secScore() {
      return '<div class="ed-sec"><h3>分数与层次</h3><div class="ed-grid">' +
        field('卷面满分', draftCopy.full, { key: 'full', number: true, step: '0.5' }) +
        field('班级平均分', draftCopy.classAvg == null ? '' : draftCopy.classAvg, { key: 'classAvg', number: true, ph: '留空则不显示班均' }) +
        field('班级人数', draftCopy.classSize == null ? '' : draftCopy.classSize, { key: 'classSize', number: true, ph: '可留空' }) +
        '</div><div class="ed-grid" style="margin-top:10px">' +
        draftCopy.bands.map(function (b, i) {
          return field(b.name, b.min + '–' + b.max, { key: 'band.' + i, ph: '名称' });
        }).join('') + '</div>' +
        '<small style="display:block;margin-top:6px;color:var(--ink-3);font-size:11.5px">分段默认 A / S / S+，按满分自动换算；如需改区间，编辑下方 JSON。</small>' +
        '</div>';
    }
    function secWrongs() {
      var cards = draftCopy.wrongs || [];
      if (!cards.length) return '<div class="ed-sec"><h3>错题解析</h3><div class="blank-note">这次没有失分题。</div></div>';
      var html = cards.map(function (w, i) {
        return '<details class="ed-card"' + (i === 0 ? ' open' : '') + '><summary>第 ' + esc(w.n) + ' 题 · ' + esc(w.title || '') +
          '<span class="quiet">' + (w.errText ? '已填' : '待填') + '</span></summary>' +
          '<div class="ed-card-body"><div class="ed-grid">' +
          field('小标题', w.title, { key: 'w.' + i + '.title', wide: true, ph: '如：一元一次方程的解法' }) +
          field('你的答案', w.mine, { key: 'w.' + i + '.mine', ph: '如：D　x = 5' }) +
          field('正确答案', w.right, { key: 'w.' + i + '.right', ph: '如：B　x = 7' }) +
          field('题目原文（可留空）', w.question, { key: 'w.' + i + '.question', wide: true, textarea: true, rows: 3, ph: '粘贴题干；留空则显示「见原卷第 N 题」' }) +
          field('题目考点', w.know, { key: 'w.' + i + '.know', wide: true, textarea: true, rows: 2 }) +
          field('难度说明', w.levelDesc, { key: 'w.' + i + '.levelDesc', wide: true, textarea: true, rows: 2 }) +
          field('错误标签', w.errFlag, { key: 'w.' + i + '.errFlag', ph: '如：漏乘' }) +
          field('错误点', w.errText, { key: 'w.' + i + '.errText', wide: true, textarea: true, rows: 3, ph: '学生是怎么错的、错在哪一步' }) +
          field('解析过程', w.steps, { key: 'w.' + i + '.steps', wide: true, textarea: true, rows: 6, ph: '一行一步，写成「去括号：括号外乘每一项」', hint: '每行一步，冒号前是步骤名' }) +
          field('防错口诀 / 提示', w.tip, { key: 'w.' + i + '.tip', wide: true, textarea: true, rows: 2 }) +
          field('总结', w.summary, { key: 'w.' + i + '.summary', wide: true, textarea: true, rows: 3 }) +
          '</div></div></details>';
      }).join('');
      return '<div class="ed-sec"><h3>错题解析</h3>' + html + '</div>';
    }
    function secAdvice() {
      var adv = draftCopy.advice || { dims: [] };
      var dims = (adv.dims || []).map(function (d, di) {
        var items = (d.items || []).map(function (it, ii) {
          var pre = 'a.' + di + '.' + ii;
          return '<div class="ed-sub"><div class="ed-sub-head"><b>第 ' + (ii + 1) + ' 条</b>' +
            '<button class="ed-del" type="button" data-del="advice.' + di + '.' + ii + '">删除</button></div><div class="ed-grid">' +
            field('标题', it.title, { key: pre + '.title', wide: true }) +
            field('角标', it.tag, { key: pre + '.tag', ph: '如：失 14 分' }) +
            field('严重度', it.sevText, { key: pre + '.sevText', ph: '最重 / 较重 / 一般 / 已达标' }) +
            field('说明', it.desc, { key: pre + '.desc', wide: true, textarea: true, rows: 4 }) +
            field('建议动作', it.act, { key: pre + '.act', wide: true, textarea: true, rows: 2 }) +
            '</div></div>';
        }).join('');
        return '<details class="ed-card"' + (di === 0 ? ' open' : '') + '><summary>维度' + esc(d.idx || (di + 1)) + ' · ' + esc(d.title) +
          '<span class="quiet">' + (d.items || []).length + ' 条</span></summary><div class="ed-card-body">' +
          field('维度副标题', d.sub, { key: 'd.' + di + '.sub', wide: true }) + items +
          '<button class="ed-add" type="button" data-add="advice.' + di + '">＋ 加一条建议</button></div></details>';
      }).join('');
      return '<div class="ed-sec"><h3>学习建议</h3>' +
        field('阶段目标', adv.goal, { key: 'advice.goal', wide: true, textarea: true, rows: 3, ph: '一句话说清本阶段目标与可回收的分数' }) +
        '<div style="height:10px"></div>' + dims + '</div>';
    }
    function secPractice() {
      var list = draftCopy.practice || [];
      var html = list.map(function (p, i) {
        var pre = 'p.' + i;
        return '<div class="ed-sub"><div class="ed-sub-head"><b>' + (p.tag || ('练习 ' + (i + 1))) + '</b>' +
          '<button class="ed-del" type="button" data-del="practice.' + i + '">删除</button></div><div class="ed-grid">' +
          field('标签', p.tag, { key: pre + '.tag', ph: '练习 1 / 挑战' }) +
          field('对应题', p.from, { key: pre + '.from', ph: '对应第 8 题 · 去括号解方程' }) +
          field('题面', p.body, { key: pre + '.body', wide: true, textarea: true, rows: 4 }) +
          field('解析', p.sol, { key: pre + '.sol', wide: true, textarea: true, rows: 6 }) +
          '</div></div>';
      }).join('');
      return '<div class="ed-sec"><h3>巩固练习</h3>' + html +
        '<button class="ed-add" type="button" data-add="practice">＋ 加一道练习</button></div>';
    }

    function paint() {
      body.innerHTML = secMeta() + secScore() + secWrongs() + secAdvice() + secPractice();
    }
    paint();

    /* 输入绑定：data-k 路径写回 draftCopy */
    function setPath(path, value) {
      var parts = path.split('.');
      if (parts[0] === 'meta') { draftCopy.meta[parts[1]] = value; return; }
      if (parts[0] === 'band') {
        var b = draftCopy.bands[+parts[1]];
        if (!b) return;
        var m = value.match(/^\s*(-?[\d.]+)\s*[–\-~]\s*(-?[\d.]+)\s*$/);
        if (m) { b.min = +m[1]; b.max = +m[2]; }
        return;
      }
      if (parts[0] === 'w') { draftCopy.wrongs[+parts[1]][parts[2]] = value; return; }
      if (parts[0] === 'd') { draftCopy.advice.dims[+parts[1]][parts[2]] = value; return; }
      if (parts[0] === 'a') {
        var it = draftCopy.advice.dims[+parts[1]].items[+parts[2]];
        it[parts[3]] = value;
        if (parts[3] === 'sevText') {
          it.sev = /最重/.test(value) ? 3 : /较重/.test(value) ? 2 : /已达标/.test(value) ? 0 : 1;
          it.rank = it.rank || (+parts[2] + 1);
        }
        return;
      }
      if (parts[0] === 'p') { draftCopy.practice[+parts[1]][parts[2]] = value; return; }
      if (path === 'full') { draftCopy.full = num(value, draftCopy.full); return; }
      if (path === 'classAvg') { draftCopy.classAvg = value === '' ? null : num(value, null); return; }
      if (path === 'classSize') { draftCopy.classSize = value === '' ? null : num(value, null); return; }
    }

    body.addEventListener('input', function (e) {
      var t = e.target;
      if (!t.dataset || !t.dataset.k) return;
      setPath(t.dataset.k, t.value);
    });

    body.addEventListener('click', function (e) {
      var add = e.target.closest && e.target.closest('[data-add]');
      if (add) {
        var path = add.dataset.add;
        if (path === 'practice') {
          draftCopy.practice.push({ tag: '练习 ' + (draftCopy.practice.length + 1), from: '', body: '', sol: '' });
        } else if (path.indexOf('advice.') === 0) {
          var di = +path.split('.')[1];
          var items = draftCopy.advice.dims[di].items;
          items.push({ rank: items.length + 1, sev: 1, sevText: '一般', tag: '', title: '', desc: '', act: '' });
        }
        paint();
        return;
      }
      var del = e.target.closest && e.target.closest('[data-del]');
      if (del) {
        var d = del.dataset.del;
        if (d.indexOf('practice.') === 0) draftCopy.practice.splice(+d.split('.')[1], 1);
        else if (d.indexOf('advice.') === 0) {
          var p = d.split('.');
          draftCopy.advice.dims[+p[1]].items.splice(+p[2], 1);
        }
        paint();
      }
    });

    function close() {
      mask.classList.remove('on');
      panel.classList.remove('on');
      setTimeout(function () { mask.remove(); panel.remove(); }, 240);
    }
    mask.addEventListener('click', close);
    panel.querySelector('#ed-cancel').addEventListener('click', close);
    panel.querySelector('#ed-save').addEventListener('click', function () {
      var st = panel.querySelector('#ed-status');
      st.className = 'status';
      st.textContent = '正在保存…';
      api('report?id=' + encodeURIComponent(record.id), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftCopy)
      }).then(function () {
        st.textContent = '已保存';
        record.report = draftCopy;
        render(root, record, { readonly: false });
        close();
      }).catch(function (err) {
        st.className = 'status bad';
        st.textContent = err.message || '保存失败';
      });
    });
  }

  /* ---------------- 对外 ---------------- */
  win.SiyueReport = { render: render, draft: draft, mountOwner: mountOwner, api: api };

  if (document.body && document.body.getAttribute('data-report-app') === 'owner') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountOwner);
    else mountOwner();
  }
})(window);
