'use strict';

const el = id => document.getElementById(id);
const metrics = [...document.querySelectorAll('[data-metric]')];
const format = n => n.toLocaleString('en-US');
const seconds = n => (n / 1000).toFixed(3) + ' s';
const elapsed = n => n < 1000 ? format(n) + ' ms' : seconds(n);
const pageSize = 20;

let report, socket, highlight, page, filtered;
let loadId = 0;

function draw() {
  const canvas = el('chart');
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const axis = (height - 26) / 2;
  const duration = socket.durationMs;
  const x = t => 4 + (width - 8) * (duration ? t / duration : 0.5);
  const ticks = duration ? Math.min(duration, Math.max(1, Math.floor(width / 120))) : 0;
  ctx.font = '12px ui-monospace, monospace';

  for (let i = 0; i <= ticks; i++) {
    const t = ticks ? Math.round(i * duration / ticks) : 0;
    ctx.fillStyle = '#263940';
    ctx.fillRect(x(t), 3, 1, axis * 2);
    ctx.fillStyle = '#a0b5b7';
    ctx.textAlign = !ticks ? 'center' : i === 0 ? 'left' : i === ticks ? 'right' : 'center';
    ctx.fillText(elapsed(t), x(t), height - 3);
  }
  if (highlight) {
    const start = x(socket.messages[highlight.from].atMs);
    const end = x(socket.messages[highlight.to].atMs);
    ctx.fillStyle = '#95bafa20';
    ctx.fillRect(start - 3, 2, end - start + 6, axis * 2);
    ctx.fillStyle = '#95bafa';
    ctx.fillRect(start - 3, 2, end - start + 6, 2);
  }
  ctx.fillStyle = '#496168';
  ctx.fillRect(0, axis, width, 1);
  let max = 1;
  for (const m of socket.messages) max = Math.max(max, m.bytes ?? 0);
  for (const m of socket.messages) {
    const receive = m.direction === 'receive';
    const h = 5 + (axis - 11) * (m.bytes ?? 0) / max;
    ctx.fillStyle = receive ? '#6de4be' : '#ffc180';
    ctx.fillRect(x(m.atMs) - 1.5, axis + (receive ? -3 : 3), 3, receive ? -h : h);
  }
}

function renderPage() {
  const first = page * pageSize;
  const last = Math.min(first + pageSize, filtered.length);
  const rows = el('rows');
  rows.replaceChildren();
  for (const i of filtered.slice(first, last)) {
    const m = socket.messages[i];
    const row = rows.insertRow();
    if (highlight && i >= highlight.from && i <= highlight.to) row.className = 'focus';
    const gap = i ? elapsed(m.atMs - socket.messages[i - 1].atMs) : '—';
    const fields = [format(i + 1), seconds(m.atMs), m.direction === 'receive' ? '↓ Received' : '↑ Sent',
      m.kind, m.bytes === null ? 'Unknown' : format(m.bytes), gap];
    for (const field of fields) row.insertCell().textContent = field;
    row.cells[2].className = m.direction;
  }
  el('count').textContent = filtered.length
    ? format(first + 1) + '–' + format(last) + ' of ' + format(filtered.length)
    : 'No matching messages';
  el('prev').disabled = first === 0;
  el('next').disabled = last === filtered.length;
}

function filterRows() {
  const dir = el('direction').value;
  filtered = [];
  socket.messages.forEach((m, i) => {
    if (el('range').checked && highlight && (i < highlight.from || i > highlight.to)) return;
    if (dir === 'all' || dir === m.direction) filtered.push(i);
  });
  page = 0;
  renderPage();
}

function selectMetric(key) {
  highlight = socket[key];
  for (const button of metrics) {
    button.setAttribute('aria-pressed', String(button.dataset.metric === key && !!highlight));
  }
  const labels = { receiveGap: 'Receive gap', quiet: 'Gap either way', peak: 'Peak messages' };
  el('selection').textContent = highlight
    ? labels[key] + '   ·   ' + seconds(socket.messages[highlight.from].atMs) +
      ' → ' + seconds(socket.messages[highlight.to].atMs)
    : 'No recorded messages in this entry';
  el('range').disabled = !highlight;
  el('range').checked = !!highlight;
  el('direction').value = 'all';
  draw();
  filterRows();
}

function selectSocket() {
  socket = report.sockets[Number(el('socket').value)];
  const s = socket;
  const details = {
    receiveGap: s.receiveGap ? format(s.receiveGap.sends) + ' sent in this gap' : 'Needs two receives',
    quiet: s.quiet ? 'p95 gap   ' + elapsed(s.p95GapMs) : 'Needs two messages',
    peak: s.peak ? 'Messages within 1 s' : 'No messages'
  };
  for (const button of metrics) {
    const key = button.dataset.metric;
    const item = s[key];
    button.disabled = !item;
    button.querySelector('strong').textContent = !item ? '—'
      : key === 'peak' ? format(item.count) : elapsed(item.ms);
    button.querySelector('small').textContent = details[key];
  }
  el('received').textContent = '↓ Received   ' + format(s.received);
  el('sent').textContent = '↑ Sent   ' + format(s.sent);
  el('chart').setAttribute('aria-label', s.received + ' received above the axis, ' +
    s.sent + ' sent below, over ' + seconds(s.durationMs) + '. Details in the table.');
  el('info').textContent = format(s.messages.length) + ' total   ·   ' + format(s.knownBytes) +
    ' known bytes   ·   ' + format(s.unknownSizes) + ' unknown sizes';
  const warnings = [];
  if (report.missing) warnings.push(report.missing + ' socket entries without message arrays');
  if (s.skipped) warnings.push(s.skipped + ' invalid records skipped');
  if (s.errors) warnings.push(s.errors + ' error events excluded');
  el('notice').textContent = warnings.join('   ·   ');
  selectMetric(s.receiveGap ? 'receiveGap' : s.quiet ? 'quiet' : 'peak');
}

function load(result, demo) {
  report = result;
  el('error').hidden = true;
  el('source').textContent = (demo ? 'Demo capture' : 'Local capture') + '   /   ' +
    report.sockets.length + (report.sockets.length === 1 ? ' socket' : ' sockets');
  const menu = el('socket');
  menu.replaceChildren();
  report.sockets.forEach((s, i) => menu.add(new Option(
    'Entry ' + s.entry + '   ·   ' + format(s.messages.length) + ' messages', String(i))));
  menu.selectedIndex = Math.max(0, report.sockets.findIndex(s => s.messages.length));
  selectSocket();
}

async function openFile(file) {
  if (!file) return;
  const id = ++loadId;
  let message = 'Could not read file.';
  if (file.size > 64 * 1024 * 1024) {
    message = 'For files over 64 MiB, use the CLI.';
  } else {
    try {
      const text = await file.text();
      if (id !== loadId) return;
      load(Sundial.parse(text), false);
      return;
    } catch (error) {
      if (id !== loadId) return;
      if (error.name === 'Error') message = error.message;
    }
  }
  el('error').textContent = message + ' The previous capture is still displayed.';
  el('error').hidden = false;
}

el('open').onclick = () => el('file').click();
el('file').onchange = event => {
  openFile(event.target.files[0]);
  event.target.value = '';
};
document.ondragover = event => {
  event.preventDefault();
  document.body.classList.add('drag');
};
document.ondragleave = event => {
  if (!event.relatedTarget) document.body.classList.remove('drag');
};
document.ondrop = event => {
  event.preventDefault();
  document.body.classList.remove('drag');
  openFile(event.dataTransfer.files[0]);
};
el('demo').onclick = () => { loadId++; load(Sundial.demo(), true); };
el('save').onclick = () => {
  const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'socketsundial-report.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};
el('socket').onchange = selectSocket;
for (const b of metrics) b.onclick = () => selectMetric(b.dataset.metric);
el('range').onchange = el('direction').onchange = filterRows;
el('prev').onclick = () => { page--; renderPage(); };
el('next').onclick = () => { page++; renderPage(); };

load(Sundial.demo(), true);
new ResizeObserver(draw).observe(el('chart'));
