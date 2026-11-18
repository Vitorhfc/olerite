/*
 * Olerite · laboratório de layout (só para desenvolvimento)
 *
 * Abre o próprio app num iframe de largura controlada — as media queries respondem de verdade,
 * sem depender do tamanho da janela — e roda checagens de geometria e contraste por rota.
 *
 * Uso: em qualquer tela do app, no console
 *   await import('/dev/layout-lab.js')
 *   await window.lab.setW(1440); await window.lab.go('/folha')
 *   await window.lab.all()          // todas as rotas × larguras × rail
 */

const SIZES = [
  { label: 'desktop 1440', w: 1440, h: 900 },
  { label: 'notebook 1100', w: 1100, h: 800 },
  { label: 'tablet 900', w: 900, h: 760 },
  { label: 'phone 380', w: 380, h: 720 },
];

const ROUTES = [
  '/painel',
  '/projetos',
  '/funcionarios',
  '/ponto',
  '/regras',
  '/folha',
  '/folha/82202610-0002-4000-8000-000000000001',
  '/holerite/83202610-0002-4000-8000-000000039610',
  '/planilhas',
  '/conexao',
];

/** Copia do mapa do shell: rota fora do menu herda o acento do módulo pai. */
const MODULE_ALIAS = { holerite: 'folha' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let size = SIZES[0];
let railWanted = false;
let frame = null;

function mount() {
  if (document.getElementById('lab-stage')) return;
  const style = document.createElement('style');
  style.textContent = `
    #lab-stage{position:fixed;right:8px;bottom:8px;z-index:99999;background:#0f1714;color:#d9e7df;
      font:13px/1.4 system-ui;border:1px solid #33473c;border-radius:12px;padding:8px;
      display:flex;flex-direction:column;gap:8px;max-width:min(96vw,1500px);box-shadow:0 24px 60px -20px #000}
    #lab-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    #lab-bar button,#lab-bar select{font:inherit;background:#1d2c24;color:#d9e7df;border:1px solid #33473c;
      border-radius:8px;padding:4px 9px;cursor:pointer}
    #lab-bar button.on{background:#2c7a58;border-color:#2c7a58;color:#fff}
    #lab-frame{border:1px solid #33473c;border-radius:10px;background:#fff}
    #lab-out{margin:0;max-height:34vh;overflow:auto;font:11px/1.45 ui-monospace,monospace;white-space:pre-wrap;color:#9fb7ab}
    #lab-out b.ok{color:#7fd6a8}#lab-out b.bad{color:#ff9b8a}
  `;
  const stage = document.createElement('div');
  stage.id = 'lab-stage';
  stage.innerHTML = `<div id="lab-bar"></div><iframe id="lab-frame" title="app"></iframe><pre id="lab-out"></pre>`;
  document.head.append(style);
  document.body.append(stage);
  frame = stage.querySelector('#lab-frame');
  applySize();
}

function applySize() {
  frame.style.width = size.w + 'px';
  frame.style.height = size.h + 'px';
}

function paintBar() {
  const bar = document.getElementById('lab-bar');
  bar.innerHTML = '';
  const add = (html, onClick, on) => {
    const b = document.createElement('button');
    b.innerHTML = html;
    if (on) b.className = 'on';
    b.onclick = onClick;
    bar.append(b);
    return b;
  };
  for (const s of SIZES) add(s.label, () => setW(s.w).then(() => run(location.pathname)), s === size);
  add('rail', () => {
    railWanted = !railWanted;
    paintBar();
  }, railWanted);
  const all = add('auditar todas', () => runAll());
  all.style.background = '#2c4a3b';
  const status = document.createElement('span');
  status.id = 'lab-status';
  bar.append(status);
}

const out = () => document.getElementById('lab-out');

function load(route) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout em ' + route)), 15000);
    frame.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    frame.src = route;
  });
}

async function settle() {
  const doc = frame.contentDocument;
  for (let i = 0; i < 80; i++) {
    if (doc && doc.querySelector('.shell') && doc.querySelector('h1')) break;
    await sleep(50);
  }
  await sleep(260);
}

function rgbOf(text) {
  const m = /rgba?\(([^)]+)\)/.exec(text || '');
  if (!m) return null;
  const p = m[1].split(/[ ,/]+/).map(Number);
  return [p[0], p[1], p[2], p[3] ?? 1];
}

function stopsOf(text) {
  const src = String(text);
  const found = [];
  for (const m of src.matchAll(/#[0-9a-f]{6}/gi)) {
    found.push([parseInt(m[0].slice(1, 3), 16), parseInt(m[0].slice(3, 5), 16), parseInt(m[0].slice(5, 7), 16)]);
  }
  // gradiente computado vem como rgb(), não como hex: varrer os dois.
  for (const m of src.matchAll(/rgba?\(([^)]+)\)/g)) {
    const p = m[1].split(/[ ,/]+/).map(Number);
    if ((p[3] ?? 1) > 0) found.push([p[0], p[1], p[2]]);
  }
  return found;
}

function lum([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function ratio(fg, bg) {
  const a = lum(fg);
  const b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Fundo efetivo do elemento: compõe o rgba de cada ancestral e, quando só existe gradiente
 * (o caso da barra lateral), usa o tom mais escuro dele — a hipótese pior para o contraste.
 */
function bgOf(el) {
  let acc = null;
  let node = el;
  while (node && node.nodeType === 1) {
    const cs = getComputedStyle(node);
    const solid = rgbOf(cs.backgroundColor);
    if (solid && solid[3] > 0) {
      acc = acc === null ? [solid[0], solid[1], solid[2]] : mix(solid, acc);
      if (solid[3] >= 1) return acc;
    }
    const stops = stopsOf(cs.backgroundImage);
    if (stops.length) {
      const darkest = stops.reduce((a, b) => (lum(a) < lum(b) ? a : b));
      return acc === null ? darkest : mix([darkest[0], darkest[1], darkest[2], 1], acc);
    }
    node = node.parentElement;
  }
  return acc || [255, 255, 255];
}

function mix(fg, bg) {
  const a = fg[3];
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a));
}

function pathOf(el) {
  const parts = [];
  let node = el;
  while (node && node.nodeType === 1 && parts.length < 3) {
    const cls = node.className && typeof node.className === 'string' ? '.' + node.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    parts.unshift(node.tagName.toLowerCase() + cls);
    node = node.parentElement;
  }
  return parts.join(' > ');
}

function text(el) {
  return (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

function audit() {
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });

  const shell = doc.querySelector('.shell');
  const side = doc.querySelector('.side');
  const top = doc.querySelector('.top');
  const content = doc.querySelector('.content');
  // o shell recolhe para drawer em max-width:900px, então 900 já é o caso estreito
  const narrow = size.w <= 900;

  const over = doc.documentElement.scrollWidth - win.innerWidth;
  add('sem overflow horizontal', over <= 1, `scrollWidth ${doc.documentElement.scrollWidth} vs viewport ${win.innerWidth} (+${over})`);

  const r = side.getBoundingClientRect();
  if (narrow) {
    add('menu vira drawer', r.right <= 1 || side.classList.contains('open'), `side ${Math.round(r.width)}px aberto=${side.classList.contains('open')}`);
  } else {
    const expected = shell.classList.contains('rail') ? 76 : 264;
    const lateral = r.left <= 1 && Math.round(r.height) >= win.innerHeight - 4;
    add('menu lateral fixo', lateral && Math.abs(r.width - expected) <= 2, `largura ${Math.round(r.width)}px (esperado ${expected}) altura ${Math.round(r.height)}`);
  }

  const cr = content.getBoundingClientRect();
  add('conteúdo abaixo da topbar', cr.top >= top.getBoundingClientRect().bottom - 1, `content.top ${Math.round(cr.top)}`);
  add('largura útil do conteúdo', cr.width >= (narrow ? size.w - 40 : size.w - 300), `content.width ${Math.round(cr.width)}`);

  const h1 = doc.querySelectorAll('h1');
  add('um título por tela', h1.length === 1, `${h1.length} h1: ` + [...h1].map(text).join(' | '));

  const clipped = [];
  for (const el of doc.querySelectorAll('h1, h2, .btn, .badge, .stat-value, .stat-label, th, td, .nav-label, .hint')) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || el.classList.contains('sr-only')) continue;
    if (el.scrollWidth > el.clientWidth + 3 && getComputedStyle(el).overflowX !== 'auto' && !el.classList.contains('truncate')) {
      clipped.push(pathOf(el) + ' "' + text(el) + '"');
    }
  }
  add('sem texto cortado', clipped.length === 0, clipped.slice(0, 4).join(' | '));

  const small = [];
  for (const el of doc.querySelectorAll('button, a.btn, .chip, .tab')) {
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (b.height < 29 || b.width < 26) small.push(pathOf(el) + ' "' + text(el) + '" ' + Math.round(b.width) + 'x' + Math.round(b.height));
  }
  add('alvos ≥ 29px', small.length === 0, small.slice(0, 5).join(' | '));

  const loose = [];
  for (const t of doc.querySelectorAll('table.table')) {
    const wrap = t.closest('.table-wrap, .scroll-x, .scroll-y');
    const host = wrap || t.parentElement;
    const wide = t.scrollWidth > host.clientWidth + 2;
    const scrolls = ['auto', 'scroll'].includes(getComputedStyle(host).overflowX);
    if (wide && !scrolls) loose.push(pathOf(t.parentElement) + ' ' + t.scrollWidth + '>' + host.clientWidth);
  }
  add('tabela larga com scroll', loose.length === 0, loose.slice(0, 4).join(' | '));

  const tall = [];
  for (const tr of doc.querySelectorAll('.table tbody tr')) {
    const h = tr.getBoundingClientRect().height;
    const roomy = tr.closest('table').classList.contains('table--roomy');
    if (h > (roomy ? 96 : 76)) tall.push(pathOf(tr.parentElement) + ' ' + Math.round(h) + 'px "' + text(tr) + '"');
  }
  add('altura de linha dentro da densidade', tall.length === 0, tall.slice(0, 4).join(' | '));

  const pairs = [
    ['corpo', doc.body],
    ['muted', doc.querySelector('.muted')],
    ['hint', doc.querySelector('.hint')],
    ['th', doc.querySelector('.table thead th')],
    ['btn', doc.querySelector('.btn:not(.btn-primary)')],
    ['badge', doc.querySelector('.badge')],
    ['nav-link', doc.querySelector('.nav-link')],
    ['nav ativo', doc.querySelector('.nav-link.active')],
    ['stat-value', doc.querySelector('.stat-value')],
    ['h1', doc.querySelector('h1')],
  ];
  const weak = [];
  for (const [label, el] of pairs) {
    if (!el) continue;
    const cs = getComputedStyle(el);
    const fg = rgbOf(cs.color);
    if (!fg) continue;
    const bg = bgOf(el);
    const value = ratio(fg, bg);
    const need = parseFloat(cs.fontSize) >= 18.66 ? 3 : 4.5;
    if (value < need) weak.push(`${label} ${value.toFixed(2)}:1 (precisa ${need}) ${cs.color} sobre rgb(${bg.join(',')})`);
  }
  add('contraste AA', weak.length === 0, weak.slice(0, 6).join(' | '));

  const accent = getComputedStyle(shell).getPropertyValue('--accent').trim();
  const contentAccent = getComputedStyle(content).getPropertyValue('--accent').trim();
  const segment = win.location.pathname.split('/')[1] || 'painel';
  const wanted = MODULE_ALIAS[segment] ?? segment;
  add('módulo bate com a rota', shell.dataset.module === wanted, `data-module=${shell.dataset.module}, rota esperava ${wanted}`);
  add('acento por módulo', /^#[0-9a-f]{6}$/i.test(accent) && accent === contentAccent, `accent=${accent} conteúdo=${contentAccent}`);

  // o "≥ 29px" ignora elementos colapsados de propósito; aqui o alvo é justamente não sumir
  const fold = doc.querySelector('.fold');
  const fr = fold.getBoundingClientRect();
  const collapsed = shell.classList.contains('rail');
  add('recolher/expandir acessível', fr.width >= 26 && fr.height >= 26, `fold ${Math.round(fr.width)}x${Math.round(fr.height)} em modo ${collapsed ? 'rail' : 'cheio'}`);

  return { route: win.location.pathname, size: size.label, rail: shell.classList.contains('rail'), checks, pass: checks.every((c) => c.ok) };
}

function print(report) {
  const bad = report.checks.filter((c) => !c.ok);
  const line = report.checks
    .map((c) => `<b class="${c.ok ? 'ok' : 'bad'}">${c.ok ? 'ok' : 'FALHA'} ${c.name}</b>${c.detail && !c.ok ? `\n     ${c.detail}` : ''}`)
    .join('\n');
  out().innerHTML += `\n<b>${report.route} @ ${report.size}${report.rail ? ' [rail]' : ''} — ${bad.length ? bad.length + ' falha(s)' : 'limpo'}</b>\n${line}\n`;
  out().scrollTop = out().scrollHeight;
  document.getElementById('lab-status').textContent = (report.pass ? '✓ ' : '✗ ') + report.route;
}

async function run(route) {
  await load(route);
  await settle();
  if (railWanted && size.w >= 1100) {
    const fold = frame.contentDocument.querySelector('.fold');
    if (fold && !frame.contentDocument.querySelector('.shell').classList.contains('rail')) {
      fold.click();
      await sleep(140);
    }
  }
  const report = audit();
  print(report);
  return report;
}

async function runAll() {
  out().innerHTML = '';
  const store = { done: false, rows: [] };
  window.__labResults = store;
  for (const s of SIZES) {
    await setW(s.w);
    for (const rail of s.w >= 1100 ? [false, true] : [false]) {
      railWanted = rail;
      frame.contentWindow.localStorage.setItem('olerite.nav.rail', rail ? '1' : '0');
      for (const route of ROUTES) {
        const rep = await run(route);
        store.rows.push({
          t: rep.route + '@' + s.w + (rail ? '[rail]' : ''),
          fails: rep.checks.filter((c) => !c.ok).map((c) => c.name + ': ' + c.detail),
        });
      }
    }
  }
  railWanted = false;
  frame.contentWindow.localStorage.setItem('olerite.nav.rail', '0');
  store.done = true;
  out().innerHTML += `\n<b>${store.rows.length} combinações, ${store.rows.filter((r) => r.fails.length).length} com falha</b>\n`;
  return store;
}

async function setW(w) {
  size = SIZES.find((s) => s.w === w) || { label: w + 'px', w, h: 800 };
  paintBar();
  applySize();
  await sleep(140);
}

mount();
paintBar();
await load('/painel');
await settle();

window.lab = { setW, go: run, audit, runAll, routes: ROUTES, sizes: SIZES, frame };
