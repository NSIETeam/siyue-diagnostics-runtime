/* 模型配置页：读写都由服务端把关，这里只负责取身份头、填表、发请求、回报状态。 */
(function () {
  'use strict';
  var form = document.getElementById('cfg-form');
  if (!form) return;

  var key = (document.querySelector('meta[name="siyue-diagnostics-user"]') || {}).content || '';
  var status = document.getElementById('status');
  var meta = document.getElementById('meta');
  var keyState = document.getElementById('key-state');
  var saveBtn = document.getElementById('save');
  var testBtn = document.getElementById('test');
  var fields = ['baseUrl', 'model', 'apiKey', 'temperature', 'maxTokens', 'timeout'];
  var managed = null;

  function say(text, kind) {
    status.textContent = text || '';
    status.className = kind || '';
  }

  function device(value) {
    return document.getElementById(value);
  }

  function headers(extra) {
    var out = { 'X-Diagnostics-User': key };
    if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
    return out;
  }

  function collect() {
    var body = {};
    fields.forEach(function (name) { body[name] = device(name).value.trim(); });
    body.temperature = Number(body.temperature || 0.3);
    body.maxTokens = Number(body.maxTokens || 1200);
    body.timeout = Number(body.timeout || 30);
    return body;
  }

  function paint(data) {
    managed = data.managed === true;
    device('local-fields').hidden = managed;
    device('shared-summary').hidden = !managed;
    testBtn.hidden = managed && !data.canTest;
    saveBtn.hidden = managed;
    device('config-description').textContent = managed
      ? '学情诊断、错题相似题和讲义拆解共用平台维护的 MiMo 配置。'
      : '查看和更新学情诊断使用的模型接口。连接测试由服务器发起。';
    if (managed) {
      device('shared-model').textContent = data.model || '未配置';
      device('shared-endpoint').textContent = data.baseUrl || '未配置';
      device('shared-state').textContent = data.hasKey ? '已载入共享凭据' : '共享配置不可用';
      meta.hidden = true;
      return;
    }
    device('baseUrl').value = data.baseUrl || '';
    device('model').value = data.model || '';
    device('temperature').value = data.temperature == null ? 0.3 : data.temperature;
    device('maxTokens').value = data.maxTokens == null ? 1200 : data.maxTokens;
    device('timeout').value = data.timeout == null ? 30 : data.timeout;
    device('apiKey').value = '';
    if (data.hasKey) {
      device('apiKey').placeholder = '已保存 ' + (data.keyHint || '****') + '，留空表示不修改';
      keyState.textContent = '（已保存 ' + (data.keyHint || '') + '）';
    } else {
      device('apiKey').placeholder = '粘贴密钥';
      keyState.textContent = '（未保存）';
    }
    meta.textContent = data.updatedAt
      ? '上次保存：' + data.updatedAt + (data.updatedBy ? ' · ' + data.updatedBy : '')
      : '还没有保存过配置。';
  }

  function load() {
    if (!key) { say('页面缺少账号标识，请刷新或用工作台账号重新进入。', 'bad'); return; }
    fetch('api/model/get', { headers: headers(), cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) throw new Error('登录状态已过期，请刷新页面重新进入');
        if (!res.ok) throw new Error('读取失败（HTTP ' + res.status + '）');
        return res.json();
      })
      .then(paint)
      .catch(function (err) { say(err.message, 'bad'); });
  }

  function post(action) {
    return fetch('api/model/' + action, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(managed ? {} : collect())
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || ('请求失败（HTTP ' + res.status + '）'));
        return data;
      });
    });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (managed !== false) return;
    saveBtn.disabled = true;
    say('正在保存…');
    post('save')
      .then(function (data) { paint(data); say('已保存。', 'ok'); })
      .catch(function (err) { say(err.message, 'bad'); })
      .then(function () { saveBtn.disabled = false; });
  });

  testBtn.addEventListener('click', function () {
    testBtn.disabled = true;
    say('正在用服务端发起一次最小请求…');
    post('test')
      .then(function (data) {
        if (data.ok) {
          say('连接正常 · ' + (data.latencyMs || 0) + ' ms' + (data.sample ? ' · 返回：' + data.sample : ''), 'ok');
        } else {
          say(data.error || '连接失败', 'bad');
        }
      })
      .catch(function (err) { say(err.message, 'bad'); })
      .then(function () { testBtn.disabled = false; });
  });

  load();
})();
