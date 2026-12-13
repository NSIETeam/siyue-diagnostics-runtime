// Portable snapshots for the classroom and knowledge-graph wrongbooks.
(function () {
  'use strict';
  const format = 'cnm.wrongbook.exchange';
  const metaKey = 'cnmWrong.exchange.v1';
  const storage = () => window.SiyueStorage || localStorage;
  const book = window.SiyueWrong;
  const profiles = window.SiyueChildren;
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const maxBytes = 16 * 1024 * 1024;
  const invalid = (message) => {
    throw new Error(message);
  };
  const fits = (value, length) => typeof value === 'string' && value.length <= length;
  const idOK = (id) =>
    fits(id, 128) &&
    /^[a-zA-Z0-9_-]+$/.test(id) &&
    !['__proto__', 'prototype', 'constructor'].includes(id);
  function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function fields(obj, keys) {
    if (!object(obj) || Object.keys(obj).some((key) => !keys.includes(key)))
      invalid('文件包含不支持的字段。');
  }
  function id() {
    return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
      n.toString(16).padStart(8, '0'),
    ).join('');
  }
  function metadata() {
    const raw = storage().getItem(metaKey);
    if (raw !== null) {
      const value = JSON.parse(raw);
      if (!idOK(value.site) || !object(value.bindings)) invalid('本机交换记录损坏，请检查浏览器存储。');
      return value;
    }
    const fresh = { site: id(), bindings: {} };
    storage().setItem(metaKey, JSON.stringify(fresh));
    return fresh;
  }
  const svgTags = new Set(
    'svg g defs marker line polyline polygon rect path circle ellipse text tspan title desc'.split(' '),
  );
  const svgAttrs = new Set(
    'xmlns viewBox width height points fill fill-opacity stroke x1 y1 x2 y2 stroke-width stroke-dasharray stroke-linejoin stroke-linecap stroke-opacity opacity d cx cy r rx ry x y font-family font-weight font-size text-anchor dominant-baseline id markerWidth markerHeight refX refY orient marker-end marker-start marker-mid transform'.split(
      ' ',
    ),
  );
  function checkFigure(svg) {
    if (svg == null || svg === '') return;
    if (!fits(svg, 150000) || !svg.startsWith('<svg') || /<!|<\?/.test(svg)) invalid('题图格式不正确。');
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (doc.documentElement.localName !== 'svg') invalid('题图无法读取。');
    for (const node of doc.querySelectorAll('*')) {
      if (!svgTags.has(node.tagName)) invalid('题图包含不支持的元素。');
      for (const attr of node.attributes) {
        if (
          !svgAttrs.has(attr.name) ||
          (/url|[\\@]|\/\*/i.test(attr.value) && !/^url\(#[\w.-]+\)$/.test(attr.value)) ||
          (attr.name === 'xmlns' && attr.value !== 'http://www.w3.org/2000/svg')
        )
          invalid('题图包含不支持的属性。');
      }
    }
  }
  function checkRow(row) {
    fields(row, [
      'qid',
      'topicId',
      'topic',
      'subject',
      'prompt',
      'choices',
      'answer',
      'explanation',
      'count',
      'chosen',
      'kind',
      'ts',
      'figure',
      'hideChoiceText',
    ]);
    if (
      !fits(row.qid, 16000) ||
      !row.qid ||
      !fits(row.subject, 64) ||
      !row.subject ||
      !['wrong', 'skip'].includes(row.kind) ||
      !Number.isSafeInteger(row.ts) ||
      row.ts <= 0 ||
      !Number.isSafeInteger(row.count) ||
      row.count <= 0 ||
      !['topicId', 'topic', 'prompt', 'answer', 'chosen', 'explanation'].every((k) =>
        fits(row[k], 4000),
      ) ||
      !row.prompt.trim() ||
      (row.hideChoiceText !== undefined && typeof row.hideChoiceText !== 'boolean')
    )
      invalid('题目内容或作答记录不完整。');
    checkFigure(row.figure);
    if (row.choices == null) return;
    if (!Array.isArray(row.choices) || row.choices.length > 100) invalid('题目选项格式不正确。');
    const keys = new Set();
    for (const choice of row.choices) {
      fields(choice, ['key', 'text', 'figure']);
      if (!fits(choice.key, 4000) || !choice.key || keys.has(choice.key) || !fits(choice.text, 4000))
        invalid('选项内容无效或重复。');
      keys.add(choice.key);
      checkFigure(choice.figure);
    }
  }
  function parseFile(raw) {
    const data = JSON.parse(raw);
    fields(data, ['format', 'version', 'site', 'owner', 'rows']);
    if (data.format !== format || data.version !== 1 || !idOK(data.site))
      invalid('请使用错题本导出的第 1 版交换文件。');
    fields(data.owner, ['id', 'name', 'kind']);
    const owner = data.owner;
    if (
      !idOK(owner.id) ||
      !fits(owner.name, 128) ||
      !owner.name.trim() ||
      owner.kind !== kindOf(owner.id)
    )
      invalid('错题归属无效。');
    if (!Array.isArray(data.rows) || data.rows.length > book.MAX_PER_BUCKET) invalid('错题数量无效。');
    const qids = new Set();
    for (const row of data.rows) {
      checkRow(row);
      if (qids.has(row.qid)) invalid('文件内有重复的题目标识。');
      qids.add(row.qid);
    }
    return data;
  }
  function kindOf(owner) {
    return owner === book.GUEST ? 'guest' : /^classroom-\d+$/.test(owner) ? 'classroom' : 'student';
  }
  function binding(meta, data, dest) {
    const from = data.owner;
    if (from.kind !== dest.kind)
      invalid('归属类型不同。未建档和全班记录可能包含多位学生，请切换到同类型的错题本。');
    if (from.kind === 'classroom' && from.id !== dest.id)
      invalid('这份错题来自另一堂课，请选择同一课堂的记录。');
    if (
      from.kind === 'student' &&
      dest.kind === 'student' &&
      ((data.site === meta.site && from.id !== dest.id) ||
        (from.id !== dest.id && from.name.normalize('NFKC') !== dest.name.normalize('NFKC')))
    )
      invalid('学生不匹配。请先选中「' + from.name + '」的档案，再导入。');
    if (data.site === meta.site && from.id === dest.id) return {};
    const pairs = {};
    // Bind the explicitly matched source and destination buckets on this device.
    pairs[JSON.stringify(['from', data.site, from.id])] = dest.id;
    if (from.kind === 'student') pairs[JSON.stringify(['student', data.site, dest.id])] = from.id;
    for (const [key, value] of Object.entries(pairs)) {
      if (own(meta.bindings, key) && meta.bindings[key] !== value)
        invalid('这份记录已经绑定到另一位学生或课堂，请切换到原归属。');
    }
    return pairs;
  }
  function merge(data, dest) {
    const meta = metadata();
    const pairs = binding(meta, data, dest);
    const raw = storage().getItem(book.KEY);
    const all = raw === null ? {} : JSON.parse(raw);
    if (!object(all) || (own(all, dest.id) && !Array.isArray(all[dest.id])))
      invalid('本机错题数据异常，已取消合并。');
    const rows = new Map(book.list(dest.id).map((r) => [r.qid, r]));
    let changed = 0;
    for (const row of data.rows) {
      const prior = rows.get(row.qid);
      if (!prior || row.ts > prior.ts || (row.ts === prior.ts && row.count > prior.count)) {
        rows.set(row.qid, { ...row, count: Math.max(prior?.count || 0, row.count) });
        changed++;
      }
    }
    if (rows.size > book.MAX_PER_BUCKET)
      invalid('合并后超过每人的 ' + book.MAX_PER_BUCKET + ' 题上限。请先整理后再导入。');
    const linked = Object.keys(pairs).some((key) => !own(meta.bindings, key));
    const originalMeta = linked ? JSON.stringify(meta) : '';
    if (linked) {
      Object.assign(meta.bindings, pairs);
      storage().setItem(metaKey, JSON.stringify(meta));
    }
    if (changed) {
      all[dest.id] = [...rows.values()].sort((a, b) => a.ts - b.ts);
      // SiyueWrong.record counts a new classroom answer; restoring snapshots must
      // preserve counts and replace only this bucket in a single storage write.
      try {
        storage().setItem(book.KEY, JSON.stringify(all));
      } catch (error) {
        if (linked) storage().setItem(metaKey, originalMeta);
        throw error;
      }
    }
    return changed;
  }
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function button(label) {
    const node = element('button', label);
    node.type = 'button';
    node.className = 'btn';
    return node;
  }
  function mount(container, { owner, name, onChange }) {
    if (!container) return;
    owner = owner || book.GUEST;
    if (!idOK(owner)) invalid('找不到当前错题归属。');
    const dest = {
      id: owner,
      name: profiles.get(owner)?.name || name || '未建档记录',
      kind: kindOf(owner),
    };
    const panel = element('section');
    panel.className = 'wb-exchange no-print';
    const actions = element('div');
    actions.className = 'actions';
    const save = button('导出错题文件');
    const pick = button('导入错题文件');
    const file = element('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.setAttribute('aria-label', '选择错题文件');
    const status = element('p');
    status.setAttribute('role', 'status');
    const confirm = button('确认合并到「' + dest.name + '」');
    const confirmation = element('div');
    confirmation.hidden = true;
    confirmation.append(confirm);
    const pendingArea = element('div');
    actions.append(save, pick, file);
    pendingArea.append(status, confirmation);
    panel.append(actions, pendingArea);
    container.replaceChildren(panel);
    let pending = null,
      token = 0;
    save.disabled = !book.count(owner);
    save.onclick = () => {
      try {
        const data = { format, version: 1, site: metadata().site, owner: dest, rows: book.list(owner) };
        const json = JSON.stringify(data);
        parseFile(json);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        if (blob.size > maxBytes) invalid('错题文件过大。');
        const url = URL.createObjectURL(blob);
        const a = element('a');
        a.href = url;
        a.download = '错题本-' + dest.name.replace(/[\\/:*?"<>|]/g, '_') + '.json';
        panel.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        status.textContent = '已导出「' + dest.name + '」的 ' + data.rows.length + ' 道题。';
      } catch (err) {
        status.textContent = err.message;
      }
    };
    pick.onclick = () => file.click();
    file.onchange = async () => {
      const request = ++token;
      pending = null;
      confirmation.hidden = true;
      try {
        const input = file.files[0];
        if (!input || !input.size || input.size > maxBytes)
          invalid('请选择 16 MB 以内的错题 JSON 文件。');
        const data = parseFile(await input.text());
        if (!panel.isConnected || request !== token) return;
        binding(metadata(), data, dest);
        pending = data;
        status.textContent =
          '来源「' +
          data.owner.name +
          '」，共 ' +
          data.rows.length +
          ' 题。请确认这些记录属于当前的「' +
          dest.name +
          '」。';
        confirmation.hidden = false;
      } catch (err) {
        if (request === token) status.textContent = err.message;
      } finally {
        if (request === token) file.value = '';
      }
    };
    confirm.onclick = () => {
      if (!pending || !panel.isConnected) return;
      try {
        const changed = merge(pending, dest);
        pending = null;
        confirmation.hidden = true;
        const message = changed ? '已合并 ' + changed + ' 道错题。' : '本机已经有相同或更新的错题。';
        if (onChange) onChange();
        const latest = (document.getElementById(container.id) || container).querySelector(
          '.wb-exchange [role=status]',
        );
        if (latest) latest.textContent = message;
      } catch (err) {
        status.textContent = err.message;
      }
    };
  }
  window.ClassroomExchange = { mount };
})();
