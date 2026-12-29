const icons = {
  brief: 'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M2 12h20M12 2c6 5 6 15 0 20C6 17 6 7 12 2',
  shipping: 'M3 17 2 11l10-4 10 4-1 6M5 10V5h14v5M12 7v10m0-15v3M2 20q2 2 5 0t5 0 5 0 5 0',
  macro: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2',
  earnings: 'M5 21V3h11l3 3v15zM9 16v-3m3 3V9m3 7v-5',
  market: 'M2 17l7-7 4 4 9-10m-7 0h7v7',
  compare: 'M3 8h17l-5-5m6 13H4l5 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  filters: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z',
  run: 'M6 4l13 8-13 8z',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  json: 'M9 3H7a2 2 0 0 0-2 2v5l-2 2 2 2v5a2 2 0 0 0 2 2h2M15 3h2a2 2 0 0 1 2 2v5l2 2-2 2v5a2 2 0 0 1-2 2h-2',
  mcp: 'M8 8h12v13H8zM4 16H3V3h12v1',
  curl: 'M3 5l7 7-7 7m9 0h9',
  moon: 'M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  close: 'M5 5l14 14M5 19 19 5',
  arrow: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
};

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', icons[name]);
  svg.append(path);
  return svg;
}

export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children.filter(child => child != null));
  return node;
}

function text(value, style = '') {
  return el('span', { class: style }, value ?? '—');
}

function button(label, action, style = '') {
  const control = el('button', { class: style }, label);
  control.onclick = action;
  return control;
}

function panel(title, extra, ...children) {
  return el('section', { class: 'panel' },
    el('div', { class: 'section-title' }, el('h2', {}, title), extra), ...children);
}

function table(name, columns, rows, style = '') {
  const head = el('tr', {}, ...columns.map(label => el('th', { scope: 'col' }, label)));
  const body = rows.map(row => el('tr', {}, ...row.map((value, i) =>
    el('td', { 'data-label': columns[i] }, value ?? '—'))));
  return el('div', { class: 'grid' }, el('table', { class: style, 'aria-label': name },
    el('thead', {}, head), el('tbody', {}, ...body)));
}

export function showDetail(title, ...content) {
  document.querySelector('#detailTitle').textContent = title;
  document.querySelector('#detail').replaceChildren(...content);
  const dialog = document.querySelector('dialog');
  dialog.showModal();
  dialog.scrollTop = 0;
}

export function dateTime(stamp) {
  if (!stamp || !Number.isFinite(Date.parse(stamp))) return '时间未知';
  if (stamp.length === 10) return stamp;
  return new Date(stamp).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

const states = { fresh: '新鲜', stale: '过期', historical: '历史', invalid: '时间无效', future: '未来时间', missing: '缺失' };
const integrity = { complete: '完整', partial: '部分缺失', empty: '空窗', missing: '缺失' };
const sources = {
  edition: '本期简报', previous: '对比版', chokepoints: '航运咽喉', 'market-live': '行情快轨',
  'previous/chokepoints': '上期航运咽喉', 'previous/markets': '上期全球市场', 'previous/fx': '上期外汇',
  markets: '全球市场', fx: '外汇', economic: '宏观日程', earnings: '财报日程', index: '版次索引',
};
function auditLine(item) {
  const count = item.expected === null ? item.count : `${item.count}/${item.expected}`;
  return el('div', { class: 'audit-line' },
    el('strong', {}, sources[item.source] ?? item.source),
    text(`${states[item.status]} · ${integrity[item.completeness]} · ${count} 条`),
    text(dateTime(item.asof) + (item.lagDays == null ? '' : ` · 滞后 ${item.lagDays} 天`), 'sub'),
    item.issues.length ? text(item.issues.join(' · '), 'warning') : null);
}

export function auditButton(audit, view) {
  const relevant = view === 'shipping' ? audit.sources.filter(s => s.source === 'chokepoints') : audit.sources;
  const problem = relevant.find(s => !['fresh', 'historical'].includes(s.status) || ['partial', 'missing'].includes(s.completeness));
  const main = problem ?? relevant[0];
  const label = problem && ['fresh', 'historical'].includes(main.status) ? integrity[main.completeness] : states[main.status];
  const badge = button(label, () => showDetail('数据审计',
    text('核验时间 ' + dateTime(audit.checkedAt), 'sub'), ...audit.sources.map(auditLine)),
    'audit ' + (problem ? 'warning' : 'good'));
  badge.append(icon('down'));
  return badge;
}

const category = { tech: '科技', economy: '经济', politics: '政治', conflict: '冲突', disaster: '灾害' };
const status = { ongoing: '持续', developing: '进展', new: '新增' };
const riskLabel = { high: '高风险', watch: '关注', normal: '正常', unknown: '未知' };
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 5 });
const number = value => Number.isFinite(value) ? decimal.format(value) : '—';
const sign = n => n > 0 ? '+' : '';
const pct = value => Number.isFinite(value) ? sign(value) + value.toFixed(2) + '%' : '—';
const move = value => text(pct(value), value < 0 ? 'negative' : value > 0 ? 'positive' : '');
const empty = () => el('p', { class: 'empty' }, '没有匹配的记录，请调整查询参数。');

function storyDetail(story) {
  const children = [text([story.place, dateTime(story.publishedAt)].filter(Boolean).join(' · '), 'sub')];
  for (const [label, value] of [['摘要', story.brief], ['影响', story.why], ['市场反应', story.marketReaction], ['后续关注', story.watchNext]]) {
    if (value) children.push(el('h3', {}, label), el('p', {}, value));
  }
  if (story.seenInEditions) children.push(el('h3', {}, '出现版次'), text(story.seenInEditions.join(' / ')));
  if (story.sources.length) children.push(el('h3', {}, '报道来源'));
  for (const s of story.sources) {
    const title = `${s.name} · ${s.title}`;
    children.push(s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, title) : el('p', {}, title));
  }
  showDetail(story.title, ...children);
}

function storyTable(rows) {
  if (!rows.length) return empty();
  return table('事件明细', ['事件', '类别', '地点', '状态', '热度', '来源数'], rows.map(story => [
    button(story.title, () => storyDetail(story), 'link'),
    category[story.category] ?? story.category, story.place,
    text(status[story.status] ?? story.status, 'tag ' + (story.status ?? '')),
    number(story.scores?.heat), story.sourceCount,
  ]));
}

function risk(point) {
  return point.risk ?? 'unknown';
}

function pointDetail(point) {
  showDetail(point.nameZh || point.name, text(point.name, 'sub'),
    el('p', {}, `${point.asof ?? '—'} · IMF PortWatch · 滞后 ${point.lagDays ?? '—'} 天`),
    el('p', {}, `近七天日均 ${number(point.week)} 艘，基准 ${number(point.base)} 艘，偏离 ${pct(point.deviationPct)}。`),
    el('p', {}, `油轮 ${number(point.tanker)} 艘 · 集装箱船 ${number(point.container)} 艘`));
}

// Measure labels against all markers at the rendered map size, including on rotation.
const layoutMap = new ResizeObserver(entries => {
  for (const { target: plot } of entries) {
    const frame = plot.getBoundingClientRect();
    const pins = [...plot.children];
    const occupied = pins.map(pin => pin.getBoundingClientRect());
    const capacity = frame.width < 480 ? 2 : 6;
    for (const pin of pins) {
      const label = pin.firstElementChild;
      label.classList.remove('visible');
      if (occupied.length >= pins.length + capacity || label.textContent.length > 8) continue;
      label.classList.add('visible');
      const box = label.getBoundingClientRect();
      const fits = box.left >= frame.left && box.right <= frame.right && box.top >= frame.top - 6 &&
        box.bottom <= frame.bottom && !occupied.some(r => r.right + 2 > box.left && r.left - 2 < box.right &&
          r.bottom + 2 > box.top && r.top - 2 < box.bottom);
      if (fits) occupied.push(box);
      else label.classList.remove('visible');
    }
  }
});

function mapPanel(rows, marine = false) {
  const plot = el('div', { class: 'plot' });
  const places = new Map();
  for (const item of rows) {
    if (!item.coordinates) continue;
    const { lng, lat } = item.coordinates;
    const key = [lng, lat].join(',');
    if (!places.has(key)) places.set(key, []);
    places.get(key).push(item);
  }
  const sorted = [...places.values()].sort((a, b) => marine
    ? (a[0].deviationPct ?? Infinity) - (b[0].deviationPct ?? Infinity)
    : b.length - a.length);
  for (const group of sorted) {
    const item = group[0];
    const { lng, lat } = item.coordinates;
    const x = (180 + lng) / 3.6;
    const y = (84 - lat) / 1.44;
    const title = marine ? item.nameZh || item.name : item.place?.split(/[，,]/)[0] || item.title;
    const heat = Math.max(...group.map(story => story.scores?.heat).filter(Number.isFinite));
    const heatBand = heat >= 80 ? 'high' : heat >= 50 ? 'watch' : heat >= 0 ? 'standard' : 'unknown';
    const band = marine ? risk(item) : heatBand;
    const pin = button('', () => {
      if (marine) pointDetail(item);
      else if (group.length === 1) storyDetail(item);
      else showDetail(title, ...group.map(s => button(s.title, () => storyDetail(s), 'link article')));
    }, 'pin ' + band);
    pin.style.left = x + '%';
    pin.style.top = y + '%';
    pin.style.setProperty('--size', Math.min(18, 8 + 2 * group.length) + 'px');
    pin.ariaLabel = marine ? title + ' ' + pct(item.deviationPct) : `${title} · ${group.length} 条`;
    const label = text(title, 'pin-label');
    if (x < 10) label.classList.add('east');
    if (x > 90) label.classList.add('west');
    if (y < 10) label.classList.add('south');
    pin.append(label);
    plot.append(pin);
  }
  layoutMap.disconnect();
  layoutMap.observe(plot);
  const bands = marine ? [['high', '高风险'], ['watch', '关注'], ['normal', '正常']]
    : [['high', '热度 ≥ 80'], ['watch', '50–79'], ['standard', '< 50']];
  if (plot.querySelector('.unknown')) bands.push(['unknown', '未知']);
  const legend = el('div', { class: 'legend' }, ...bands.map(([key, value]) => text(value, key)));
  return panel(marine ? '通行风险分布' : '全球热点分布', legend, el('div', { class: 'ocean' }, plot));
}

function brief(data) {
  const rows = data.stories;
  if (!rows.length) return empty();
  const picks = data.filters.category || data.filters.region ? rows.slice(0, 5)
    : data.fiveBigThings.filter(s => rows.some(row => s.id === row.id));
  const list = (picks.length ? picks : rows.slice(0, 5)).map((s, i) => {
    const line = button(text(String(i + 1).padStart(2, '0'), 'rank'), () => storyDetail(s), 'lead');
    line.append(el('div', {}, el('strong', {}, s.title),
      text([category[s.category] || s.category, s.place, s.sourceCount + ' 个来源'].filter(Boolean).join('  ·  '), 'sub')), icon('arrow'));
    return line;
  });
  const details = panel('事件明细', text(rows.length + ' 条', 'sub'), storyTable(rows));
  return el('div', {}, el('div', { class: 'spread' }, mapPanel(rows),
    panel('本期要闻', text(data.edition.id, 'sub'), el('div', { class: 'leads' }, ...list))), details);
}

function waterwayTable(rows) {
  return table('航运咽喉', ['水道', '风险', '周日均', '基准', '偏离', '油轮', '集装箱船', '滞后'], rows.map(p => [
    button(p.nameZh || p.name, () => pointDetail(p), 'link'), text(riskLabel[risk(p)], 'tag ' + risk(p)),
    number(p.week), number(p.base), move(p.deviationPct), number(p.tanker), number(p.container),
    p.lagDays == null ? '—' : p.lagDays + ' 天',
  ]), 'marine');
}

function shipping(data) {
  const rows = [...data.chokepoints].sort((a, b) => (a.deviationPct ?? Infinity) - (b.deviationPct ?? Infinity));
  if (!rows.length) return empty();
  const list = rows.filter(p => p.deviationPct < 0).slice(0, 5).map(p => {
    const line = button(el('div', {}, el('strong', {}, p.nameZh || p.name), text(p.name, 'sub')),
      () => pointDetail(p), 'lead port');
    const rail = el('div', { class: 'rail' }, text('', risk(p)));
    rail.firstChild.style.width = Math.min(100, -p.deviationPct) + '%';
    line.append(rail, move(p.deviationPct));
    return line;
  });
  const map = mapPanel(rows, true);
  const top = panel('通行量降幅', text('较基准', 'sub'), el('div', { class: 'leads' }, ...list));
  const summary = el('p', { class: 'note' }, 'IMF PortWatch · 日均船舶数（艘） · 较基准下降 10% 起关注，下降 30% 起高风险。');
  const filters = el('div', { class: 'risk-filters' });
  const tableArea = el('div', {}, waterwayTable(rows));
  for (const [level, title] of Object.entries({ all: '全部', ...riskLabel })) {
    const selected = level === 'all' ? rows : rows.filter(p => risk(p) === level);
    if (!selected.length) continue;
    const control = button(title + ' ' + selected.length, () => {
      for (const option of filters.children) option.setAttribute('aria-pressed', String(option === control));
      tableArea.replaceChildren(waterwayTable(selected));
    });
    control.setAttribute('aria-pressed', String(level === 'all'));
    filters.append(control);
  }
  return el('div', {}, list.length ? el('div', { class: 'spread' }, map, top) : map,
    panel('水道明细', filters, summary, tableArea));
}

function calendar(data, earnings) {
  const rows = [...(earnings ? data.earnings : data.releases)];
  if (!rows.length) return empty();
  rows.sort((a, b) => (Date.parse(a.releaseAt) || Infinity) - (Date.parse(b.releaseAt) || Infinity));
  const days = new Map();
  const impacts = { high: '高影响', medium: '中影响', low: '低影响' };
  for (const event of rows) {
    const stamp = dateTime(event.releaseAt);
    const date = stamp.split(' ')[0] || event.date;
    if (!days.has(date)) days.set(date, []);
    const title = earnings ? event.companyZh || event.company : event.title;
    const context = earnings ? event.fiscalQuarter : event.titleEn;
    const level = earnings ? event.sessionZh || event.session : impacts[event.impact];
    const values = earnings ? [event.epsForecast, event.epsActual, event.surprisePct == null ? null : pct(event.surprisePct)]
      : [event.previous, event.forecast, event.actual];
    const state = { released: '已发布', upcoming: '待发布' }[event.status] ?? event.status;
    days.get(date).push([
      text(stamp.slice(11, 16) || '待定', 'time'), text(earnings ? event.symbol : event.country, 'code'),
      el('div', {}, el('strong', {}, title), context ? text(context, 'sub') : null),
      text(level, 'tag ' + (event.impact ?? '')), ...values, text(state, 'sub'),
    ]);
  }
  const columns = earnings ? ['时间', '代码', '公司', '时段', '预期 EPS', '实际 EPS', '超预期', '状态']
    : ['时间', '国家', '经济指标', '影响', '前值', '预期', '实际', '状态'];
  return el('div', { class: 'days' }, ...Array.from(days, ([date, items]) =>
    panel(date + ' UTC', text(`${data.source ?? ''} · ${items.length} 项`, 'sub'),
      table(date, columns, items, 'timeline'))));
}

function market(data) {
  const groups = [
    ['中国股市', data.cn?.indices, data.cn?.tradeDate], ['美国股市', data.us?.indices, data.us?.tradeDate],
    ['全球指数', data.globalIndices, data.edition.asof], ['商品', data.commodities, data.edition.asof],
    ['区域市场', data.worldIndices, data.edition.asof], ['外汇', [data.fx.dxy, ...data.fx.pairs].filter(Boolean), data.fx.asof],
    ['加密资产', data.crypto, data.edition.asof],
  ];
  const panels = [];
  for (const [name, rows, stamp] of groups) {
    if (!rows?.length) continue;
    panels.push(panel(name, text(stamp?.slice(0, 10), 'sub'), table(name, ['品种', '最新价', '涨跌幅', '日涨跌幅 ±5%'], rows.map(q => {
      const bar = el('div', { class: 'axis' });
      if (Number.isFinite(q.changePct)) {
        const mark = text('', q.changePct >= 0 ? 'positive' : 'negative');
        mark.style.width = Math.min(50, Math.abs(q.changePct) * 10) + '%';
        bar.append(mark);
      }
      return [el('div', {}, el('strong', {}, q.pair ?? q.name), q.unit ? text(q.unit, 'sub') : null),
        number(q.rate ?? q.price), move(q.changePct), bar];
    }), 'quotes')));
  }
  return panels.length ? el('div', { class: 'markets' }, ...panels) : empty();
}

function compare({ comparison: diff }) {
  const items = [];
  const groups = { rising: '升温', cooling: '降温', added: '新增', disappeared: '退出本期' };
  const counts = el('div', { class: 'counts' });
  const total = Object.values(diff.stories).reduce((sum, rows) => sum + rows.length, 0);
  for (const [key, label] of Object.entries(groups)) {
    const entries = diff.stories[key];
    const bar = text('', key);
    bar.style.width = (total ? entries.length / total * 100 : 0) + '%';
    counts.append(el('div', {}, text(label), el('div', { class: 'rail' }, bar), text(entries.length, key)));
    for (const s of entries) {
      const delta = s.deltaHeat;
      items.push([text(label, 'tag ' + key), s.title, number(s.previousHeat), number(s.currentHeat),
        delta == null ? '—' : text(sign(delta) + number(delta), key)]);
    }
  }
  const summary = panel('热点变化', text(total + ' 条', 'sub'), el('p', { class: 'note' },
    `${diff.previousEditionId} → ${diff.currentEditionId} · 按整版事件匹配，热度变化至少 5 分计入升降温。`),
    items.length ? table('热点变化', ['变化', '事件', '上期热度', '本期热度', '变化值'], items, 'signals')
      : el('p', { class: 'empty' }, '未检测到可比的热点变化。'));
  const transitions = diff.maritimeTransitions;
  const moves = diff.marketMoves;
  const sea = panel('航运风险跃迁', text(diff.compared.chokepoints + ' 处可比', 'sub'),
    ...(transitions.length ? transitions.map(p => el('div', { class: 'change' },
      el('strong', {}, p.nameZh || p.name), text(`${riskLabel[p.previousRisk]} → ${riskLabel[p.currentRisk]}`),
      text(`${pct(p.previousDeviationPct)} → ${pct(p.currentDeviationPct)}`, 'sub')))
      : [el('p', { class: 'note' }, diff.compared.chokepoints ? '各水道通行风险等级与上期一致。' : '缺少可比的通行量基准。')]));
  const price = panel('市场异动', text(diff.compared.quotes + ' 项可比', 'sub'),
    ...(moves.length ? moves.map(q => el('div', { class: 'change' }, el('strong', {}, q.name),
      move(q.changePct), text(number(q.previousPrice) + ' → ' + number(q.currentPrice), 'sub')))
      : [el('p', { class: 'note' }, diff.compared.quotes ? '各项报价变动均低于阈值。' : '两期缺少可对照的报价。')]),
    el('p', { class: 'note' }, '两期价格变动阈值 · 指数及商品 1%，外汇 0.5%，加密资产 3%。'));
  return el('div', { class: 'comparison' }, summary, el('aside', {}, panel('异动构成', null, counts), sea, price));
}

function search(data) {
  const matches = panel('匹配事件', text(data.hits.length + ' 条', 'sub'),
    el('p', { class: 'note' }, `已检索 ${data.editionsScanned.length} 期 · ${data.expandedTerms.join(' / ')}`),
    storyTable(data.hits));
  const ports = data.matchedChokepoints;
  return el('div', {}, matches, ports.length ? panel('匹配水道', text(ports.length + ' 处'), waterwayTable(ports)) : null);
}

export function renderView(view, data) {
  switch (view) {
    case 'brief': return brief(data);
    case 'shipping': return shipping(data);
    case 'macro': return calendar(data, false);
    case 'earnings': return calendar(data, true);
    case 'market': return market(data);
    case 'compare': return compare(data);
    case 'search': return search(data);
  }
}
