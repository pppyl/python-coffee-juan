'use strict';

const $ = selector => document.querySelector(selector);
const selected = new Set();
const formats = [['copy', '复制文本'], ['txt', '保存 TXT'], ['png', '保存图片']];
const rowKey = row => JSON.stringify([row.account_phone, row.qr_payload]);
const denomination = row => (row.title.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*元/) || [])[1] || '';
let rows = [];
let visible = [];
let writing = false;
let readable = true;
let noticeTimer;

function showNotice(message) {
  $('#notice').textContent = message;
  $('#notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('#notice').hidden = true; }, 4800);
}

function parseCoupons(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map(line => line.trim());
  const parsed = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    let title = '好礼券', account = '本机', code = lines[i];
    if (/^账号[：:]/.test(code)) throw Error('旧版 TXT 的每一项都需要券名、账号和券码三行');
    if (i + 1 < lines.length && /^账号[：:]/.test(lines[i + 1])) {
      title = lines[i];
      account = lines[i + 1].slice(3).trim() || '本机';
      code = lines[i + 2];
      if (!code) throw Error('有一张券缺少券码，请检查后重新导入');
      i += 2;
    }
    if (title.length > 200 || account.length > 120 || new TextEncoder().encode(code).length > 2300) {
      throw Error('券名、账号或券码过长，请检查文本格式');
    }
    parsed.push({title, account_phone: account, qr_payload: code});
  }
  if (!parsed.length) throw Error('请先输入券码或选择 TXT 文件');
  return parsed;
}

function importText(text) {
  if (!readable) return showNotice('本机券包读取失败，请重新打开应用后导入');
  try {
    const merged = rows.slice();
    const keys = new Set(rows.map(rowKey));
    const imported = parseCoupons(text);
    for (const row of imported) {
      const key = rowKey(row);
      if (!keys.has(key)) { keys.add(key); merged.push(row); }
    }
    if (merged.length > 1000) throw Error('券包最多保存 1000 张券');
    const added = merged.length - rows.length;
    if (added && !Wallet.storeCoupons(JSON.stringify(merged))) throw Error('保存失败，请检查剩余空间');
    rows = merged;
    $('#pasted').value = '';
    $('#import-panel').hidden = true;
    $('#open-import').setAttribute('aria-expanded', 'false');
    $('#account').value = '';
    $('#amount').value = '';
    render();
    const duplicates = imported.length - added;
    showNotice('已加入 ' + added + ' 张券' + (duplicates ? '，跳过 ' + duplicates + ' 张重复券' : ''));
  } catch (error) { showNotice(error.message); }
}

function filterOptions(select, label, values) {
  const previous = select.value;
  select.replaceChildren(new Option(label, ''));
  for (const value of values) select.add(new Option(select.id === 'amount' ? value + '元' : value, value));
  if (values.includes(previous)) select.value = previous;
}

function render() {
  filterOptions($('#account'), '全部账号', [...new Set(rows.map(row => row.account_phone))]);
  filterOptions($('#amount'), '全部面额', [...new Set(rows.map(denomination).filter(Boolean))].sort((a, b) => Number(a) - Number(b)));
  const account = $('#account').value, amount = $('#amount').value;
  visible = rows.filter(row => (!account || row.account_phone === account) && (!amount || denomination(row) === amount));
  $('#count').textContent = '本机 ' + rows.length + ' 张券';
  $('.filters').hidden = !rows.length;
  $('#select-all').hidden = !visible.length;
  $('#list-title').textContent = account || amount ? '筛选结果 · ' + visible.length : '全部券码';
  $('#empty').hidden = visible.length > 0;
  $('#empty h2').textContent = rows.length ? '没有符合条件的券' : '券包是空的';
  $('#empty p').textContent = rows.length ? '更换账号或面额可查看其他券码。' : '导入 TXT 或粘贴券码后，就能复制文本或保存二维码图片。';
  const cards = document.createDocumentFragment();
  for (const row of visible) {
    const key = rowKey(row);
    const card = document.createElement('article');
    card.className = 'coupon';
    const label = document.createElement('label');
    label.className = 'choice';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = selected.has(key);
    card.classList.toggle('chosen', box.checked);
    const summary = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = row.title;
    const detail = document.createElement('span');
    detail.className = 'detail';
    detail.textContent = row.account_phone + ' · 尾号 ' + Array.from(row.qr_payload).slice(-4).join('');
    summary.append(title, detail);
    label.append(box, summary);
    box.onchange = () => {
      if (box.checked) selected.add(key); else selected.delete(key);
      card.classList.toggle('chosen', box.checked);
      updateSelection();
    };
    const actions = document.createElement('div');
    actions.className = 'actions';
    for (const [format, name] of formats) {
      const button = document.createElement('button');
      button.textContent = name;
      button.dataset.format = format;
      button.onclick = () => exportRows(format, [row]);
      actions.append(button);
    }
    card.append(label, actions);
    cards.append(card);
  }
  $('#coupons').replaceChildren(cards);
  updateSelection();
}

function updateSelection() {
  const count = selected.size;
  $('footer').hidden = !count;
  document.body.classList.toggle('selecting', !!count);
  $('#selected').textContent = '已选 ' + count + ' 张';
  $('#select-all').textContent = visible.length && visible.every(row => selected.has(rowKey(row))) ? '取消全选' : '全选';
  for (const button of document.querySelectorAll('[data-format]')) button.disabled = writing;
}

function exportRows(format, list) {
  if (writing || !list.length) return;
  writing = true;
  updateSelection();
  try { Wallet.exportCoupons(format, JSON.stringify(list)); }
  catch (error) { window.exportFinished('无法开始导出，请重试'); }
}
window.exportFinished = message => { writing = false; updateSelection(); showNotice(message); };
window.receiveText = importText;
window.walletMessage = showNotice;

$('#open-import').setAttribute('aria-controls', 'import-panel');
$('#open-import').setAttribute('aria-expanded', 'false');
$('#open-import').onclick = () => {
  $('#import-panel').hidden = !$('#import-panel').hidden;
  $('#open-import').setAttribute('aria-expanded', String(!$('#import-panel').hidden));
  if (!$('#import-panel').hidden) $('#pick-file').focus();
};
$('#close-import').onclick = () => {
  $('#import-panel').hidden = true;
  $('#open-import').setAttribute('aria-expanded', 'false');
  $('#open-import').focus();
};
$('#add').onclick = () => importText($('#pasted').value);
$('#pick-file').onclick = () => Wallet.pickText();
for (const id of ['#account', '#amount']) $(id).onchange = () => { selected.clear(); render(); };
$('#select-all').onclick = () => {
  const all = visible.every(row => selected.has(rowKey(row)));
  for (const row of visible) { if (all) selected.delete(rowKey(row)); else selected.add(rowKey(row)); }
  render();
};
$('#clear').onclick = () => { selected.clear(); render(); };
for (const button of document.querySelectorAll('footer [data-format]')) {
  button.onclick = () => exportRows(button.dataset.format, rows.filter(row => selected.has(rowKey(row))));
}
try {
  const saved = JSON.parse(Wallet.readCoupons());
  if (!Array.isArray(saved) || !saved.every(row => row && ['title','account_phone','qr_payload'].every(k => typeof row[k] === 'string'))) throw Error();
  rows = saved;
} catch (error) {
  readable = false;
  showNotice('无法读取本机券包，请重新打开应用');
}
render();
