/* Reuse a staff session created in the printing platform's own login window. */
(function () {
  'use strict';
  const status = document.getElementById('status');
  let checking = false;
  async function check(manual) {
    if (checking || document.hidden) return;
    checking = true;
    try {
      const response = await fetch('/diagnostics/api/session', {credentials:'same-origin', cache:'no-store'});
      if (response.ok) { location.reload(); return; }
      if (manual) status.textContent = response.status === 401 || response.status === 403 ?
        '当前浏览器还没有可用的工作台登录状态。请先登录，再回到本页。' : '登录服务暂不可用，请稍后再试。';
    } catch { if (manual) status.textContent = '连接失败，请检查网络后重试。'; }
    finally { checking = false; }
  }
  document.getElementById('enter').addEventListener('click', () => check(true));
  window.addEventListener('focus', () => check(false));
  document.addEventListener('visibilitychange', () => check(false));
})();
