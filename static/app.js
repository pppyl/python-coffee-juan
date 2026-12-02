(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { accounts: [], results: new Map(), rendered: new Map(), ready: false, busy: false, loading: false, exporting: false, smsBusy: false, smsCooldowns: new Map(), csrf: '', timer: null };
  const wide = window.matchMedia('(min-width: 780px)');
  const navButtons = [...document.querySelectorAll('[data-screen]')];
  const screenOffsets = { wallet: 0, accounts: 0 };
  let currentScreen = 'wallet';
  let receivedStatus = false;
  let exportableAccounts = [];
  let exportCount = 0;
  let smsPhone = '';
  const nativeCalls = new Map();
  window.receiveNativeResult = (id, serialized) => {
    const call = nativeCalls.get(id); if (!call) return;
    nativeCalls.delete(id); clearTimeout(call.timer);
    try { const result = JSON.parse(serialized); if (!result.ok) { const error = new Error(result.message || '操作失败'); error.result = result; call.reject(error); } else call.resolve(result); }
    catch (error) { call.reject(error); }
  };
  function nativeApi(path, options = {}) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      const timer = setTimeout(() => { nativeCalls.delete(id); reject(new Error('请求超时，请检查网络后重试。')); }, 300000);
      nativeCalls.set(id, { resolve, reject, timer });
      window.NativeApp.request(id, path, options.body || '{}');
    });
  }
  const text = (value, fallback = '') => value == null || value === '' ? fallback : String(value);
  function element(tag, className, content) {
    const result = document.createElement(tag);
    result.className = className;
    if (content != null) result.textContent = String(content);
    return result;
  }
  function message(id, content, kind = '') {
    const target = $(id);
    target.textContent = text(content);
    target.className = `message${kind ? ` ${kind}` : ''}`;
    target.hidden = !content;
  }
  function updateLayout() {
    for (const button of navButtons) {
      const id = button.dataset.screen;
      $(id).hidden = !wide.matches && id !== currentScreen;
      if (id === currentScreen) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    $('export-toolbar').hidden = !exportableAccounts.length || (!wide.matches && currentScreen !== 'wallet');
  }
  function showScreen(id) {
    if (!wide.matches && currentScreen !== id) {
      screenOffsets[currentScreen] = $('screens').scrollTop;
      currentScreen = id;
      updateLayout();
      $('screens').scrollTop = screenOffsets[id];
    }
  }
  function openAccountEditor() {
    showScreen('accounts');
    $('account-editor').open = true;
    $('phone').focus();
  }
  let userChoseScreen = false;
  navButtons.forEach(button => button.addEventListener('click', () => {
    userChoseScreen = true;
    showScreen(button.dataset.screen);
  }));
  wide.addListener(updateLayout);
  updateLayout();
  $('wallet-add').addEventListener('click', openAccountEditor);
  async function api(path, options = {}) {
    if (window.NativeApp) return nativeApi(path, options);
    const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(state.csrf ? { 'X-CSRFToken': state.csrf } : {}) };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 300000);
    try {
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options, headers: { ...headers, ...options.headers }, signal: controller.signal });
      let result;
      try { result = await response.json(); } catch { throw new Error('服务返回了无法读取的内容。'); }
      if (result.csrf_token) state.csrf = result.csrf_token;
      if (!response.ok || result.ok === false) {
        const error = new Error(text(result.message, `请求失败（${response.status}）`));
        error.result = result;
        throw error;
      }
      return result;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('请求超时，请检查网络后重试。');
      if (error instanceof TypeError) throw new Error('无法连接本地服务，请确认应用正在运行。');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  function controls() {
    const locked = state.busy || state.smsBusy || state.loading || state.exporting;
    const deadline = state.smsCooldowns.get(enteredPhone()) ?? 0;
    const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    $('send-sms').disabled = !state.ready || locked || remaining > 0;
    $('send-sms').textContent = state.smsBusy ? '正在发送…' : remaining > 0 ? `${remaining}s 后重试` : '获取验证码';
    $('login-button').disabled = !state.ready || locked;
    $('login-button').firstElementChild.textContent = state.busy ? '正在登录…' : '添加账号';
    $('phone').disabled = locked;
    $('code').disabled = locked;
    $('logout-button').disabled = locked;
    $('logout-options').hidden = !state.accounts.length;
    $('refresh-coupons').disabled = !state.accounts.length || !state.ready || locked;
    $('refresh-label').textContent = state.loading ? '正在获取…' : '一键获取全部';
    $('refresh-icon').classList.toggle('spinning', state.loading);
    document.querySelectorAll('[data-account-action]').forEach(button => { button.disabled = locked; });
    document.querySelectorAll('[data-export]').forEach(button => {
      button.disabled = locked || (button.closest('#export-toolbar') && !exportCount);
    });
    $('export-category').disabled = locked;
    $('export-account').disabled = locked;
  }
  function applyAccounts(accounts) {
    state.accounts = Array.isArray(accounts) ? accounts : [];
    const current = new Map(state.accounts.map(account => [account.id, account]));
    for (const [id, group] of state.results) {
      if (!current.has(id) || (group.ok && !current.get(id).authenticated)) state.results.delete(id);
    }
    $('account-count').textContent = state.accounts.length;
    $('account-empty').hidden = state.accounts.length > 0;
    if (!state.accounts.length) $('logout-options').open = false;
    $('account-list').replaceChildren(...state.accounts.map(account => {
      const row = element('div', 'account-row');
      const info = element('div', 'account-info');
      info.append(element('strong', '', account.phone), element('p', account.authenticated ? '' : 'account-expired',
        [account.name, account.authenticated ? '已登录' : '需重新登录'].filter(Boolean).join(' · ')));
      row.append(info);
      const actions = element('div', 'account-actions');
      const fetchButton = element('button', '', account.authenticated ? '获取好礼券' : '重新登录');
      fetchButton.type = 'button'; fetchButton.dataset.accountAction = 'fetch';
      fetchButton.addEventListener('click', () => {
        if (account.authenticated) {
          showScreen('wallet');
          refreshAccount(account.id);
        } else openAccountEditor();
      });
      const remove = element('button', 'remove-account', '退出');
      remove.type = 'button'; remove.dataset.accountAction = 'remove';
      remove.addEventListener('click', () => removeAccount(account.id));
      actions.append(fetchButton, remove); row.append(actions);
      return row;
    }));
    renderGroups(); controls();
  }
  async function refreshStatus() {
    const result = await api('/api/status');
    state.ready = Boolean(result.provider?.ready);
    $('connection-pill').classList.toggle('ready', state.ready);
    $('connection-pill').classList.toggle('error', !state.ready);
    $('connection-text').textContent = state.ready ? '服务已连接' : '服务待就绪';
    $('provider-message').textContent = text(result.provider?.message);
    if (!receivedStatus) {
      $('account-editor').open = !result.accounts?.length;
      if (state.ready && !result.accounts?.length && !userChoseScreen) showScreen('accounts');
      receivedStatus = true;
    }
    applyAccounts(result.accounts);
  }
  function enteredPhone() {
    return $('phone').value.replace(/\s+/g, '');
  }
  function phoneValue() {
    const phone = enteredPhone();
    if (!/^1[3-9]\d{9}$/.test(phone)) { $('phone').focus(); throw new Error('请输入正确的 11 位中国大陆手机号码。'); }
    return phone;
  }
  function cooldown(phone, seconds) {
    const duration = Math.min(3600, Number(seconds));
    if (!(duration > 0)) return;
    state.smsCooldowns.set(phone, performance.now() + 1000 * duration);
    if (state.timer !== null) return;
    state.timer = setInterval(() => {
      const now = performance.now();
      for (const [number, deadline] of state.smsCooldowns) {
        if (deadline <= now) state.smsCooldowns.delete(number);
      }
      controls();
      if (!state.smsCooldowns.size) {
        clearInterval(state.timer);
        state.timer = null;
      }
    }, 1000);
  }
  $('send-sms').addEventListener('click', async () => {
    let phone;
    try {
      phone = phoneValue(); state.smsBusy = true; controls(); message('login-message', '');
      $('code').value = '';
      const result = await api('/api/auth/sms', { method: 'POST', body: JSON.stringify({ phone }) });
      smsPhone = phone;
      cooldown(phone, result.retry_after ?? 60); message('login-message', result.message);
      state.smsBusy = false; controls(); $('code').focus();
    } catch (error) { if (phone && error.result?.retry_after) cooldown(phone, error.result.retry_after); message('login-message', error.message, 'error'); }
    finally { state.smsBusy = false; controls(); }
  });
  $('phone').addEventListener('input', () => {
    if (enteredPhone() !== smsPhone) {
      $('code').value = '';
    }
    controls();
  });
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.busy || !state.ready) return;
    try {
      const phone = phoneValue(), code = $('code').value.trim();
      if (smsPhone && phone !== smsPhone) throw new Error('请先在星巴克工具中为当前号码获取验证码。');
      if (!/^[0-9]{4,8}$/.test(code)) throw new Error('请输入短信中的 4 至 8 位数字验证码。');
      state.busy = true; controls(); message('login-message', '');
      const result = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone, code }) });
      smsPhone = '';
      $('code').value = ''; $('phone').value = '';
      applyAccounts(result.accounts); message('login-message', result.message);
    } catch (error) {
      if (error.result?.error === 'sms_required') {
        smsPhone = '';
        $('code').value = '';
      }
      message('login-message', error.message, 'error');
    }
    finally { state.busy = false; controls(); }
  });
  async function removeAccount(id) {
    state.busy = true; controls();
    try { const result = await api(`/api/accounts/${encodeURIComponent(id)}/logout`, { method: 'POST', body: '{}' }); applyAccounts(result.accounts); message('login-message', result.message); }
    catch (error) { message('login-message', error.message, 'error'); }
    finally { state.busy = false; controls(); }
  }
  $('logout-button').addEventListener('click', async () => {
    state.busy = true; controls();
    try { const result = await api('/api/auth/logout', { method: 'POST', body: '{}' }); smsPhone = ''; $('code').value = ''; state.results.clear(); applyAccounts(result.accounts); message('login-message', result.message); message('coupon-message', ''); }
    catch (error) { message('login-message', error.message, 'error'); }
    finally { state.busy = false; controls(); }
  });
  function canExport(coupon) {
    return Boolean(coupon.qr_url) && coupon.can_export !== false;
  }
  function couponCard(coupon, accountId) {
    const card = element('article', 'coupon-card');
    const details = element('details', ''), top = element('summary', 'coupon-summary');
    const info = element('span', 'coupon-info');
    const status = text(coupon.status, '状态待确认'), labels = { AVAILABLE: '可用', EXPIRED: '已过期', USED: '已使用' };
    const badge = element('span', 'coupon-status', labels[status] || status);
    if (/过期|已用|不可用|失效|expired|used|unavailable/i.test(status)) badge.classList.add('unavailable');
    info.append(badge, element('span', 'coupon-title', text(coupon.title, '好礼券')));
    if (coupon.expires_at) info.append(element('span', 'coupon-date', `有效期至 ${coupon.expires_at}`));
    const arrow = element('span', 'chevron');
    arrow.setAttribute('aria-hidden', 'true');
    top.append(info, element('span', 'coupon-trigger', coupon.qr_url ? '查看券码' : '详情'), arrow);
    const bottom = element('div', 'coupon-card-bottom');
    let qrUrl = '';
    try {
      if (window.NativeApp && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(coupon.qr_url || '')) qrUrl = coupon.qr_url;
      else { const url = new URL(coupon.qr_url, location.origin); if (coupon.qr_url && url.origin === location.origin && url.pathname.startsWith('/api/accounts/')) qrUrl = url.href; }
    } catch { /* no QR available */ }
    if (qrUrl) {
      const qr = element('img', 'coupon-qr'), caption = element('p', 'qr-caption', '好礼券二维码');
      qr.alt = `${text(coupon.title, '好礼券')}的二维码`; qr.referrerPolicy = 'no-referrer';
      details.addEventListener('toggle', () => {
        if (details.open && !qr.hasAttribute('src')) qr.src = qrUrl;
      });
      qr.addEventListener('error', () => { qr.remove(); caption.className = 'coupon-no-qr'; caption.textContent = '二维码加载失败，请重新获取该账号。'; }, { once: true });
      bottom.append(qr, caption);
    } else bottom.append(element('p', 'coupon-no-qr', '此券暂未提供可展示的二维码。'));
    if (coupon.description) {
      const description = String(coupon.description).replace(/<br\s*\/?\s*>|<\/p\s*>/gi, '\n').replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
      bottom.append(element('p', 'coupon-description', description));
    }
    details.append(top, bottom);
    card.append(details);
    if (qrUrl && canExport(coupon)) {
      const actions = element('div', 'coupon-actions');
      for (const [kind, label] of [['copy', '复制文本'], ['txt', '导出 TXT'], ['download', '保存图片']]) {
        const button = element('button', '', label);
        button.type = 'button'; button.dataset.export = kind;
        button.setAttribute('aria-label', `${label}：${text(coupon.title, '好礼券')}`);
        button.addEventListener('click', () => exportCoupons(kind, 'all', accountId, String(coupon.id)));
        actions.append(button);
      }
      card.append(actions);
    }
    return card;
  }
  function selectedExportAccounts() {
    const id = $('export-account').value;
    return id ? exportableAccounts.filter(account => account.id === id) : exportableAccounts;
  }
  function updateExportScope() {
    const category = $('export-category').value;
    const amount = category === 'all' ? null : new RegExp(`(?<![\\d.])${category}(?:\\.0+)?\\s*元(?!\\d)`);
    exportCount = 0;
    for (const account of selectedExportAccounts()) {
      exportCount += state.results.get(account.id).coupons.filter(c => canExport(c) && (!amount || amount.test(c.title))).length;
    }
    $('export-count').textContent = `${exportCount} 张`;
    $('export-scope').textContent = `${$('export-account').selectedOptions[0].text} · ${$('export-category').selectedOptions[0].text}`;
    controls();
  }
  function updateExportAccounts() {
    const select = $('export-account'), previousId = select.value;
    exportableAccounts = state.accounts.filter(account => {
      const group = state.results.get(account.id);
      return account.authenticated && group?.ok && group.coupons.some(canExport);
    });
    select.replaceChildren(new Option('全部账号', ''), ...exportableAccounts.map(account => new Option(account.phone, account.id)));
    if (exportableAccounts.some(account => account.id === previousId)) select.value = previousId;
    if (!exportableAccounts.length) {
      $('export-options').open = false;
      $('export-category').value = 'all';
      message('export-feedback', '');
    }
    updateExportScope();
    updateLayout();
  }
  function renderGroups() {
    const groups = [], existing = new Set(state.accounts.map(account => account.id));
    let total = 0, loadedAccounts = 0;
    for (const id of state.rendered.keys()) if (!state.results.has(id) || !existing.has(id)) state.rendered.delete(id);
    for (const [id, result] of state.results) {
      if (!existing.has(id)) continue;
      if (result.ok) {
        total += result.coupons.length;
        loadedAccounts++;
      }
      const cached = state.rendered.get(id);
      if (cached?.result === result) { groups.push(cached.section); continue; }
      const section = element('section', 'account-group'), heading = element('div', 'account-group-heading');
      const info = element('div', ''); info.append(element('h3', '', result.account.phone), element('p', '', `${result.account.name} · ${result.ok ? result.coupons.length + ' 张好礼券' : '获取失败'}`));
      const retry = element('button', 'plain-button', '刷新此账号'); retry.type = 'button'; retry.dataset.accountAction = 'fetch'; retry.addEventListener('click', () => refreshAccount(id));
      heading.append(info, retry); section.append(heading);
      if (!result.ok) section.append(element('p', 'message error', result.message));
      else if (!result.coupons.length) section.append(element('p', 'account-group-empty', '此账号暂无好礼券。'));
      else { const grid = element('div', 'coupon-grid'); grid.append(...result.coupons.map(coupon => couponCard(coupon, id))); section.append(grid); }
      state.rendered.set(id, { result, section });
      groups.push(section);
    }
    $('coupon-groups').replaceChildren(...groups);
    $('coupon-count').textContent = loadedAccounts || !state.accounts.length ? total : '—';
    $('wallet-accounts').textContent = state.accounts.length ? `已获取 ${loadedAccounts} / ${state.accounts.length} 个账号` : '尚未添加账号';
    updateExportAccounts();
    $('coupon-empty').hidden = Boolean(groups.length) || state.loading;
    $('coupon-loading').hidden = !state.loading;
    $('wallet-add').hidden = Boolean(state.accounts.length);
    $('empty-title').textContent = state.accounts.length ? '尚未获取好礼券' : '券包还是空的';
    $('empty-description').textContent = state.accounts.length ? '点「一键获取全部」查看已添加账号的好礼券。' : '添加账号后，即可查看这个账号的好礼券。';
  }
  async function refreshAccount(id) {
    if (state.loading || state.busy) return;
    state.loading = true; renderGroups(); controls(); message('coupon-message', '');
    try { const result = await api(`/api/coupons?account_id=${encodeURIComponent(id)}`); state.results.set(id, { ok: true, account: result.account, coupons: result.coupons }); }
    catch (error) { const account = state.accounts.find(item => item.id === id); if (account) state.results.set(id, { ok: false, account, coupons: [], message: error.message }); message('coupon-message', error.message, 'error'); }
    finally { state.loading = false; try { await refreshStatus(); } catch { renderGroups(); } controls(); }
  }
  $('refresh-coupons').addEventListener('click', async () => {
    if (state.loading || state.busy || !state.accounts.length) return;
    state.loading = true; controls();
    renderGroups(); message('coupon-message', '');
    try {
      const result = await api('/api/accounts/coupons');
      state.results.clear();
      for (const accountResult of result.results) state.results.set(accountResult.account.id, accountResult);
      applyAccounts(result.accounts);
      if (result.failed) message('coupon-message', `${result.failed} 个账号获取失败，可在对应账号下重试。`, 'info');
    } catch (error) { message('coupon-message', error.message, 'error'); }
    finally { state.loading = false; renderGroups(); controls(); }
  });
  async function exportCoupons(kind, category, accountId, couponId) {
    if (state.exporting) return;
    const accountIds = accountId ? [accountId] : selectedExportAccounts().map(account => account.id);
    const payload = { category, account_ids: accountIds, ...(couponId ? { coupon_id: couponId } : {}) };
    state.exporting = true; controls(); message('export-feedback', '正在导出…');
    try {
      if (kind === 'txt' && window.NativeApp) {
        const result = await nativeApi('/api/exports/txt', { method: 'POST', body: JSON.stringify(payload) });
        message('export-feedback', result.message);
      } else if (kind === 'copy' || kind === 'txt') {
        const result = await api('/api/exports/copy', { method: 'POST', body: JSON.stringify(payload) });
        if (kind === 'txt') {
          downloadFile(new Blob(['\uFEFF', result.text], {type: 'text/plain;charset=utf-8'}), `好礼券_${category === 'all' ? '全部' : category + '元'}_${result.count}张.txt`);
          message('export-feedback', `已导出 ${result.count} 张券码的文本文件。`);
          return;
        }
        try {
          if (window.NativeApp) { if (!window.NativeApp.copy(result.text)) throw new Error('无法写入剪贴板'); }
          else await navigator.clipboard.writeText(result.text);
        }
        catch {
          const area = document.createElement('textarea'); area.value = result.text; area.setAttribute('readonly', '');
          area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.append(area); area.select();
          const copied = document.execCommand('copy'); area.remove();
          if (!copied) throw new Error('系统拒绝写入剪贴板，请检查浏览器权限。');
        }
        message('export-feedback', `已复制 ${result.count} 张券的名称、账号与券码。`);
      } else {
        if (window.NativeApp) {
          const result = await nativeApi('/api/exports/download', { body: JSON.stringify(payload) });
          message('export-feedback', result.message); return;
        }
        const response = await fetch('/api/exports/download', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': state.csrf }, body: JSON.stringify(payload) });
        if (!response.ok) { const error = await response.json(); throw new Error(error.message || '下载失败'); }
        const blob = await response.blob();
        const disposition = response.headers.get('Content-Disposition') || '';
        const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
        const fallback = `好礼券_${category === 'all' ? '全部' : category + '元'}.${blob.type.includes('zip') ? 'zip' : 'png'}`;
        downloadFile(blob, encoded ? decodeURIComponent(encoded[1]) : fallback);
        message('export-feedback', blob.type.includes('zip') ? '券码图片已打包下载。' : '券码图片已下载。');
      }
    } catch (error) { message('export-feedback', error.message, 'error'); }
    finally { state.exporting = false; controls(); }
  }
  function downloadFile(blob, name) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  for (const id of ['export-account', 'export-category']) {
    $(id).addEventListener('change', () => {
      message('export-feedback', '');
      updateExportScope();
    });
  }
  $('export-toolbar').querySelectorAll('[data-export]').forEach(button => {
    button.addEventListener('click', () => exportCoupons(button.dataset.export, $('export-category').value));
  });
  refreshStatus().catch(error => {
    $('connection-text').textContent = '服务连接失败';
    $('connection-pill').classList.add('error');
    $('wallet-accounts').textContent = '账号信息读取失败';
    message('coupon-message', error.message, 'error');
    message('login-message', error.message, 'error');
  });
})();
