const $ = (id) => document.getElementById(id);
const METRICS = {
  temperature: { name: 'Temperature', unit: '°C', digits: 1 },
  humidity: { name: 'Humidity', unit: '%', digits: 0 },
  light: { name: 'Light inside', unit: 'lx', digits: 0 },
  door: { name: 'Door', unit: '', digits: 0 },
};
const show = (m, v) => {
  if (v == null) return '–';
  if (m === 'door') return v >= 0.5 ? 'open' : 'closed';
  return `${v.toFixed(METRICS[m].digits)} ${METRICS[m].unit}`;
};
const time = (ts, withDay) => new Date(ts * 1000).toLocaleString('en-GB',
  withDay ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

let snap = { broker: false, devices: [] }, current = null, hours = 24, pending = null;
const charts = {};
const device = () => snap.devices.find((d) => d.id === current);
const api = async (url, opt) => {
  const r = await fetch(url, opt), body = await r.json();
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
};
const hasRange = (m) => m === 'temperature' || m === 'humidity';
const q = () => `device=${encodeURIComponent(current)}`;

// Shades the required 2-8 °C range behind the temperature line.
const safeBand = {
  id: 'safeBand',
  beforeDatasetsDraw({ ctx, chartArea: a, scales: { y } }) {
    const top = Math.max(y.getPixelForValue(8), a.top), bottom = Math.min(y.getPixelForValue(2), a.bottom);
    ctx.save(); ctx.fillStyle = css('--safe'); ctx.fillRect(a.left, top, a.right - a.left, bottom - top); ctx.restore();
  },
};

function buildCharts() {
  for (const [m, info] of Object.entries(METRICS)) {
    const box = document.createElement('article');
    box.className = 'chart';
    box.innerHTML = `<h3><span>${info.name}</span><span data-now></span></h3>
      <dl aria-label="Last 24 hours">${m === 'door' ? '<div><dt>open, 24 h</dt><dd data-avg></dd></div>' :
        '<div><dt>min 24 h</dt><dd data-min></dd></div><div><dt>average 24 h</dt><dd data-avg></dd></div><div><dt>max 24 h</dt><dd data-max></dd></div>'}</dl>
      ${m === 'temperature' ? '<p class="exposure" data-exposure>Time outside 2–8 °C (24 h): –</p>' : ''}
      <div class="plot"><canvas role="img" aria-label="${info.name} history"></canvas></div>`;
    $('charts').append(box);
    const chart = new Chart(box.querySelector('canvas'), {
      type: 'line',
      data: { datasets: [
        { data: [], borderWidth: 2, pointRadius: 0, pointHitRadius: 12, stepped: m === 'door', fill: m === 'door' },
        // Averages would hide short peaks, so the lowest and highest value of each interval are shaded.
        ...(hasRange(m) ? [{ data: [], borderWidth: 0, pointRadius: 0, fill: 2 }, { data: [], borderWidth: 0, pointRadius: 0 }] : []),
      ] },
      options: {
        animation: false, maintainAspectRatio: false, parsing: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { type: 'linear', grid: { display: false }, ticks: { maxRotation: 0, autoSkip: false, callback: (v) => time(v, hours > 24) },
            afterBuildTicks: (axis) => { axis.ticks = [0, 1, 2, 3, 4].map((i) => ({ value: axis.min + (i / 4) * (axis.max - axis.min) })); } },
          y: {
            ...(m === 'temperature' && { suggestedMin: 0, suggestedMax: 10 }),
            ...(m === 'humidity' && { suggestedMin: 30, suggestedMax: 70 }),
            ...(m === 'light' && { suggestedMin: 0, suggestedMax: 50 }),
            ...(m === 'door' && { min: 0, max: 1 }),
            ticks: { maxTicksLimit: 6, ...(m === 'door' && { stepSize: 1 }), callback: (v) => (m === 'door' ? (v === 0 ? 'closed' : v === 1 ? 'open' : '') : v) },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false, filter: (i) => i.datasetIndex === 0,
            callbacks: {
              title: (i) => (i.length ? time(i[0].parsed.x, true) : ''),
              label: (i) => {
                const { min, max } = i.raw;
                return hasRange(m) && show(m, min) !== show(m, max) ? [`average ${show(m, i.parsed.y)}`, `from ${show(m, min)} to ${show(m, max)}`] : show(m, i.parsed.y);
              },
            },
          },
        },
      },
      plugins: m === 'temperature' ? [safeBand] : [],
    });
    charts[m] = { box, chart };
  }
  paint();
}
function paint() {   // colours follow light/dark mode
  for (const { chart } of Object.values(charts)) {
    const d = chart.data.datasets[0], s = chart.options.scales;
    d.borderColor = css('--series'); d.backgroundColor = css('--series') + '33';
    if (chart.data.datasets[1]) chart.data.datasets[1].backgroundColor = css('--series') + '55';
    s.y.grid.color = css('--line'); s.x.ticks.color = s.y.ticks.color = css('--muted');
    chart.update();
  }
}

async function loadHistory() {
  if (!current) return;
  const id = current, h = hours, end = Date.now() / 1000;
  await Promise.all(Object.entries(charts).map(async ([m, { chart }]) => {
    const { bucket, points } = await api(`/api/history?${q()}&metric=${m}&hours=${h}`);
    if (id !== current || h !== hours) return;        // the user switched meanwhile
    const data = [];
    let last = null;
    for (const p of points) {
      // A hole in the data stays a hole: never draw a line over missing readings.
      if (last && p.t - last > Math.max(bucket * 2, 35)) data.push({ x: last + bucket, y: NaN });
      data.push({ x: p.t, y: m === 'door' || m === 'light' ? p.max : p.avg, min: p.min, max: p.max });
      last = p.t;
    }
    chart.data.datasets[0].data = data;
    if (hasRange(m)) {
      chart.data.datasets[1].data = data.map((p) => ({ x: p.x, y: p.max ?? NaN }));
      chart.data.datasets[2].data = data.map((p) => ({ x: p.x, y: p.min ?? NaN }));
    }
    chart.options.scales.x.min = end - h * 3600;
    chart.options.scales.x.max = end;
    chart.update();
  }));
}
async function loadStats() {
  if (!current) return;
  const id = current;
  const s = await api(`/api/stats?${q()}`);
  if (id !== current) return;
  const exposure = charts.temperature.box.querySelector('[data-exposure]');
  const e = s.temperatureExposure;
  exposure.textContent = e && e.observedSeconds > 0
    ? `Time outside 2–8 °C (24 h): ${(e.outsideSeconds / 60).toFixed(1)} min · coverage: ${(e.observedSeconds / 3600).toFixed(2)} h / 24 h`
    : 'Time outside 2–8 °C (24 h): no measured intervals';
  exposure.classList.toggle('bad', Boolean(e?.outsideSeconds));
  for (const [m, { box }] of Object.entries(charts)) {
    const put = (k, v) => { const e = box.querySelector(`[data-${k}]`); if (e) e.textContent = v; };
    if (m === 'door') put('avg', s[m].avg == null ? '–' : `${(s[m].avg * 100).toFixed(1)} % of records`);
    else for (const k of ['min', 'avg', 'max']) put(k, show(m, s[m][k]));
  }
}
async function loadAlerts() {
  if (!current) return;
  const list = await api(`/api/alerts?${q()}`);
  $('alerts').replaceChildren(...(list.length ? list : [null]).map((a) => {
    const li = document.createElement('li');
    if (!a) { li.textContent = 'No alerts recorded.'; return li; }
    if (!a.closed) li.className = 'active';
    li.textContent = (a.closed ? '' : '⚠ ') + a.message;
    const s = document.createElement('small');
    s.textContent = a.closed ? `${time(a.opened, true)}, ended ${time(a.closed)}` : `since ${time(a.opened, true)}`;
    li.append(s);
    return li;
  }));
}

function render() {
  $('devices').replaceChildren(...snap.devices.map((d) => {
    const b = document.createElement('button');
    b.textContent = d.id; b.setAttribute('aria-pressed', d.id === current);
    b.onclick = () => {
      current = d.id; pending = null;
      const exposure = charts.temperature.box.querySelector('[data-exposure]');
      exposure.textContent = 'Time outside 2–8 °C (24 h): –';
      exposure.classList.remove('bad');
      render(); refresh();
    };
    return b;
  }));
  const d = device();
  $('link').className = 'link' + (snap.broker && d?.online ? '' : ' bad');
  $('link').textContent = !snap.broker ? '⚠ Server is not connected to the broker'
    : !d ? 'Waiting for the first device' : d.online ? 'Device online' : '⚠ Device offline: values below are old';
  if (!d) return;

  const t = d.latest.temperature;
  $('temp').textContent = t ? t.value.toFixed(1) : '–';
  const bad = t && (t.value > 8 || t.value < 2);
  $('verdict').className = 'verdict' + (bad ? ' bad' : '');
  $('verdict').textContent = !t ? '' : t.value > 8 ? '⚠ Too warm for storage' : t.value < 2 ? '⚠ Too cold for storage' : 'Within the 2–8 °C range';
  $('needle').style.left = `${Math.min(Math.max((t?.value ?? 5) / 10, 0), 1) * 100}%`;
  age();

  const s = d.state;
  if (s && pending === s.mode) pending = null;
  $('coolState').textContent = s ? (s.on ? 'Running' : 'Stopped') : '–';
  for (const b of $('modes').children) {
    b.setAttribute('aria-pressed', s?.mode === b.dataset.mode);
    b.disabled = !d.online || !snap.broker || pending !== null;
  }
  $('coolNote').textContent = pending ? `Waiting for the device to confirm ${pending}…`
    : s?.failsafe ? 'Safety rule returned the device to Auto because the temperature left 2–8 °C.'
    : s?.mode === 'AUTO' ? 'Starts at 6 °C, stops at 4 °C. The rule runs on the device.'
    : s ? 'Manual. Returns to Auto if the temperature leaves 2–8 °C.' : '';
  for (const [m, { box }] of Object.entries(charts)) box.querySelector('[data-now]').textContent = show(m, d.latest[m]?.value);
  $('csv').href = `/api/export.csv?${q()}&hours=${hours}`;
}
function age() {
  const t = device()?.latest.temperature;
  if (!t) return;
  const s = Math.max(0, Math.round(Date.now() / 1000 - t.ts));
  $('age').textContent = s < 120 ? `measured ${s} s ago` : `measured ${time(t.ts, true)}`;
}
const refresh = () => Promise.all([loadHistory(), loadStats(), loadAlerts()]).catch(console.error);
async function reload() {
  snap = await api('/api/snapshot');
  current ??= snap.devices[0]?.id ?? null;
  render(); await refresh();
}

$('modes').onclick = async (e) => {
  const mode = e.target.dataset.mode;
  if (!mode) return;
  pending = mode; render();
  try {
    await api('/api/cooling', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: current, mode }) });
    setTimeout(() => { if (pending === mode) { pending = null; render(); $('coolNote').textContent = 'The device did not confirm the command.'; } }, 8000);
  } catch (err) { pending = null; render(); $('coolNote').textContent = err.message; }
};
$('range').onclick = (e) => {
  if (!e.target.dataset.h) return;
  hours = Number(e.target.dataset.h); range(); render(); loadHistory().catch(console.error);
};
const range = () => { for (const b of $('range').children) b.setAttribute('aria-pressed', Number(b.dataset.h) === hours); };

buildCharts(); range();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
setInterval(age, 1000);
setInterval(refresh, 15000);

const live = new EventSource('/api/live');
live.onopen = () => reload().catch(console.error);     // also catches up after a lost connection
live.onerror = () => { snap.broker = false; render(); };
live.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === 'broker') { snap.broker = m.connected; return render(); }
  const d = snap.devices.find((x) => x.id === m.device);
  if (!d) return reload().catch(console.error);
  if (m.type === 'reading') { if (!d.latest[m.metric] || m.ts >= d.latest[m.metric].ts) d.latest[m.metric] = m; }
  if (m.type === 'status') d.online = m.online;
  if (m.type === 'state') d.state = m.state;
  if (m.type === 'alert' && m.device === current) loadAlerts().catch(console.error);
  if (m.device === current) render();
};
