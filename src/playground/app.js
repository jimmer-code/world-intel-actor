import { el, icon, showDetail, renderView, auditButton, dateTime } from './views.js';

const $ = selector => document.querySelector(selector);
const form = $('#parameters');
const output = $('#output');
const offline = document.documentElement.dataset.mode === 'fixtures';
$('#mode').textContent = offline ? '离线快照' : 'Apify · 按次计费';

const edition = ['editionId', '目标版号', '最新一期'];
const region = ['region', '地区', '地区或国家代码'];
const limit = ['limit', '结果上限', 28, 100];
const upcoming = ['upcomingOnly', '仅看待发布', false];
const views = {
  brief: ['全球简报', 'get_global_brief', [edition, ['category', '类别', {
    '': '全部类别', tech: '科技', politics: '政治', economy: '经济', conflict: '冲突', disaster: '灾害',
  }], region, limit]],
  shipping: ['航运咽喉', 'get_global_brief', [edition]],
  macro: ['宏观日程', 'get_macro_calendar', [['country', '国家', '国家代码'], ['impact', '影响程度', {
    '': '全部影响', high: '高', medium: '中', low: '低',
  }], upcoming]],
  earnings: ['财报日程', 'get_earnings_calendar', [['ticker', '股票代码', '例如 NVDA'], upcoming]],
  market: ['市场快轨', 'get_market_pulse', [['includeSpark', '包含分时数据', false], ['includeSeries', '包含资金序列', false]]],
  compare: ['跨期异动', 'get_global_brief', [edition, ['compareTo', '基准版号', '自动选择上一期']]],
  search: ['事件检索', 'search_world_events', [['query', '关键词', '例如 chips 或红海'], region,
    ['lookbackEditions', '回溯期数', 4, 20], ['limit', '结果上限', 30, 100]]],
};

let active;
let result;
let json = false;
let busy = false;
let toastTimer;

function setTheme(dark) {
  const theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  $('meta[name="color-scheme"]').content = theme;
  $('meta[name="theme-color"]').content = dark ? '#101923' : '#ffffff';
  $('#theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  $('#theme').ariaLabel = dark ? '切换浅色' : '切换深色';
  try { localStorage.setItem('intel-theme', theme); } catch { /* Private browsing */ }
}
let dark = false;
try { dark = localStorage.getItem('intel-theme') === 'dark'; } catch { /* Default to light */ }
setTheme(dark);
$('#theme').onclick = () => setTheme(document.documentElement.dataset.theme !== 'dark');
$('#close').onclick = () => $('dialog').close();

for (const name of ['filters', 'run', 'table', 'json', 'mcp', 'curl', 'close']) {
  $('#' + name).prepend(icon(name));
}
for (const [key, [label]] of Object.entries(views)) {
  const button = el('button', { 'data-view': key }, icon(key), label);
  button.onclick = () => switchView(key);
  $('nav').append(button);
}

function field([name, label, hint, max]) {
  let input;
  if (typeof hint === 'object') {
    input = el('select', { name }, ...Object.entries(hint).map(([value, title]) => el('option', { value }, title)));
  } else if (typeof hint === 'boolean') {
    input = el('input', { type: 'checkbox', name });
    return el('label', { class: 'check' }, input, label);
  } else if (typeof hint === 'number') {
    input = el('input', { type: 'number', name, min: 1, max, value: hint, inputmode: 'numeric' });
  } else {
    input = el('input', { name, placeholder: hint, autocomplete: 'off', maxlength: 160 });
    if (name === 'query') input.required = true;
    if (name === 'editionId' || name === 'compareTo') {
      input.pattern = '[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}';
      input.title = 'YYYY-MM-DD-HH';
    }
  }
  return el('label', {}, label, input);
}

function argumentsForView() {
  const args = { includeAudit: true };
  for (const input of form.elements) {
    if (!input.name || !input.value.trim()) continue;
    if (input.type === 'checkbox') args[input.name] = input.checked;
    else args[input.name] = input.type === 'number' ? input.valueAsNumber : input.value.trim();
  }
  if (active === 'compare') args.compareTo ||= 'previous';
  return args;
}

function expand(open) {
  form.hidden = !open;
  $('#filters').setAttribute('aria-expanded', String(open));
}
$('#filters').onclick = () => expand(form.hidden);

function switchView(key) {
  if (busy || active === key) return;
  $('#toast').textContent = '';
  active = key;
  const [title, , fields] = views[key];
  $('h1').textContent = title;
  document.title = title + ' · World Intel';
  for (const button of $('nav').children) button.setAttribute('aria-pressed', String(button.dataset.view === key));
  form.replaceChildren(...fields.map(field));
  expand(key === 'search' || key === 'compare');
  result = null;
  $('#timing').replaceChildren();
  $('#meta').replaceChildren();
  $('#notice').textContent = '';
  display(false);
}

function display(raw) {
  json = raw;
  $('#table').setAttribute('aria-pressed', String(!raw));
  $('#json').setAttribute('aria-pressed', String(raw));
  if (!result) {
    const message = offline ? '执行查询，读取本地归档快照。' : '点击执行查询将产生一次 Apify PPE 事件。';
    output.replaceChildren(el('div', { class: 'welcome panel' },
      el('strong', {}, views[active][1]), el('p', {}, message)));
    return;
  }
  output.replaceChildren(raw ? el('pre', { class: 'panel' }, JSON.stringify(result, null, 2)) : renderView(active, result));
}
$('#table').onclick = () => display(false);
$('#json').onclick = () => display(true);

form.oninput = () => {
  if (result) $('#notice').textContent = '参数已修改，重新查询后更新结果。';
};

form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const args = argumentsForView();
  if (active === 'search' && !args.query) {
    expand(true);
    $('#notice').textContent = '请输入检索关键词。';
    return;
  }
  busy = true;
  const controls = document.querySelectorAll('nav button, #run, #filters, form input, form select');
  controls.forEach(control => control.disabled = true);
  $('#notice').textContent = '正在查询…';
  $('#meta').replaceChildren();
  $('#timing').replaceChildren();
  result = null;
  output.replaceChildren();
  const start = performance.now();
  try {
    const response = await fetch('/v1/' + views[active][1], {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || data.error || '查询失败');
    const elapsed = Math.round(performance.now() - start);
    result = data;
    $('#timing').replaceChildren(icon('clock'), elapsed + ' ms');
    const traffic = data.audit.sources.find(s => s.source === 'chokepoints');
    const stamp = active === 'shipping' ? traffic?.asof : data.asof;
    $('#meta').replaceChildren(el('span', {}, dateTime(stamp)), auditButton(data.audit, active));
    $('#notice').textContent = (data.warnings || []).join(' ');
    display(json);
  } catch (error) {
    $('#notice').textContent = error.message;
  } finally {
    busy = false;
    controls.forEach(control => control.disabled = false);
  }
};
form.addEventListener('invalid', () => expand(true), true);

async function copy(kind) {
  const name = views[active][1];
  const args = argumentsForView();
  if (!form.reportValidity() || (active === 'search' && !args.query)) {
    expand(true);
    $('#notice').textContent = '请补全查询参数。';
    return;
  }
  const body = JSON.stringify(args).replaceAll("'", "'\\''");
  const command = kind === 'MCP'
    ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, null, 2)
    : `curl -sS '${location.origin}/v1/${name}' -H 'Content-Type: application/json' --data '${body}'`;
  try {
    await navigator.clipboard.writeText(command);
    $('#toast').textContent = kind + ' 已复制';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').textContent = '', 1600);
  } catch {
    showDetail('请手动复制 ' + kind, el('pre', {}, command));
  }
}
$('#mcp').onclick = () => copy('MCP');
$('#curl').onclick = () => copy('curl');
switchView('brief');
