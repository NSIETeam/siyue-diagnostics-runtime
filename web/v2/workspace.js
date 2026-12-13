(function () {
  'use strict';
  const entries = [
    ['math','数学','一至九年级 · 高中','algebra'],
    ['chinese','语文','一至九年级 · 高中','book'],
    ['english','英语','三至九年级 · 高中','language'],
    ['physics','物理','八至九年级 · 高中','pendulum'],
    ['chemistry','化学','九年级 · 高中','flask'],
    ['biology','生物','七至九年级 · 高中','leaf'],
    ['history','历史','七至九年级 · 高中','column'],
    ['geography','地理','七至九年级 · 高中','globe'],
    ['science','科学','一至六年级','orbit'],
    ['morality','道德与法治','一至九年级','scales']
  ];
  const symbols={
    algebra:'<path d="M4 21 20 5v16H4Zm7-3h5v-5M4 6h6M7 3v6"/>',
    book:'<path d="M12 6.5C9 4.6 6 4 2.5 5v14c3.5-1 6.5-.4 9.5 1.5 3-1.9 6-2.5 9.5-1.5V5c-3.5-1-6.5-.4-9.5 1.5Zm0 0v14"/>',
    language:'<path d="M3 17 8 5l5 12M5 13h6m3-3c4-2 6 .4 6 3v5m0-5c-5-2-7 3-4.2 4.2 1.4.6 3-.1 4.2-1.7"/>',
    pendulum:'<path d="M3 4h18M9 4v10m1-10 7 10"/><circle cx="9" cy="17" r="3"/><circle cx="18" cy="16.5" r="2.6"/>',
    flask:'<path d="M8 3h8m-6 0v7L4.6 18a2.2 2.2 0 0 0 2 3h11a2.2 2.2 0 0 0 1.9-3L14 10V3M7.5 14.5c2.2-1.5 5 1.7 9.2.2"/><circle cx="12" cy="17.5" r=".7"/>',
    leaf:'<path d="M20.5 3.5C11 3 4 5 4 12.8 4 17 6.8 19 10.8 18c6.7-1.3 8.4-7.9 9.7-14.5ZM3 21 15.5 8.5m-6.9 7V11m3.3 1.1H16"/>',
    column:'<path d="m3 8 9-5 9 5H3Zm1 12h16M3 22h18M6 10v8m4-8v8m4-8v8m4-8v8"/>',
    globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.3" ry="9"/><path d="M3 12h18M5 7.4c4 2 10 2 14 0M5 16.6c4-2 10-2 14 0"/>',
    orbit:'<ellipse cx="12" cy="12" rx="10" ry="4.4" transform="rotate(-35 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4.4" transform="rotate(56 12 12)"/><circle cx="12" cy="12" r="1.3"/>',
    scales:'<path d="M12 3v17m-5 1h10M4 7l16-2M5 7l-3 7h6L5 7Zm14-2-3 7h6l-3-7Z"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
  };
  function icon(key) {
    const span=document.createElement('span');span.className='subject-icon';span.setAttribute('aria-hidden','true');
    span.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">'+symbols[key]+'</svg>';
    return span;
  }
  const app=document.getElementById('view');
  const intro=document.querySelector('.intro');
  let stage='';
  const stageNames=['小学','初中','高中'];
  const catalog=new Map(entries.map(row=>[row[1],row]));
  function filterControl(allowed,onChange) {
    const select=document.createElement('select');select.className='stage-select';select.setAttribute('aria-label','筛选学段');
    for (const option of ['',...allowed]) select.add(new Option(option||'全部学段',option));
    select.value=allowed.includes(stage)?stage:'';
    select.onchange=()=>{stage=select.value;onChange();};
    return select;
  }
  function filterSubjects(grid) {
    for (const card of grid.children) card.hidden=!!stage && !card.dataset.stages.split(' ').includes(stage);
  }
  function presentHome(grid) {
    const head=app.querySelector('.step-head');
    const link=document.createElement('a');link.href='children/history.html';link.className='history-link';
    link.append(icon('clock'),'诊断记录');
    const tools=document.createElement('div');tools.className='home-tools';tools.append(filterControl(stageNames,()=>filterSubjects(grid)),link);head.append(tools);
    for (const card of grid.children) {
      const row=catalog.get(card.querySelector('strong').textContent);
      if (!row) continue;
      card.dataset.subject=row[0];
      if (document.body.classList.contains('campus-app')) card.classList.add('card');
      const source=card.querySelector('small');source.textContent=row[2];
      card.dataset.stages=(row[2].startsWith('一')||row[2].startsWith('三')?'小学 ':'')+(row[2].includes('九')?'初中 ':'')+(row[2].includes('高中')?'高中':'');
      card.prepend(icon(row[3]));
    }
    filterSubjects(grid);
  }
  function presentVolumes() {
    const headings=[...app.querySelectorAll('.subhead')], allowed=headings.map(el=>el.querySelector('h2').textContent);
    function showGroups(){for(const h of headings){h.hidden=Boolean(stage && allowed.includes(stage) && h.querySelector('h2').textContent!==stage);h.nextElementSibling.hidden=h.hidden;}}
    const head=app.querySelector('.step-head');head.append(filterControl(allowed,showGroups));showGroups();
  }
  // The shared wizard replaces direct view children on navigation. Subject data and
  // answers continue to be owned by that controller, including resume and history.
  function refresh() {
    const grid=app.querySelector(':scope > .grid');
    intro.hidden=!grid;
    if(grid && !grid.dataset.v2){grid.dataset.v2='1';presentHome(grid);presentBankSearch();}
    const volumes=app.querySelector(':scope > .vol-grid');
    if(volumes && !volumes.dataset.v2){volumes.dataset.v2='1';presentVolumes();}
  }
  const sourceNames = {diagnostic:'学情诊断题库', platform:'思跃共享题库', materials:'校区教材题库'};
  function node(tag, text, cls) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function control(label, click, cls) {
    const b = node('button',label,cls);
    b.type = 'button'; b.addEventListener('click',click);
    return b;
  }
  function presentBankSearch() {
    const params = new URLSearchParams(location.search);
    if (!document.body.dataset.bankOpened) {
      if (params.has('exam')) {
        window.SiyueExamLookup.open(params.get('exam'), params.get('examSubject'), params.get('examType'));
      } else if (params.has('bank')) {
        openBank(params.get('bank').slice(0,120),'math');
      }
      document.body.dataset.bankOpened='1';
    }
    app.querySelector('.history-link')?.after(
      control('联合题库',() => openBank('','math'),'bank-open'),
      control('中高考真题',() => window.SiyueExamLookup.open(),'bank-open')
    );
  }
  function figure(parent, svg, alt) {
    if (typeof svg !== 'string' || !svg.startsWith('<svg')) return;
    const img = node('img',null,'cnm-practice-figure');
    img.alt = alt; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); parent.append(img);
  }
  function questionBody(item) {
    const body = node('div',null,'bank-body'), q = item.originalQuestion;
    body.append(node('p',item.stem));
    figure(body,q?.figure,'题目配图');
    (item.options || []).forEach((text,index) => {
      const choice = q?.choices?.[index];
      const row = node('div',(choice?.key || 'ABCDEFGH'[index]) + '．' + (q?.hideChoiceText && choice?.figure ? '' : text));
      figure(row,choice?.figure,text || '选项配图'); body.append(row);
    });
    window.SiyueQuestionMath.render(body);
    return body;
  }
  function printQuestion(item, subject) {
    const sheet = node('section',null,'cnm-practice-sheet'), header = node('header',null,'cnm-practice-head');
    const logo = node('img',null,'cnm-practice-logo');
    logo.src = new URL('assets/icons/siyue-peiyou-logo.png', document.baseURI).href;
    logo.alt = '思跃培优';
    header.append(logo,node('h2','知识点练习'),node('p',[item.subject,item.pointName].filter(Boolean).join(' · ')));
    const article = node('article',null,'cnm-practice-question');
    article.append(questionBody(item),node('small',[item.sourceLabel,item.sourceRef].join(' · ')));
    sheet.append(header, article);
    window.SiyueReportPractice.printSheet(sheet,subject);
  }
  function bankCard(item, subject) {
    const row = node('details',null,'bank-item'), summary = node('summary');
    const use = item.sourceKey === 'diagnostic' ? '' : item.autoGrade ? '可自动判分' : '讲评参考';
    const rawId = item.sourceKey === 'diagnostic' ? item.id : item.id.slice(item.sourceKey.length + 1);
    const refs = (item.sourceRef || '').split(' · ').filter(v => v && v !== rawId);
    const heading = node('strong',item.stem);
    window.SiyueQuestionMath.render(heading);
    summary.append(heading,node('small',[use,item.pointName,
      item.grade ? (typeof item.grade === 'number' ? '' : item.grade) : '', ...refs.slice(0,2)].filter(Boolean).join(' · ')));
    row.append(summary,questionBody(item));
    if (item.answer || item.analysis) {
      const details = node('details',null,'bank-answer');
      details.append(node('summary','答案与解析'));
      if (item.answer != null) details.append(node('p',String(item.answer)));
      if (item.analysis) details.append(node('p',item.analysis));
      window.SiyueQuestionMath.render(details); row.append(details);
    }
    const provenance = node('details',null,'bank-provenance');
    provenance.append(node('summary','题源详情'),node('p',[item.sourceLabel,...refs].filter(Boolean).join(' · ')),node('code',rawId));
    row.append(provenance);
    const actions = node('div',null,'bank-actions');
    if (item.requiresOriginal) actions.append(node('small','完整图文和排版请打开原题。'));
    else actions.append(control('打印学生版',() => printQuestion(item,subject)));
    if (item.sourceUrl) {
      const url = new URL(item.sourceUrl, location.origin);
      if (['http:','https:'].includes(url.protocol)) {
        const a = node('a',item.sourceKey === 'materials' ? '在工作台查看和打印' : '打开原题来源');
        a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; actions.append(a);
      }
    }
    row.append(actions);
    return row;
  }
  let bankDialog, searchTurn = 0;
  function openBank(query = '', subject = 'math') {
    if (!bankDialog) {
      bankDialog = node('dialog',null,'bank-dialog');
      bankDialog.setAttribute('aria-labelledby','bank-dialog-name');
      bankDialog.innerHTML = '<div class="bank-shell"><header><h2 id="bank-dialog-name">联合题库</h2><button type="button" class="bank-close" aria-label="关闭题库">×</button></header><form class="bank-query"><label>学科<select name="subject"></select></label><label>学段<select name="stage"><option value="">全部学段</option><option>小学</option><option>初中</option><option>高中</option></select></label><label class="bank-keyword">关键词<input type="search" name="q" maxlength="120" required placeholder="输入题干或知识点"></label><button type="submit">搜索</button></form><div class="bank-status" role="status"></div><div class="bank-results"></div></div>';
      document.body.append(bankDialog);
      const form = bankDialog.querySelector('form');
      const sources = node('details', null, 'bank-public-sources');
      sources.append(node('summary', '公开高考真题库'));
      for (const [label, url] of [
        ['GAOKAO-Bench · 2010–2022 全国卷分科真题', 'https://github.com/OpenLMLab/GAOKAO-Bench/tree/6dbb24f8d8439041e5431c4c184a582182a6ce9c/Data'],
        ['新高考数学 · 全国Ⅰ、Ⅱ卷逐题原文', 'https://github.com/TsubameHata/gaokao_math_corpus']
      ]) {
        const link = node('a', label);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        sources.append(link);
      }
      const exam = node('div', null, 'bank-actions bank-switch');
      exam.append(control('检索中高考真题', () => {
        bankDialog.close();
        window.SiyueExamLookup.open('', form.elements.subject.value);
      }));
      form.before(exam);
      form.after(sources);
      entries.forEach(([id,name]) => form.elements.subject.add(new Option(name,id)));
      form.addEventListener('submit',e => {e.preventDefault();searchBank(1);});
      form.addEventListener('input',() => {searchTurn++; bankDialog.querySelector('.bank-status').textContent='';bankDialog.querySelector('.bank-results').replaceChildren();});
      bankDialog.querySelector('.bank-close').onclick = () => bankDialog.close();
      bankDialog.addEventListener('close',() => {searchTurn++;});
    }
    const form = bankDialog.querySelector('form');
    form.elements.q.value = query; form.elements.subject.value = subject || 'math'; form.elements.stage.value = '';
    if (!bankDialog.open) bankDialog.showModal();
    form.elements.q.focus(); searchBank(1);
  }
  async function searchBank(page) {
    const form = bankDialog.querySelector('form'), status = bankDialog.querySelector('.bank-status');
    const out = bankDialog.querySelector('.bank-results'), term = form.elements.q.value.trim();
    const turn = ++searchTurn, subject = form.elements.subject.value;
    out.replaceChildren(); status.textContent = term ? '正在检索…' : '输入关键词，同时查询三个题库。';
    if (!term) return;
    try {
      const data = await window.SiyueBank.searchAll(term,{subject,stage:form.elements.stage.value,page});
      if (turn !== searchTurn || !bankDialog.open) return;
      if (page === 1) window.SiyuePlatform?.event('bank_searched',{subject,count:data.items.length});
      const ordering = ['platform','materials','diagnostic'];
      const notes = [];
      for (const key of ordering) {
        const items = data.items.filter(q => q.sourceKey === key);
        const s = data.sources[key] || {};
        if (s.status === 'forbidden') notes.push(sourceNames[key] + '需要原平台访问权限');
        if (s.status === 'unavailable') notes.push(sourceNames[key] + '暂时无法读取');
        if (s.status === 'partial') notes.push(sourceNames[key] + '部分学段暂时无法读取');
        if (s.status === 'unsupported') notes.push(sourceNames[key] + '尚未收录该学科');
        if (!items.length) continue;
        const group = node('section',null,'bank-group');
        group.append(node('h3',sourceNames[key]),...items.map(q=>bankCard(q,subject))); out.append(group);
      }
      status.textContent = ['本页 '+data.items.length+' 道题',...notes].join('。');
      const hasNext = Object.values(data.sources).some(v=>v.hasMore);
      if (page > 1 || hasNext) {
        const nav = node('div',null,'bank-page');
        const prev = control('上一页',()=>searchBank(page-1)), next = control('下一页',()=>searchBank(page+1));
        prev.disabled=page===1; next.disabled=!hasNext;
        nav.append(prev,node('span','第 '+page+' 页'),next);out.append(nav);
      }
    } catch {
      if (turn === searchTurn) status.textContent = '搜索暂时无法完成，请重试。';
    }
  }
  window.SiyueBankBrowse = {open:openBank};
  new MutationObserver(refresh).observe(app,{childList:true});
})();
