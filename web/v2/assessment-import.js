import { api } from '/miniapp/shared/client.mjs';

// Each mount owns its own controls and data; callers invalidate it on navigation.
export function mountAssessmentImport(container, paperId, isCurrent = () => true) {
  const doc = container.ownerDocument;
  const current = () => isCurrent();
  const make = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const path = '/assessments/' + encodeURIComponent(paperId);
  container.replaceChildren();
  container.hidden = false;
  container.className = 'assessment-import';
  container.appendChild(make('h3', '加入错题本'));
  const content = make('div');
  const status = make('p', '正在读取失分题…', 'hint');
  status.setAttribute('role', 'status');
  container.appendChild(content);
  container.appendChild(status);

  async function load() {
    content.replaceChildren();
    status.textContent = '正在读取失分题…';
    try {
      const review = await api(path + '/review');
      if (!current()) return;
      if (!review || typeof review.revision !== 'string' || !Array.isArray(review.items)) throw new Error('失分题数据不完整');
      let roster = [];
      if (!review.binding) {
        roster = await api('/roster');
        if (!current()) return;
        if (!Array.isArray(roster)) throw new Error('学生名单数据不完整');
      }
      render(review, roster);
    } catch (error) {
      if (!current()) return;
      status.textContent = '错题本暂不可用：' + (error && error.message ? error.message : '请稍后重试');
      const retry = make('button', '重试', 'btn btn-ghost');
      retry.type = 'button';
      retry.addEventListener('click', load);
      content.replaceChildren(retry);
    }
  }

  const shortId = value => value ? String(value).slice(-6) : '';
  const displayName = (name, label, id) => name || (id ? label + ' #' + shortId(id) : label + '未提供');

  function render(review, roster) {
    const intro = make('p', '试卷学生：' + (review.studentName || '未填写'), 'hint');
    content.appendChild(intro);
    let selection;
    let bound = null;
    if (review.binding) {
      bound = review.binding;
      content.appendChild(make('p', '已绑定：' + [
        displayName(bound.studentName, '学生', bound.studentId),
        displayName(bound.className, '班级', bound.classId),
        displayName(bound.courseName, '课程', bound.courseId)
      ].join(' · ')));
    } else {
      const label = make('label', '选择学生及课程 ');
      selection = make('select');
      selection.setAttribute('aria-label', '选择学生及课程');
      const placeholder = make('option', '请选择学生及课程');
      placeholder.value = '';
      selection.appendChild(placeholder);
      roster.forEach((entry, index) => {
        if (!entry || !entry.studentId || !entry.courseId) return;
        const option = make('option', [
          displayName(entry.studentName, '学生', entry.studentId),
          displayName(entry.className, '班级', entry.classId),
          displayName(entry.courseName, '课程', entry.courseId),
          '学生 #' + shortId(entry.studentId),
          entry.classId ? '班级 #' + shortId(entry.classId) : '',
          '课程 #' + shortId(entry.courseId)
        ].filter(Boolean).join(' · '));
        option.value = String(index + 1);
        selection.appendChild(option);
      });
      label.appendChild(selection);
      content.appendChild(label);
    }
    if (bound && Array.isArray(review.corrected) && review.corrected.length) {
      const notice = make('p', '以下已导入题号现为满分或已从试卷移除：' + review.corrected.join('、') + '。更正后将退出当前错题列表，历史记录仍保留。');
      const correct = make('button', '确认更正上述题号', 'btn btn-ghost');
      correct.type = 'button';
      correct.addEventListener('click', async () => {
        if (!current() || busy) return;
        busy = true;
        update();
        correct.disabled = true;
        try {
          const result = await api(path + '/corrections', {method: 'POST', body: {
            studentId: bound.studentId, courseId: bound.courseId, revision: review.revision, numbers: review.corrected
          }});
          if (!current()) return;
          notice.textContent = '已更正 ' + result.count + ' 题，历史记录仍保留。';
          correct.hidden = true;
        } catch (error) {
          if (current()) status.textContent = '更正未完成：' + error.message + '。请重新打开报告核对。';
        } finally {
          busy = false;
          correct.disabled = false;
          if (current()) update();
        }
      });
      content.appendChild(notice);
      content.appendChild(correct);
    }
    const list = make('div', null, 'assessment-import-items');
    const checks = [];
    review.items.forEach(item => {
      const label = make('label', null, 'assessment-import-item');
      const checkbox = make('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      const details = make('span');
      details.appendChild(make('strong', '第 ' + String(item.n) + ' 题'));
      details.appendChild(make('span', ' · 得分 ' + (item.got == null ? '—' : item.got) + ' / 满分 ' + (item.full == null ? '—' : item.full)));
      details.appendChild(make('span', item.prompt || '（无题干）', 'assessment-import-prompt'));
      label.appendChild(checkbox);
      label.appendChild(details);
      list.appendChild(label);
      checks.push({ checkbox, number: String(item.n) });
    });
    content.appendChild(list);
    if (!checks.length) content.appendChild(make('p', '没有可加入的失分题。', 'hint'));
    const submit = make('button', '确认加入错题本', 'btn btn-primary');
    submit.type = 'button';
    content.appendChild(submit);
    let busy = false;
    function chosen() {
      return bound || (selection && selection.value ? roster[Number(selection.value) - 1] : null);
    }
    function update() {
      const target = chosen();
      submit.disabled = busy || !target || !target.studentId || !target.courseId || !checks.some(item => item.checkbox.checked);
    }
    if (selection) selection.addEventListener('change', update);
    checks.forEach(item => item.checkbox.addEventListener('change', update));
    submit.addEventListener('click', async () => {
      const target = chosen();
      const numbers = checks.filter(item => item.checkbox.checked).map(item => item.number);
      if (!current() || busy || !target || !target.studentId || !target.courseId || !numbers.length) return;
      busy = true;
      update();
      if (selection) selection.disabled = true;
      checks.forEach(item => { item.checkbox.disabled = true; });
      status.textContent = '正在加入错题本…';
      try {
        const result = await api(path + '/wrongs', { method: 'POST', body: { revision: review.revision, studentId: target.studentId, courseId: target.courseId, numbers } });
        if (!current()) return;
        status.textContent = '已加入错题本：' + result.count + ' 题。';
        if (target.classId) {
          const link = make('a', '查看错题、打印或复测');
          link.href = '/miniapp/workbench/#history?' + new URLSearchParams({classId:target.classId,studentId:target.studentId,courseId:target.courseId});
          status.appendChild(link);
        }
      } catch (error) {
        if (!current()) return;
        status.textContent = '加入失败：' + (error && error.message ? error.message : '请稍后重试') + '。如评分已变更，请重新打开报告。';
      } finally {
        if (current()) {
          busy = false;
          if (selection) selection.disabled = false;
          checks.forEach(item => { item.checkbox.disabled = false; });
          update();
        }
      }
    });
    status.textContent = '请核对学生、课程和题目后手动确认。';
    update();
  }
  load();
}
