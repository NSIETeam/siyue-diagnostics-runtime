/* 学业诊断报告 · 三件套渲染器
   ---------------------------------------------------------------
   同一份诊断记录，按使用人拆成三种版式（老板 2026-12-07 迭代版）：
     parent  家长版 · 2 页   讲清水平、丢分、班型
     student 学生版 · 9 页   错题重做 + 同类题，先做后对答案
     teacher 老师版 · 3 页   数据全量 + 判断，现场诊断用
   能算的全部由 verdicts 算出（总分/排名百分位/雷达/模块条/三类失分归因/
   逐题性质/缺口分），只有纯叙述性的句子留在 report.role 里可编辑。
   数据来源：/diagnostics/api/paper/get?id=<记录id>
   免登录分享页复用本渲染器（只读，固定家长版）。 */
(function (win) {
  'use strict';

  var API = 'api/paper/';
  var SUBJECTS = { math: '数学', chinese: '语文', english: '英语', physics: '物理', chemistry: '化学',
    biology: '生物', history: '历史', geography: '地理', science: '科学', morality: '道德与法治' };
  var SUBJECT_EN = { math: 'MATH', chinese: 'CHINESE', english: 'ENGLISH', physics: 'PHYSICS',
    chemistry: 'CHEMISTRY', biology: 'BIOLOGY', history: 'HISTORY', geography: 'GEOGRAPHY',
    science: 'SCIENCE', morality: 'CIVICS' };
  var ROLE_NAMES = { parent: '家长版', student: '学生版', teacher: '老师版' };
  var ROLE_NOTES = {
    parent: '2 页 · A4 正反两面 · 讲清水平、丢分、班型',
    student: '9 页左右 · 错题重做 + 同类题 · 先做后对答案',
    teacher: '3 页 · 数据全量 + 判断 · 现场诊断用'
  };

  var state = { record: null, report: null, questions: [], model: null, role: 'teacher', readonly: false };

  /* ============================================================
     工具
     ============================================================ */
  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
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
  function pf(n) { return String(Math.round(n * 100) / 100); }
  function rateText(n) { return String(Math.round(n * 10) / 10); }
  function pct(a, b) { return b ? a / b * 100 : 0; }
  function todayCN(d) {
    d = d || new Date();
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }

  /* ============================================================
     数据 → 模型
     ============================================================ */
  function normalizeQuestions(record) {
    return (record.verdicts || []).map(function (v) {
      var verdict = v.verdict || 'right';
      var full = num(v.full, num(v.points, null));
      var type = v.type || '';
      if (full == null) full = type === '解答' ? 10 : 3;
      var got = num(v.got, null);
      if (got == null) got = verdict === 'right' ? full : verdict === 'half' ? Math.ceil(Math.round(full * 100) / 2) / 100 : 0;
      return {
        no: v.n, type: type || '未标注', know: v.topic || '未标注知识点',
        level: v.level || '未标注', full: full, got: Math.min(got, full), avg: num(v.avg, null),
        mod: v.mod || '', verdict: verdict, reason: v.reason || '', topicId: v.topicId || '',
        blank: v.blank === true, note: v.note || '', prompt: v.prompt || '',
        studentAnswer: v.studentAnswer || '', expectedAnswer: v.expectedAnswer || ''
      };
    });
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
      examShort: record.title || (SUBJECTS[record.subject] || '') + '测试',
      date: date ? date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, function (_, y, m, d) {
        return y + ' 年 ' + (+m) + ' 月 ' + (+d) + ' 日';
      }) : todayCN()
    };
    var wrongs = qs.filter(function (q) { return q.got < q.full; }).map(function (q) {
      return { n: q.no, title: q.know, mine: q.studentAnswer, right: q.expectedAnswer, question: q.prompt, know: q.know, levelDesc: '',
        errFlag: q.reason || '', errText: '', steps: '', tip: '', summary: '' };
    });
    return {
      meta: meta, full: full, classAvg: null, classSize: null, rank: null,
      bands: [], wrongs: wrongs,
      advice: { goal: '', dims: [
        { idx: '一', title: '知识模块与题型', sub: '按失分从多到少排序 · 先补缺口最大的', items: [] },
        { idx: '二', title: '学习习惯', sub: '审题 → 答题 → 复查，三步都要落成动作', items: [] },
        { idx: '三', title: '解题方法', sub: '该用通法的地方别靠感觉，该用简法的的地方别绕远', items: [] }
      ] },
      practice: [],
      role: { parent: { verdict: '', band: { now: '', gap: '', rec: '' } },
        student: { note: '' }, teacher: { verdict: '', band: { now: '', gap: '', rec: '' } } }
    };
  }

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
      rank: num(r.rank, null),
      bands: Array.isArray(r.bands) && r.bands.length >= 2 ? r.bands : base.bands,
      wrongs: Array.isArray(r.wrongs) ? r.wrongs : base.wrongs,
      advice: r.advice && typeof r.advice === 'object'
        ? { goal: r.advice.goal || '', dims: Array.isArray(r.advice.dims) && r.advice.dims.length ? r.advice.dims : base.advice.dims }
        : base.advice,
      practice: Array.isArray(r.practice) ? r.practice : [],
      role: { parent: { verdict: '', band: { now: '', gap: '', rec: '' } },
        student: { note: '' }, teacher: { verdict: '', band: { now: '', gap: '', rec: '' } } }
    };
    if (r.role && typeof r.role === 'object') {
      ['parent', 'student', 'teacher'].forEach(function (k) {
        if (r.role[k] && typeof r.role[k] === 'object') {
          out.role[k] = Object.assign({}, out.role[k], r.role[k]);
          if (out.role[k].band) out.role[k].band = Object.assign({ now: '', gap: '', rec: '' }, out.role[k].band);
        }
      });
    }
    qs.forEach(function (q) {
      if (q.got >= q.full) return;
      if (!out.wrongs.some(function (w) { return String(w.n) === String(q.no); })) {
        out.wrongs.push({ n: q.no, title: q.know, mine: q.studentAnswer, right: q.expectedAnswer, question: q.prompt, know: q.know, levelDesc: '',
          errFlag: q.reason || '', errText: '', steps: '', tip: '', summary: '' });
      }
    });
    return out;
  }

  function buildModules(qs) {
    var map = new Map();
    qs.forEach(function (q) {
      var key = q.mod || '其他';
      if (!map.has(key)) map.set(key, { name: key, got: 0, full: 0, avg: 0, avgKnown: 0, n: 0 });
      var m = map.get(key);
      m.got += q.got; m.full += q.full; m.n++;
      if (q.avg != null) { m.avg += q.avg; m.avgKnown++; }
    });
    var list = Array.from(map.values()).map(function (m) {
      return { name: m.name, got: m.got, full: m.full, n: m.n, avg: m.avg, hasAvg: m.avgKnown === m.n,
        rate: pct(m.got, m.full), avgRate: m.avgKnown === m.n ? pct(m.avg, m.full) : null, loss: m.full - m.got };
    });
    if (list.length > 6) {
      list.sort(function (a, b) { return b.full - a.full; });
      var tail = list.slice(5);
      var merged = tail.reduce(function (acc, m) {
        acc.got += m.got; acc.full += m.full; acc.avg += m.avg; acc.n += m.n;
        acc.hasAvg = acc.hasAvg && m.hasAvg; acc.loss += m.loss;
        return acc;
      }, { name: '其他模块', got: 0, full: 0, avg: 0, n: 0, hasAvg: true, loss: 0 });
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

  /* Blank answers require explicit evidence from the paper or the teacher. */
  function natOf(q) {
    if (q.got >= q.full) return '';
    if (q.blank) return 'blank';
    if (q.got > 0 && q.got < q.full) return 'half';
    return 'mistake';
  }
  var NAT_TXT = { '': '满分', mistake: '错答或待查因', half: '部分得分', blank: '未作答' };
  var NAT_CLS = { '': 'n0', mistake: 'n1', half: 'n2', blank: 'n3' };

  /* 按题号自然排序：老板三份版式里的题号都是从小到大 */
  function byNo(a, b) {
    var na = parseFloat(a.no), nb = parseFloat(b.no);
    if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
    return String(a.no).localeCompare(String(b.no), 'zh');
  }

  /* 家长版只留开头一两句：整页固定压在 A4 两面，逐题细节在老师版看。
     截断时避开行内公式（`...`）和半句，优先切在句号，其次逗号分号。 */
  function firstSentence(s) {
    var txt = String(s || '').replace(/\*\*/g, '').trim();
    var tick = false;
    var d = txt.indexOf('。');
    if (d > 10 && d < 92) return txt.slice(0, d + 1);
    var limit = Math.min(txt.length, 74), cut = -1;
    for (var i = 0; i < limit; i++) {
      var ch = txt.charAt(i);
      if (ch === '`') tick = !tick;
      if (!tick && '，；;'.indexOf(ch) >= 0) cut = i;
    }
    if (cut > 20) return txt.slice(0, cut + 1) + '…';
    return txt.length > limit ? txt.slice(0, limit) + '…' : txt;
  }

  function buildModel(record) {
    var qs = normalizeQuestions(record);
    var report = state.report;
    var totalGot = 0, totalFull = 0, totalAvg = 0, avgKnown = 0;
    qs.forEach(function (q) {
      totalGot += q.got; totalFull += q.full;
      if (q.avg != null) { totalAvg += q.avg; avgKnown++; }
    });
    var lost = qs.filter(function (q) { return q.got < q.full; });
    var lostSorted = lost.slice().sort(function (a, b) { return (b.full - b.got) - (a.full - a.got); });
    var modules = buildModules(qs);
    var modulesByLoss = modules.slice().sort(function (a, b) { return b.loss - a.loss; });
    var kinds = { mistake: { n: 0, score: 0, qs: [] }, half: { n: 0, score: 0, qs: [] }, blank: { n: 0, score: 0, qs: [] } };
    lost.forEach(function (q) {
      var k = natOf(q) || 'mistake';
      kinds[k].n++;
      kinds[k].score += q.full - q.got;
      kinds[k].qs.push(q);
    });
    var band = report.bands && report.bands.length ? pickBand(report.bands, totalGot) : null;
    var idxBand = band ? report.bands.indexOf(band) : -1;
    var next = idxBand >= 0 && idxBand < report.bands.length - 1 ? report.bands[idxBand + 1] : null;
    var lower = idxBand > 0 ? report.bands[idxBand - 1] : null;
    var m = {
      record: record, report: report, qs: qs, modules: modules, modulesByLoss: modulesByLoss,
      totalGot: totalGot, totalFull: totalFull, totalAvg: totalAvg, avgKnown: avgKnown,
      lost: lost, lostSorted: lostSorted, rate: pct(totalGot, totalFull),
      kinds: kinds, band: band, next: next, lower: lower,
      score: totalGot, lostScore: totalFull - totalGot,
      avgRate: avgKnown === qs.length && qs.length ? pct(totalAvg, totalFull) : null,
      wrongByNo: {}
    };
    (report.wrongs || []).forEach(function (w) { m.wrongByNo[String(w.n)] = w; });
    return m;
  }

  /* ============================================================
     由数据自动生成的文案（可被 report.role 里的手写内容覆盖）
     ============================================================ */
  function moduleStats(m) {
    var ok = 0, perfect = 0, weak = 0, bad = 0, names = { weak: [], bad: [], perfect: [] };
    m.modules.forEach(function (md) {
      if (md.got >= md.full) { perfect++; ok++; names.perfect.push(md.name); }
      else if (md.rate >= 85) { ok++; }
      else if (md.rate >= 50) { weak++; names.weak.push(md.name); }
      else { bad++; names.bad.push(md.name); }
    });
    return { ok: ok, perfect: perfect, weak: weak, bad: bad, names: names };
  }

  function autoParentVerdict(m) {
    var txt = '本次得分 ' + pf(m.score) + ' / ' + pf(m.totalFull) + ' 分，得分率 ' + rateText(m.rate) + '%。';
    if (!m.lost.length) return txt + '本次记录的题目全部满分。';
    txt += m.qs.length + ' 题中有 ' + m.lost.length + ' 题失分，共扣 ' + pf(m.lostScore) + ' 分。';
    if (m.kinds.blank.n) txt += '其中 ' + m.kinds.blank.n + ' 题已确认未作答。';
    txt += '可先复查第 ' + m.lostSorted.slice(0, 3).map(function (q) { return q.no; }).join('、') + ' 题的作答与评分依据。';
    return txt;
  }

  function autoBandNote(m, role) {
    var band = m.band;
    if (!band) return {
      now: '本次得分 ' + pf(m.score) + ' / ' + pf(m.totalFull) + ' 分。',
      gap: '本卷共失 ' + pf(m.lostScore) + ' 分，涉及 ' + m.lost.length + ' 题。',
      rec: '请老师结合班型标准和逐题情况确认入班建议。'
    };
    return {
      now: '本次 ' + pf(m.score) + ' 分落在已设置的 ' + band.name + ' 区间。',
      gap: m.next ? '距下一分档还差 ' + pf(Math.max(0, m.next.min - m.score)) + ' 分。' : '已达到最高分档。',
      rec: '可按 ' + band.name + ' 分档进一步核对课程进度与知识点。'
    };
  }

  function bandLabel(m) {
    return m.report.bands.length ? '按 ' + m.report.bands.map(function (b) { return pf(b.min) + '–' + pf(b.max); }).join(' / ') + ' 分档' : '分档标准待老师设置';
  }

  function autoTeacherVerdict(m) {
    var txt = autoParentVerdict(m);
    if (m.avgKnown === m.qs.length && m.qs.length) {
      txt += '本卷得分率' + (m.rate >= m.avgRate ? '高于' : '低于') + '已录入班均 ' + rateText(Math.abs(m.rate - m.avgRate)) + ' 个百分点。';
    }
    return txt;
  }

  function roleText(kind) {
    var r = state.report.role || {};
    return r[kind] || {};
  }
  function txtOr(auto, manual) {
    var v = manual == null ? '' : String(manual).trim();
    return v || auto;
  }

  /* ============================================================
     公共片段
     ============================================================ */
  function radarSvg(modules) {
    var list = modules.filter(function (m) { return m.full > 0; });
    if (list.length < 3) return '';
    var W = 360, H = 290, cx = 180, cy = 145, R = 94, n = list.length;
    var ang = function (i) { return (-90 + i * 360 / n) * Math.PI / 180; };
    var pt = function (i, v) { var a = ang(i), r = R * v / 100; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
    var poly = function (vals) {
      return vals.map(function (x, i) { return pt(i, x).map(function (y) { return y.toFixed(1); }).join(','); }).join(' ');
    };
    var grid = '';
    [20, 40, 60, 80, 100].forEach(function (r) {
      var p = list.map(function (_, i) { return pt(i, r).map(function (x) { return x.toFixed(1); }).join(','); }).join(' ');
      var outer = r === 100;
      grid += '<polygon points="' + p + '" fill="' + (outer ? '#FFFBF6' : 'none') + '" stroke="#EFE0CE" stroke-width="' + (outer ? 1.2 : 0.8) + '"' + (outer ? '' : ' stroke-dasharray="3 3"') + '/>';
    });
    var sp = '';
    for (var i = 0; i < n; i++) {
      var q = pt(i, 100);
      sp += '<line x1="' + cx + '" y1="' + cy + '" x2="' + q[0].toFixed(1) + '" y2="' + q[1].toFixed(1) + '" stroke="#EFE0CE" stroke-width="0.8"/>';
    }
    var dots = '', lb = '';
    list.forEach(function (md, i) {
      var p2 = pt(i, md.rate);
      dots += '<circle cx="' + p2[0].toFixed(1) + '" cy="' + p2[1].toFixed(1) + '" r="3.2" fill="#F97316" stroke="#fff" stroke-width="1.5"/>';
      var a = ang(i), lx = cx + (R + 24) * Math.cos(a), ly = cy + (R + 24) * Math.sin(a);
      var c = Math.cos(a), an = c > 0.3 ? 'start' : (c < -0.3 ? 'end' : 'middle');
      var dy = 0; if (Math.sin(a) < -0.5) dy = -6; else if (Math.sin(a) > 0.5) dy = 8;
      lb += '<text x="' + lx.toFixed(1) + '" y="' + (ly + dy).toFixed(1) + '" text-anchor="' + an + '" dominant-baseline="central" font-size="10" font-family="sans-serif">' +
        '<tspan font-weight="700" fill="#2A1B0E">' + esc(shortMod(md.name)) + '</tspan>' +
        '<tspan font-weight="700" fill="' + (md.rate < 50 ? '#B33A16' : '#E2570B') + '"> ' + rateText(md.rate) + '%</tspan></text>';
    });
    var hasAvg = list.every(function (md) { return md.avgRate != null; });
    var avgPoly = hasAvg
      ? '<polygon points="' + poly(list.map(function (md) { return md.avgRate == null ? 0 : md.avgRate; })) + '" fill="rgba(150,132,110,.07)" stroke="#A89684" stroke-width="1.5" stroke-dasharray="5 4"/>'
      : '';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" style="max-width:360px;display:block;margin:0 auto">' +
      avgPoly + grid + sp +
      '<polygon points="' + poly(list.map(function (md) { return md.rate; })) + '" fill="rgba(249,115,22,.2)" stroke="#E2570B" stroke-width="2.2"/>' +
      dots + lb + '</svg>';
  }

  function shortMod(name) {
    var map = { '有理数运算': '有理数', '整式与代数式': '整式', '一元一次方程': '方程', '图形与几何': '几何',
      '数据与统计': '统计', '综合与探究': '综合' };
    if (map[name]) return map[name];
    return String(name || '').replace(/(运算|与|及)/g, '').slice(0, 4);
  }

  function bandBar(m) {
    if (!m.band) return '';
    var lo = m.report.bands[0].min, hi = m.report.bands[m.report.bands.length - 1].max;
    var span = hi - lo || 1;
    var segs = m.report.bands.map(function (b, i) {
      var w = (b.max - b.min) / span * 100;
      return '<div class="seg s' + (i + 1) + '" style="flex:0 0 ' + w.toFixed(2) + '%">' + esc(b.name) +
        ' · ' + pf(b.min) + '–' + pf(b.max) + '</div>';
    }).join('');
    var left = Math.max(0, Math.min(100, (m.score - lo) / span * 100));
    /* 刻度取档位边界（30–60 / 60–80 / 80–100 对应 30 60 80 100），
       与老板版式一致，避免出现 53.3、76.7 这类和分档线对不上的数字 */
    var ticks = m.report.bands.map(function (b) { return { at: (b.min - lo) / span * 100, txt: pf(b.min) }; });
    ticks.push({ at: 100, txt: pf(hi) });
    var scale = ticks.map(function (t) {
      var anchor = t.at <= 0.5 ? 'left:0' : t.at >= 99.5 ? 'right:0' : 'left:' + t.at.toFixed(2) + '%;transform:translateX(-50%)';
      return '<span style="position:absolute;' + anchor + '">' + t.txt + '</span>';
    }).join('');
    return '<div class="band">' + segs +
      '<div class="mk" style="left:' + left.toFixed(2) + '%"><i></i><div class="fl">' + pf(m.score) + ' 分</div></div></div>' +
      '<div class="scale" style="position:relative;height:12px">' + scale + '</div>';
  }

  function lossRows(m) {
    return m.modules.map(function (md) {
      var none = md.loss <= 0;
      var w = none ? 100 : Math.max(2, md.rate);
      var tick = md.avgRate != null
        ? '<span class="tick" style="left:' + Math.min(99, md.avgRate).toFixed(1) + '%" title="班均 ' + rateText(md.avgRate) + '%"></span>'
        : '';
      return '<div class="lrow"><span class="ln">' + esc(md.name) + '</span>' +
        '<span class="lt' + (none ? ' none' : '') + '"><i class="lf" style="width:' + w.toFixed(1) + '%"></i>' + tick + '</span>' +
        '<span class="lv' + (none ? ' safe' : '') + '">' + (none ? '全对' : '失 ' + pf(md.loss) + ' 分') + '</span></div>';
    }).join('');
  }

  /* Sort the modules by lost points without implying prerequisite relationships. */
  function chainBlock(m) {
    var mods = m.modulesByLoss.filter(function (md) { return md.full > 0; });
    if (!mods.length) return '';
    var top = mods.filter(function (md) { return md.loss > 0; });
    var main = (top.length ? top : mods).slice(0, 5);
    var html = main.map(function (md, i) {
      return '<div class="gn' + (i === 0 && md.loss > 0 ? ' now' : '') + '">' +
        '<span class="g">' + (i === 0 && md.loss > 0 ? '本次 · 失 ' + pf(md.loss) + ' 分' : '本卷 · ' + pf(md.full) + ' 分') + '</span>' +
        '<span class="k">' + esc(shortMod(md.name)) + '</span></div>' +
        (i < main.length - 1 ? '<span class="ga">·</span>' : '');
    }).join('');
    var cap = '';
    if (main[0].loss > 0) {
      cap = esc(main[0].name) + ' 是本次失分最多的模块，共失 ' + pf(main[0].loss) + ' 分。';
    } else {
      cap = '本次记录的各模块均为满分。';
    }
    return '<div class="gwrap"><div class="gt">本卷模块 · 按失分排序</div>' +
      '<div class="gline">' + html + '</div>' +
      '<div class="gcap">' + cap + '</div></div>';
  }

  function wrongOf(m, q) { return m.wrongByNo[String(q.no)] || {}; }

  function whyOf(m, q) {
    var w = wrongOf(m, q);
    return w.errText || w.errFlag || q.reason || q.note || (q.blank ? '未作答' : '失分原因待老师核对');
  }

  /* ============================================================
     家长版
     ============================================================ */
  function renderParent(m) {
    var meta = m.report.meta;
    var rt = roleText('parent');
    var note = autoBandNote(m, 'parent');
    var verdict = txtOr(autoParentVerdict(m), rt.verdict);
    var bandNote = {
      now: txtOr(note.now, rt.band && rt.band.now),
      gap: txtOr(note.gap, rt.band && rt.band.gap),
      rec: txtOr(note.rec, rt.band && rt.band.rec)
    };

    var rankTxt = '';
    if (m.report.rank != null && m.report.classSize) {
      rankTxt = '前 ' + Math.round(m.report.rank / m.report.classSize * 100) + '%';
    }
    var kpi2 = rankTxt
      ? '<div class="kpi"><div class="k">班级排名</div><div class="v">' + rankTxt + '</div>' +
        '<div class="d">超过全班 ' + Math.round((m.report.classSize - m.report.rank) / m.report.classSize * 100) + '% 的同学</div></div>'
      : '<div class="kpi"><div class="k">班级平均</div><div class="v">' + (m.report.classAvg != null ? pf(m.report.classAvg) : '—') + '</div>' +
        '<div class="d">' + (m.report.classAvg == null ? '未填写班均' :
          (m.score >= m.report.classAvg ? '高于班均 ' + pf(m.score - m.report.classAvg) + ' 分' : '低于班均 ' + pf(m.report.classAvg - m.score) + ' 分')) + '</div></div>';

    /* 家长版只列最贵的 4 道，整页正好压在 A4 两面内；其余交给老师版逐题明细 */
    var PARENT_ROWS = 4;
    var lostByNo = m.lost.slice().sort(byNo);
    var shownLost = lostByNo.slice(0, PARENT_ROWS);
    var hiddenLost = lostByNo.slice(PARENT_ROWS);
    var hiddenLoss = hiddenLost.reduce(function (s, q) { return s + (q.full - q.got); }, 0);
    var whyRows = shownLost.map(function (q) {
      var d = q.level === '易' ? 'b1' : q.level === '难' ? 'b3' : 'b2';
      return '<tr><td class="q">' + esc(q.no) + '</td><td>' + esc(q.know) + '</td>' +
        '<td><span class="bdg ' + d + '">' + esc(q.level) + '</span></td>' +
        '<td class="s' + (q.got === 0 ? ' zero' : '') + '">' + pf(q.got) + ' <span style="color:var(--ink-3);font-weight:400">/' + pf(q.full) + '</span></td>' +
        '<td class="s" style="color:var(--ink-2);font-weight:500">' + (q.avg != null ? pf(q.avg) : '—') + '</td>' +
        '<td>' + rich(firstSentence(whyOf(m, q))) + '</td></tr>';
    }).join('');

    var moreTxt = hiddenLost.length
      ? '另有 ' + hiddenLost.length + ' 道（共 ' + pf(hiddenLoss) + ' 分）丢分较轻，逐题明细见老师版。'
      : '';

    var restTxt = '';
    var rest = m.qs.length - m.lost.length;
    if (rest > 0) {
      restTxt = '其余 ' + rest + ' 题得分达到满分。';
    }
    restTxt = moreTxt + restTxt;

    var cards = (m.report.advice.dims || []).slice(0, 3).map(function (d, i) {
      var it = (d.items || [])[0] || {};
      var titles = ['知识上', '习惯上', '方法上'];
      var evQs = i === 0 ? m.lostSorted.filter(function (q) { return natOf(q) === 'mistake'; })
        : i === 1 ? m.lostSorted.filter(function (q) { return natOf(q) === 'half'; })
          : m.lostSorted.filter(function (q) { return natOf(q) === 'blank'; });
      var ev = evQs.slice(0, 3).map(function (q) { return '第 ' + esc(q.no) + ' 题（' + pf(q.full - q.got) + ' 分）'; }).join('、');
      return '<div class="tcard"><h3><span>' + titles[i] + '</span>' + esc(it.title || d.title || '') + '</h3>' +
        (it.desc ? '<p>' + rich(it.desc) + '</p>' : '') +
        (it.act ? '<p>' + rich(it.act) + '</p>' : '') +
        (ev ? '<div class="ev">本卷证据 · <b>' + ev + '</b></div>' : '') + '</div>';
    }).join('');

    return '' +
      '<div class="sheet">' +
      '<header>' +
      '<div class="eyebrow">' + esc(SUBJECT_EN[m.record.subject] || 'ACADEMIC') + ' DIAGNOSTIC REPORT · 家长版</div>' +
      '<h1>' + esc(meta.name) + '的' + esc(SUBJECTS[m.record.subject] || '') + '诊断报告</h1>' +
      '<div class="examline">' + esc(meta.exam) + '</div>' +
      '<div class="idrow">' +
      '<div class="idc"><div class="idl">姓名</div><div class="idv">' + esc(meta.name) + '</div></div>' +
      '<div class="idc"><div class="idl">学校</div><div class="idv">' + esc(meta.school || '—') + '</div></div>' +
      '<div class="idc"><div class="idl">年级</div><div class="idv">' + esc(meta.grade || '—') + '</div></div>' +
      '<div class="idc score"><div class="idl">分数</div><div class="idv"><span>' + pf(m.score) + '</span><small>/' + pf(m.totalFull) + '</small></div></div>' +
      '<div class="idc date"><div class="idl">日期</div><div class="idv">' + esc(meta.date) + '</div></div>' +
      '</div></header>' +
      '<section><h2>一、这次考得怎么样<em>' + m.modules.length + ' 个模块的掌握程度</em></h2>' +
      '<div class="hero"><div>' + radarSvg(m.modules) + '</div>' +
      '<div class="heroR"><div class="kpis">' +
      '<div class="kpi hi"><div class="k">本次总分</div><div class="v">' + pf(m.score) + '<small>/' + pf(m.totalFull) + '</small></div>' +
      '<div class="d">得分率 ' + rateText(m.rate) + '%</div></div>' + kpi2 + '</div>' +
      '<div class="verdict">一句话结论：<b>' + esc(verdict) + '</b></div></div></div></section>' +
      '<section><h2>二、丢分的那几道题<em>共 ' + m.lost.length + ' 题 · ' + pf(m.lostScore) + ' 分</em></h2>' +
      '<table><thead><tr><th style="width:38px">题号</th><th>考的知识点</th><th style="width:40px">难度</th>' +
      '<th style="width:52px">得分</th><th style="width:52px">班均</th><th style="width:auto">为什么丢分</th></tr></thead>' +
      '<tbody>' + whyRows + '</tbody></table>' +
      (restTxt ? '<div class="foot-note">' + esc(restTxt) + '</div>' : '') + '</section>' +
      '<section><h2>三、各模块掌握情况<em>条形＝孩子得分率，竖线＝班级平均</em></h2>' +
      '<div class="loss">' + lossRows(m) + '</div>' +
      '<div class="lg"><span><i class="a"></i>孩子的得分率</span><span><i class="b"></i>班级平均得分率</span></div></section>' +
      '</div>' +

      '<div class="sheet">' +
      '<section><h2>四、孩子现在的位置，和适合的班型<em>' + esc(bandLabel(m)) + '</em></h2>' +
      bandBar(m) +
      '<div class="rec"><div class="rec-l"><div class="t">建议入班</div>' +
      '<div class="n">' + esc(m.band ? m.band.name : '—') + '</div>' +
      '<div class="s">' + (m.band ? pf(m.band.min) + '–' + pf(m.band.max) + ' 分档' : '') + '</div>' +
      '<div class="plus">＋<br>专项补漏</div></div>' +
      '<ul>' +
      '<li><b>现在在哪：</b>' + esc(bandNote.now) + '</li>' +
      '<li><b>缺口在哪：</b>' + esc(bandNote.gap) + '</li>' +
      '<li><b>怎么走：</b>' + esc(bandNote.rec) + '</li>' +
      '</ul></div></section>' +
      '<section><h2>五、问题出在三个层面<em>知识上 · 习惯上 · 方法上</em></h2>' +
      chainBlock(m) + '<div class="three">' + cards + '</div>' +
      '<div class="seq">请结合原卷核对失分原因，再填写知识、习惯和方法建议。</div>' +
      '</section>' +
      '<footer><span>本报告依据本次试卷逐题统计生成，数据仅用于教学诊断</span>' +
      '<span>分档标准：' + esc(m.report.bands.map(function (b) { return b.name + ' ' + pf(b.min) + '–' + pf(b.max); }).join(' ｜ ')) + '</span></footer>' +
      '</div>';
  }

  /* ============================================================
     老师版
     ============================================================ */
  function renderTeacher(m) {
    var meta = m.report.meta;
    var rt = roleText('teacher');
    var note = autoBandNote(m, 'teacher');
    var verdict = txtOr(autoTeacherVerdict(m), rt.verdict);
    var bandNote = {
      now: txtOr(note.now, rt.band && rt.band.now),
      gap: txtOr(note.gap, rt.band && rt.band.gap),
      rec: txtOr(note.rec, rt.band && rt.band.rec)
    };

    var rankTxt = m.report.rank != null && m.report.classSize
      ? '前 ' + Math.round(m.report.rank / m.report.classSize * 100) + '%' : '—';
    var s = moduleStats(m);
    var perfectTxt = s.names.perfect.length ? s.names.perfect.map(shortMod).join(' · ') : '—';

    var kpis = [
      { k: '本次得分', v: pf(m.score) + '<small>/' + pf(m.totalFull) + '</small>', d: '得分率 ' + rateText(m.rate) + '%', hi: 1 },
      { k: '班级平均', v: m.report.classAvg != null ? pf(m.report.classAvg) : '—',
        d: m.report.classAvg == null ? '未填写班均' : (m.score >= m.report.classAvg ? '高于班均 ' + pf(m.score - m.report.classAvg) + ' 分' : '低于班均 ' + pf(m.report.classAvg - m.score) + ' 分'), hi: 1 },
      { k: '班级排名', v: rankTxt, d: m.report.classSize ? '全班 ' + m.report.classSize + ' 人' : '未填写人数' },
      { k: '满分模块', v: s.perfect + '<small> 个</small>', d: perfectTxt }
    ].map(function (c) {
      return '<div class="kpi' + (c.hi ? ' hi' : '') + '"><div class="k">' + c.k + '</div>' +
        '<div class="v">' + c.v + '</div><div class="d">' + c.d + '</div></div>';
    }).join('');

    var kinds = [
      { cls: 'k1', t: '错答或待查因', k: m.kinds.mistake },
      { cls: 'k2', t: '部分得分', k: m.kinds.half },
      { cls: 'k3', t: '未作答', k: m.kinds.blank }
    ].map(function (x) {
      var qsTxt = x.k.qs.slice(0, 5).map(function (q) { return '第 ' + q.no + ' 题'; }).join('、') || '—';
      return '<div class="kd ' + x.cls + '"><div class="t">' + x.t + '<span><b>' + pf(x.k.score) + '</b> 分</span></div>' +
        '<div class="n">' + Math.round(pct(x.k.score, m.lostScore || 1)) + '%</div>' +
        '<div class="d">' + qsTxt + '</div></div>';
    }).join('');

    var types = Array.from(new Set(m.qs.map(function (q) { return q.type; })));
    var typeRows = types.map(function (t) {
      var list = m.qs.filter(function (q) { return q.type === t; });
      var f = list.reduce(function (a, q) { return a + q.full; }, 0);
      var g = list.reduce(function (a, q) { return a + q.got; }, 0);
      var av = list.reduce(function (a, q) { return a + (q.avg || 0); }, 0);
      var averageComplete = list.every(function (q) { return q.avg != null; });
      var lost = list.filter(function (q) { return q.got < q.full; });
      var read = lost.length
        ? '失分集中在第 ' + lost.slice(0, 3).map(function (q) { return q.no; }).join('、') + ' 题（' + pf(lost.reduce(function (a, q) { return a + q.full - q.got; }, 0)) + ' 分）'
        : '全对';
      return '<tr><td style="font-weight:700">' + t + '</td><td class="c num">' + list.length + '</td>' +
        '<td class="c num">' + pf(f) + '</td><td class="c num" style="font-weight:700">' + pf(g) + '</td>' +
        '<td class="c num">' + rateText(pct(g, f)) + '%</td>' +
        '<td class="c num" style="color:var(--ink-3)">' + (averageComplete ? rateText(pct(av, f)) + '%' : '—') + '</td><td>' + read + '</td></tr>';
    }).join('') +
      '<tr class="total"><td>合计</td><td class="c">' + m.qs.length + '</td><td class="c">' + pf(m.totalFull) + '</td>' +
      '<td class="c">' + pf(m.score) + '</td><td class="c">' + rateText(m.rate) + '%</td>' +
      '<td class="c">' + (m.avgRate != null ? rateText(m.avgRate) + '%' : '—') + '</td>' +
      '<td>' + (m.report.classAvg != null ? (m.score >= m.report.classAvg ? '高于班均 ' + pf(m.score - m.report.classAvg) + ' 分' : '低于班均 ' + pf(m.report.classAvg - m.score) + ' 分') : '—') + '</td></tr>';

    var qRows = m.qs.map(function (q) {
      var nat = natOf(q);
      return '<tr class="' + (nat ? 'lost' : '') + '">' +
        '<td class="c num" style="font-weight:700">' + esc(q.no) + '</td>' +
        '<td class="c">' + esc(q.type) + '</td>' +
        '<td>' + esc(q.know) + '</td>' +
        '<td class="c">' + esc(q.level) + '</td>' +
        '<td class="c num' + (q.got === 0 ? ' zero' : '') + '">' + pf(q.got) + '/' + pf(q.full) + '</td>' +
        '<td class="c num" style="color:var(--ink-3)">' + (q.avg != null ? pf(q.avg) : '—') + '</td>' +
        '<td class="c num">' + rateText(pct(q.got, q.full)) + '%</td>' +
        '<td><span class="nat ' + NAT_CLS[nat] + '">' + NAT_TXT[nat] + '</span></td></tr>';
    }).join('');

    /* 学习建议：知识上（链 + 失分点归因表）/ 习惯上 / 方法上 */
    var dims = m.report.advice.dims || [];
    var knowledgeRows = m.lostSorted.slice(0, 8).map(function (q) {
      return '<tr><td class="c">' + esc(q.no) + '</td><td>' + esc(q.know) + '</td>' +
        '<td>' + esc(whyOf(m, q)) + '</td>' +
        '<td><span class="nat ' + NAT_CLS[natOf(q)] + '">' + NAT_TXT[natOf(q)] + '</span></td></tr>';
    }).join('');

    function dimList(items) {
      if (!items.length) return '<div class="blank-note" style="font-size:10.5px;color:var(--ink-3)">这一维度还没有填写建议，可在「编辑内容」里补。</div>';
      return '<ol class="li2">' + items.map(function (it) {
        return '<li><b>' + esc(it.title || '') + '</b>' + (it.desc ? rich(it.desc) : '') +
          (it.act ? '<span class="ev">动作：' + esc(it.act) + '</span>' : '') + '</li>';
      }).join('') + '</ol>';
    }
    var dimHabit = dimList(((dims[1] || {}).items) || []);
    var dimMethod = dimList(((dims[2] || {}).items) || []);

    return '' +
      '<header>' +
      '<div class="eyebrow">' + esc(SUBJECT_EN[m.record.subject] || 'ACADEMIC') + ' DIAGNOSTIC WORKBENCH · 老师版</div>' +
      '<h1>' + esc(meta.name) + '同学 · ' + esc(SUBJECTS[m.record.subject] || '') + '诊断工作台</h1>' +
      '<div class="meta">' +
      '<span>学校 <b>' + esc(meta.school || '—') + '</b></span>' +
      '<span>年级 <b>' + esc(meta.grade || '—') + '</b></span>' +
      '<span>考试 <b>' + esc(meta.exam) + '</b></span>' +
      '<span>得分 <b class="s">' + pf(m.score) + '</b></span>' +
      '<span>班均 <b>' + (m.report.classAvg != null ? pf(m.report.classAvg) : '—') + '</b></span>' +
      '<span>排名 <b>' + rankTxt + '</b></span>' +
      '</div></header>' +

      '<section><h2>一、成绩速览<em>' + m.modules.length + ' 个模块掌握程度 + 失分结构</em></h2>' +
      '<div class="hero"><div>' + radarSvg(m.modules) + '</div><div class="kpis">' + kpis + '</div></div>' +
      '<div class="verdict">' + esc(verdict) + '</div>' +
      '<div class="kind">' + kinds + '</div>' +
      '<table><thead><tr><th style="width:64px">题型</th><th class="c">题数</th><th class="c">满分</th>' +
      '<th class="c">得分</th><th class="c">得分率</th><th class="c">班均率</th><th>读法</th></tr></thead>' +
      '<tbody>' + typeRows + '</tbody></table></section>' +

      '<section><h2>二、逐题得分明细<em>' + m.qs.length + ' 题全量 · 性质标记决定后续处置</em></h2>' +
      '<table><thead><tr><th style="width:32px">题</th><th style="width:40px">题型</th><th>知识点</th>' +
      '<th class="c" style="width:38px">难度</th><th class="c" style="width:44px">得分</th>' +
      '<th class="c" style="width:44px">班均</th><th class="c" style="width:52px">得分率</th>' +
      '<th style="width:96px">性质</th></tr></thead><tbody>' + qRows + '</tbody></table>' +
      '<div class="lg"><span><span class="nat n0">掌握</span> 得分达到满分</span>' +
      '<span><span class="nat n1">错答或待查因</span> 本题未得分，结合卷面核对原因</span>' +
      '<span><span class="nat n2">部分得分</span> 得分在零分与满分之间</span>' +
      '<span><span class="nat n3">未作答</span> 卷面已确认空白</span></div></section>' +

      '<section><h2>三、层次定位<em>' + esc(bandLabel(m)) + '</em></h2>' +
      bandBar(m) +
      '<div class="bandnote">' +
      '<div class="bn now"><div class="t">现在位置</div>' + esc(bandNote.now) + '</div>' +
      '<div class="bn"><div class="t">缺口构成</div>' + esc(bandNote.gap) + '</div>' +
      '<div class="bn"><div class="t">入班建议</div>' + esc(bandNote.rec) + '</div></div></section>' +

      '<section><h2>四、学习建议<em>知识上 · 习惯上 · 方法上</em></h2>' +
      '<div class="dim"><div class="dimh"><span class="t">知识上</span><span class="d">每个失分点的考点归因</span></div>' +
      '<div class="dimb">' + chainBlock(m) +
      '<table><thead><tr><th style="width:32px">题</th><th style="width:150px">考点</th><th>错法</th><th style="width:76px">性质</th></tr></thead>' +
      '<tbody>' + knowledgeRows + '</tbody></table></div></div>' +
      '<div class="dim"><div class="dimh"><span class="t">习惯上</span><span class="d">可以立刻纠正的动作</span></div>' +
      '<div class="dimb">' + dimHabit + '</div></div>' +
      '<div class="dim"><div class="dimh"><span class="t">方法上</span><span class="d">该重不能省，该简不要绕</span></div>' +
      '<div class="dimb">' + dimMethod + '</div></div></section>' +

      '<footer><span>数据来源：本次试卷逐题统计 · 班均取自同班同卷</span>' +
      '<span>配套：家长版（结论与班型）｜学生版（错题重做）</span></footer>';
  }

  /* ============================================================
     学生版
     ============================================================ */
  function lines(n) {
    var out = '';
    for (var i = 0; i < n; i++) out += '<div class="line"></div>';
    return out;
  }

  function answerLines(q) {
    if (q.type === '选择') return 3;
    if (q.type === '填空') return 5;
    if (q.full >= 14) return 11;
    return 10;
  }

  function studentItems(m) {
    /* 重做顺序按题号走，和老板的学生版一致；先挑失分最多的 4 道，再按题号排 */
    var items = m.lostSorted.slice(0, 4).sort(byNo);
    var practice = m.report.practice || [];
    return items.map(function (q, i) {
      var w = wrongOf(m, q);
      var p = practice.filter(function (pp) {
        return pp.from && String(pp.from).indexOf(String(q.no)) >= 0;
      })[0] || practice[i] || null;
      return { q: q, w: w, p: p };
    });
  }

  function stepsList(steps) {
    if (!steps) return '';
    var arr = String(steps).split(/\n+/).filter(function (x) { return x.trim(); });
    return arr.map(function (s) { return '<li>' + rich(s) + '</li>'; }).join('');
  }

  function renderStudent(m) {
    var meta = m.report.meta;
    var items = studentItems(m);
    var rt = roleText('student');
    var simiCount = items.filter(function (it) { return it.p; }).length;

    var plan = items.map(function (it, i) {
      return '<div class="pr"><span class="n">错题 ' + (i + 1) + '</span>' +
        '<span class="k">第 ' + esc(it.q.no) + ' 题 · ' + esc(it.q.type) + ' · ' + pf(it.q.full) + ' 分　' + esc(it.q.know) + '</span>' +
        '<span class="s">丢 ' + pf(it.q.full - it.q.got) + ' 分</span>' +
        '<span class="b"><span class="box"></span>完成</span></div>';
    }).join('');

    var redo = items.map(function (it, i) {
      return '<div class="card"><div class="ch"><span class="tag">错题 ' + (i + 1) + '</span>' +
        '<span class="h">' + esc(it.q.know) + '</span>' +
        '<span class="m">第 ' + esc(it.q.no) + ' 题 · ' + esc(it.q.type) + ' · ' + pf(it.q.full) + ' 分 · 丢 ' + pf(it.q.full - it.q.got) + '</span></div>' +
        '<div class="cb"><div class="qtext">' + (it.w.question ? rich(it.w.question) : '见原卷<b>第 ' + esc(it.q.no) + ' 题</b>，把题目抄在下面再重做。') + '</div>' +
        '<div class="worklbl"><b>作答区</b>　把过程写完整，别只写答案</div>' +
        '<div style="margin-top:6px">' + lines(answerLines(it.q)) + '</div>' +
        '<div class="notepad"><div class="nr"><span class="nl">错题分析</span><span class="nl2"></span></div>' +
        '<div class="nr"><span class="nl">方法总结</span><span class="nl2"></span></div></div>' +
        '</div></div>';
    }).join('');

    var simi = items.filter(function (it) { return it.p; }).map(function (it, i) {
      return '<div class="card"><div class="ch"><span class="tag b">练习 ' + (i + 1) + '</span>' +
        '<span class="h">同类题 · 换数据不换解法</span>' +
        '<span class="m">对应第 ' + esc(it.q.no) + ' 题 · 答案见第三部分</span></div>' +
        '<div class="cb"><div class="qtext">' + rich(it.p.body || '') + '</div>' +
        '<div class="worklbl"><b>作答区</b>　写完再翻答案</div>' +
        '<div style="margin-top:6px">' + lines(it.q.type === '解答' ? 8 : 5) + '</div></div></div>';
    }).join('');

    var sol = items.map(function (it, i) {
      var w = it.w;
      var lv = it.q.level === '易' ? 'p1' : it.q.level === '难' ? 'p3' : 'p2';
      var chain = m.modulesByLoss.slice(0, 4).map(function (md, k) {
        return '<span class="lk' + (k === 0 ? ' now' : '') + '"><em>' + (k === 0 ? '本次' : '本卷') + '</em>' + esc(shortMod(md.name)) + '</span>' +
          (k < Math.min(4, m.modulesByLoss.length) - 1 ? '<span class="arw">·</span>' : '');
      }).join('');
      return '<div class="card solcard"><div class="ch"><span class="tag">解析 ' + (i + 1) + '</span>' +
        '<span class="h">第 ' + esc(it.q.no) + ' 题 · ' + esc(it.q.type) + '</span>' +
        '<span class="m">' + esc(it.q.know) + '</span></div>' +
        '<div class="cb">' +
        '<div class="pblock"><div class="lb">【题目回顾】</div><div class="qtext">' +
        (w.question ? rich(w.question) : '见原卷第 ' + esc(it.q.no) + ' 题：' + esc(it.q.know)) + '</div></div>' +
        '<div class="pblock"><div class="lb">【你的答案 / 正确答案】</div><div class="ans">' +
        '<div class="ab am"><span class="l">你的答案</span><span class="v">' + (w.mine ? rich(w.mine) : (it.q.blank ? '空白（未作答）' : '未录入答案')) + '</span></div>' +
        '<div class="ab ar"><span class="l">正确答案</span><span class="v">' + (w.right ? rich(w.right) : '—') + '</span></div>' +
        '</div></div>' +
        '<div class="pblock"><div class="lb">【考点】</div><div class="kv"><span>' + esc(w.know || it.q.know) + '</span></div></div>' +
        '<div class="pblock"><div class="lb">【难度】</div><div class="kv"><span class="pill ' + lv + '">' + esc(it.q.level) + '</span>' +
        '<span>' + esc(w.levelDesc || ('本题满分 ' + pf(it.q.full) + ' 分，得 ' + pf(it.q.got) + ' 分')) + '</span></div></div>' +
        '<div class="pblock"><div class="lb">【错误点】</div><div class="err">' +
        (w.errFlag ? '<span class="flag">' + esc(w.errFlag) + '</span>' : '') +
        rich(w.errText || whyOf(m, it.q)) + '</div></div>' +
        '<div class="pblock"><div class="lb">【本卷模块对照】</div><div class="linkrow">' + chain + '</div></div>' +
        '<div class="pblock"><div class="lb">【解析过程】</div><ol class="p">' + stepsList(w.steps) + '</ol>' +
        (w.tip ? '<div class="tip">' + rich(w.tip) + '</div>' : '') + '</div>' +
        '<div class="pblock"><div class="lb">【总结】</div><div class="err">' + rich(w.summary || '') + '</div></div>' +
        '</div></div>';
    }).join('');

    var solsimi = items.filter(function (it) { return it.p && it.p.sol; }).map(function (it, i) {
      return '<div class="sol-item"><span class="sn">练习 ' + (i + 1) + '</span>' + rich(it.p.sol) + '</div>';
    }).join('');

    var empty = !items.length
      ? '<div class="card"><div class="cb"><div class="qtext">这次没有失分题，不需要错题重做。可以直接进入下一阶段的学习。</div></div></div>'
      : '';

    return '' +
      '<header><div class="eyebrow">' + esc(SUBJECT_EN[m.record.subject] || 'ACADEMIC') + ' MISTAKE WORKBOOK · 学生版</div>' +
      '<h1>' + esc(meta.name) + '的错题整理和拓展本</h1>' +
      '<div class="sub">第一部分重做错题，第二部分做同类题，第三部分才对答案</div>' +
      '<div class="idline"><span>学校 <b>' + esc(meta.school || '—') + '</b></span>' +
      '<span>年级 <b>' + esc(meta.grade || '—') + '</b></span>' +
      '<span>本次得分 <b>' + pf(m.score) + '</b> / ' + pf(m.totalFull) + '</span>' +
      '<span>日期 <b>' + esc(meta.date) + '</b></span></div></header>' +

      '<div class="howto"><b>用法（先做后对）：</b><ol>' +
      '<li><b>重做。</b>不看后面的解析，把每道错题当新题做一遍，过程写在横线上。做不出来就在旁边打个「？」，别硬撑。</li>' +
      '<li><b>对答案。</b>翻到第三部分逐条核对，重点看「错误点」是不是和你写的一致；对的题也看一遍解析，确认是「真会」还是「碰巧」。</li>' +
      (simiCount ? '<li><b>练同类题。</b>第二部分有 ' + simiCount + ' 道同类题，做完再核对最后的答案。</li>' : '') + '</ol>' +
      (rt.note ? '<div style="margin-top:6px;font-size:10.5px;color:var(--ink-2)">' + rich(rt.note) + '</div>' : '') +
      '</div>' +

      '<div class="plan"><div class="ph">本次要重做的 ' + items.length + ' 道题</div>' + plan + '</div>' +
      empty +

      '<div class="part"><div class="pt">第一部分 · 错题重做</div><div class="pd">不看答案，独立完成</div></div>' +
      redo +
      (simi ? '<div class="part"><div class="pt">第二部分 · 同类题</div><div class="pd">换数据不换解法 · 答案在第三部分末尾</div></div>' + simi : '') +
      '<div class="part newpage"><div class="pt">第三部分 · 解析与答案</div><div class="pd">做完前面两部分再看</div></div>' +
      sol +
      (solsimi ? '<div class="part"><div class="pt">同类题答案</div><div class="pd">第二部分全部练习</div></div>' +
        '<div class="card solcard"><div class="cb">' + solsimi + '</div></div>' : '') +
      '<footer><span>本册由本次试卷错题生成，同类题已更换数据，解法完全一致</span>' +
      '<span>对照诊断：第 ' + items.map(function (it) { return esc(it.q.no); }).join('、') + ' 题</span></footer>';
  }

  /* ============================================================
     渲染入口
     ============================================================ */
  function render(container, record, opts) {
    opts = opts || {};
    state.record = record;
    state.readonly = !!opts.readonly;
    state.report = record.report && record.report.meta ? fillReport(record) : fillReport(record);
    if (opts.role) state.role = opts.role;
    else if (!state.role) state.role = 'teacher';
    var m = buildModel(record);
    state.model = m;
    state.questions = m.qs;

    var body = state.role === 'parent' ? renderParent(m)
      : state.role === 'student' ? renderStudent(m)
        : renderTeacher(m);

    container.innerHTML = '<div class="rp rp-' + state.role + '">' + '<div class="wrap">' + body + '</div>' + '</div>';
    syncToolbar();
    return m;
  }

  function setRole(role, container) {
    if (!state.record || !state.model) return;
    state.role = role;
    render(container || document.getElementById('rpt-root'), state.record, { readonly: state.readonly, role: role });
    var url = new URL(win.location.href);
    url.searchParams.set('role', role);
    win.history.replaceState({}, '', url.toString());
  }

  /* ============================================================
     工具栏
     ============================================================ */
  function syncToolbar() {
    $$('[data-role-btn]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-role-btn') === state.role);
    });
    var hint = document.getElementById('rpt-role-note');
    if (hint) hint.textContent = ROLE_NOTES[state.role] || '';
    var edit = document.getElementById('rpt-edit');
    if (edit) edit.hidden = state.readonly;
    var back = document.getElementById('rpt-back');
    if (back) back.hidden = state.readonly || state.role === 'parent' && false;
  }

  function bindToolbar(record, root) {
    var print = document.getElementById('rpt-print');
    if (print) print.addEventListener('click', function () { win.print(); });
    var edit = document.getElementById('rpt-edit');
    if (edit) edit.addEventListener('click', function () { openEditor(record, root); });
    var back = document.getElementById('rpt-back');
    if (back) back.href = 'v2/paper.html?record=' + record.id;
    $$('[data-role-btn]').forEach(function (b) {
      b.addEventListener('click', function () { setRole(b.getAttribute('data-role-btn'), root); });
    });
    syncToolbar();
  }

  /* ============================================================
     编辑抽屉（只改人手写的部分）
     ============================================================ */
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

  function field(label, value, opts) {
    opts = opts || {};
    var val = value == null ? '' : String(value);
    var control;
    if (opts.textarea) {
      control = '<textarea rows="' + (opts.rows || 4) + '" data-k="' + opts.key + '"' +
        (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + '>' + esc(val) + '</textarea>';
    } else {
      control = '<input type="' + (opts.number ? 'number' : 'text') + '"' +
        (opts.number ? ' step="' + (opts.step || '0.1') + '"' : '') + ' data-k="' + opts.key + '"' +
        (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + ' value="' + esc(val) + '">';
    }
    return '<label class="ed-field' + (opts.wide ? ' wide' : '') + '"><span>' + esc(label) + '</span>' + control +
      (opts.hint ? '<small>' + esc(opts.hint) + '</small>' : '') + '</label>';
  }

  function openEditor(record, root) {
    if (state.readonly) return;
    var draftCopy = JSON.parse(JSON.stringify(state.report));
    var mask = document.createElement('div');
    mask.className = 'editor-mask';
    var panel = document.createElement('aside');
    panel.className = 'editor';
    panel.innerHTML = '<div class="editor-head"><h2>编辑报告内容</h2><span class="sub">算得出来的部分是自动的，这里只填要人写的部分</span></div>' +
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
        field('考试名称', meta.exam, { key: 'meta.exam', wide: true }) +
        field('报告日期', meta.date, { key: 'meta.date', wide: true, ph: '2026 年 12 月 6 日' }) +
        '</div></div>';
    }
    function secScore() {
      return '<div class="ed-sec"><h3>分数与层次</h3><div class="ed-grid">' +
        field('卷面满分', draftCopy.full, { key: 'full', number: true, step: '0.5' }) +
        field('班级平均分', draftCopy.classAvg == null ? '' : draftCopy.classAvg, { key: 'classAvg', number: true, ph: '留空则不显示班均' }) +
        field('班级人数', draftCopy.classSize == null ? '' : draftCopy.classSize, { key: 'classSize', number: true, ph: '可留空' }) +
        field('班级排名', draftCopy.rank == null ? '' : draftCopy.rank, { key: 'rank', number: true, step: '1', ph: '可留空' }) +
        '</div></div>';
    }
    function secRole() {
      var role = draftCopy.role || {};
      return '<div class="ed-sec"><h3>三份的文案（留空则用自动生成的）</h3>' +
        field('家长版 · 一句话结论', role.parent && role.parent.verdict, { key: 'role.parent.verdict', wide: true, textarea: true, rows: 3, ph: '留空按模块达标情况自动生成' }) +
        '<div class="ed-grid">' +
        field('家长版 · 现在位置', role.parent && role.parent.band && role.parent.band.now, { key: 'role.parent.band.now', wide: true, textarea: true, rows: 2 }) +
        '</div><div class="ed-grid">' +
        field('家长版 · 缺口构成', role.parent && role.parent.band && role.parent.band.gap, { key: 'role.parent.band.gap', wide: true, textarea: true, rows: 2 }) +
        '</div><div class="ed-grid">' +
        field('家长版 · 入班理由', role.parent && role.parent.band && role.parent.band.rec, { key: 'role.parent.band.rec', wide: true, textarea: true, rows: 2 }) +
        '</div><div class="ed-grid">' +
        field('老师版 · 一句话诊断', role.teacher && role.teacher.verdict, { key: 'role.teacher.verdict', wide: true, textarea: true, rows: 3, ph: '留空按失分结构自动生成' }) +
        '</div><div class="ed-grid">' +
        field('学生版 · 封面补充说明', role.student && role.student.note, { key: 'role.student.note', wide: true, textarea: true, rows: 2, ph: '可留空' }) +
        '</div></div>';
    }
    function secWrongs() {
      var cards = draftCopy.wrongs || [];
      if (!cards.length) return '<div class="ed-sec"><h3>错题解析</h3><div class="blank-note">这次没有失分题。</div></div>';
      var html = cards.map(function (w, i) {
        return '<details class="ed-card"' + (i === 0 ? ' open' : '') + '><summary>第 ' + esc(w.n) + ' 题 · ' + esc(w.title || '') +
          '<span class="quiet">' + (w.errText ? '已填' : '待填') + '</span></summary><div class="ed-card-body"><div class="ed-grid">' +
          field('小标题', w.title, { key: 'w.' + i + '.title', wide: true }) +
          field('你的答案', w.mine, { key: 'w.' + i + '.mine', ph: '如：D　x = 5' }) +
          field('正确答案', w.right, { key: 'w.' + i + '.right', ph: '如：B　x = 7' }) +
          field('题目原文（可留空）', w.question, { key: 'w.' + i + '.question', wide: true, textarea: true, rows: 3, ph: '粘贴题干；留空则显示「见原卷第 N 题」' }) +
          field('题目考点', w.know, { key: 'w.' + i + '.know', wide: true, textarea: true, rows: 2 }) +
          field('难度说明', w.levelDesc, { key: 'w.' + i + '.levelDesc', wide: true, textarea: true, rows: 2 }) +
          field('错误标签', w.errFlag, { key: 'w.' + i + '.errFlag', ph: '如：漏乘' }) +
          field('错误点', w.errText, { key: 'w.' + i + '.errText', wide: true, textarea: true, rows: 3, ph: '学生是怎么错的、错在哪一步' }) +
          field('解析过程', w.steps, { key: 'w.' + i + '.steps', wide: true, textarea: true, rows: 6, hint: '每行一步，冒号前是步骤名' }) +
          field('防错口诀 / 提示', w.tip, { key: 'w.' + i + '.tip', wide: true, textarea: true, rows: 2 }) +
          field('总结', w.summary, { key: 'w.' + i + '.summary', wide: true, textarea: true, rows: 3 }) +
          '</div></div></details>';
      }).join('');
      return '<div class="ed-sec"><h3>错题解析（学生版解析页 / 家长版失分说明）</h3>' + html + '</div>';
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
            field('说明', it.desc, { key: pre + '.desc', wide: true, textarea: true, rows: 4 }) +
            field('建议动作', it.act, { key: pre + '.act', wide: true, textarea: true, rows: 2 }) +
            '</div></div>';
        }).join('');
        return '<details class="ed-card"' + (di === 0 ? ' open' : '') + '><summary>维度' + esc(d.idx || (di + 1)) + ' · ' + esc(d.title) +
          '<span class="quiet">' + (d.items || []).length + ' 条</span></summary><div class="ed-card-body">' +
          field('维度副标题', d.sub, { key: 'd.' + di + '.sub', wide: true }) + items +
          '<button class="ed-add" type="button" data-add="advice.' + di + '">＋ 加一条建议</button></div></details>';
      }).join('');
      return '<div class="ed-sec"><h3>学习建议（三个层面 → 三张卡）</h3>' +
        field('阶段目标', adv.goal, { key: 'advice.goal', wide: true, textarea: true, rows: 3 }) +
        '<div style="height:10px"></div>' + dims + '</div>';
    }
    function secPractice() {
      var list = draftCopy.practice || [];
      var html = list.map(function (p, i) {
        var pre = 'p.' + i;
        return '<div class="ed-sub"><div class="ed-sub-head"><b>' + esc(p.tag || ('练习 ' + (i + 1))) + '</b>' +
          '<button class="ed-del" type="button" data-del="practice.' + i + '">删除</button></div><div class="ed-grid">' +
          field('标签', p.tag, { key: pre + '.tag', ph: '练习 1 / 挑战' }) +
          field('对应题', p.from, { key: pre + '.from', ph: '第 8 题 · 去括号解方程' }) +
          field('题面', p.body, { key: pre + '.body', wide: true, textarea: true, rows: 4 }) +
          field('解析', p.sol, { key: pre + '.sol', wide: true, textarea: true, rows: 6 }) +
          '</div></div>';
      }).join('');
      return '<div class="ed-sec"><h3>同类题（学生版第二部分）</h3>' + html +
        '<button class="ed-add" type="button" data-add="practice">＋ 加一道同类题</button></div>';
    }

    function paint() {
      body.innerHTML = secMeta() + secScore() + secRole() + secWrongs() + secAdvice() + secPractice();
    }
    paint();

    function setPath(path, value) {
      var parts = path.split('.');
      if (parts[0] === 'meta') { draftCopy.meta[parts[1]] = value; return; }
      if (parts[0] === 'role') {
        var r = draftCopy.role = draftCopy.role || {};
        if (parts[1] === 'parent') {
          r.parent = r.parent || { band: {} };
          r.parent.band = r.parent.band || { now: '', gap: '', rec: '' };
          if (parts[2] === 'verdict') r.parent.verdict = value;
          else if (parts[2] === 'band') r.parent.band[parts[3]] = value;
          return;
        }
        if (parts[1] === 'teacher') {
          r.teacher = r.teacher || { band: {} };
          r.teacher.band = r.teacher.band || { now: '', gap: '', rec: '' };
          if (parts[2] === 'verdict') r.teacher.verdict = value;
          else if (parts[2] === 'band') r.teacher.band[parts[3]] = value;
          return;
        }
        if (parts[1] === 'student') {
          r.student = r.student || {};
          r.student.note = value;
          return;
        }
        return;
      }
      if (parts[0] === 'w') { draftCopy.wrongs[+parts[1]][parts[2]] = value; return; }
      if (parts[0] === 'd') { draftCopy.advice.dims[+parts[1]][parts[2]] = value; return; }
      if (parts[0] === 'a') {
        var it = draftCopy.advice.dims[+parts[1]].items[+parts[2]];
        it[parts[3]] = value;
        return;
      }
      if (parts[0] === 'p') { draftCopy.practice[+parts[1]][parts[2]] = value; return; }
      if (path === 'full') { draftCopy.full = num(value, draftCopy.full); return; }
      if (path === 'classAvg') { draftCopy.classAvg = value === '' ? null : num(value, null); return; }
      if (path === 'classSize') { draftCopy.classSize = value === '' ? null : num(value, null); return; }
      if (path === 'rank') { draftCopy.rank = value === '' ? null : num(value, null); return; }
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
        render(root, record, { readonly: false, role: state.role });
        close();
      }).catch(function (err) {
        st.className = 'status bad';
        st.textContent = err.message || '保存失败';
      });
    });
  }

  /* ============================================================
     挂载
     ============================================================ */
  function qs(name) {
    var p = new URLSearchParams(win.location.search);
    return p.get(name) || '';
  }

  function mount() {
    var id = qs('record') || qs('id');
    var root = document.getElementById('rpt-root');
    if (!id) {
      root.innerHTML = '<div class="rpt-error">这个地址缺少诊断记录编号。<br>请从<a href="v2/paper.html">试卷诊断</a>里打开某条记录。</div>';
      return;
    }
    state.role = qs('role') || 'teacher';
    root.innerHTML = '<div class="rpt-loading">正在读取诊断记录…</div>';
    api('get?id=' + encodeURIComponent(id)).then(function (record) {
      if (!record || !record.id) throw new Error('没有找到这条记录');
      state.record = record;
      render(root, record, { readonly: false, role: state.role });
      bindToolbar(record, root);
      if (qs('edit') === '1') openEditor(record, root);
    }).catch(function (err) {
      root.innerHTML = '<div class="rpt-error"><b>读不出来：</b>' + esc(err.message || '未知错误') +
        '<br><br>可能是这条记录不存在，或登录状态过期。回到<a href="v2/paper.html">试卷诊断</a>再打开一次。</div>';
    });
  }

  win.SiyueReport = { render: render, setRole: setRole, draft: draft, mount: mount, api: api };

  if (document.body && document.body.getAttribute('data-report-app') === 'owner') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
  }
})(window);
