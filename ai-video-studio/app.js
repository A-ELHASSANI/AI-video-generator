/* =====================================================================
   Vyra Studio — interactions (onglets, sliders, multi-shot, player, timeline)
   ===================================================================== */
const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const themeKey = 'vyra-studio-theme';
const themeToggle = $('#theme-toggle');
function setTheme(theme) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = theme;
  themeToggle.setAttribute('aria-pressed', String(light));
  themeToggle.title = light ? 'Switch to dark mode' : 'Switch to light mode';
  $('use', themeToggle).setAttribute('href', light ? '#i-moon' : '#i-sun');
}
try {
  setTheme(localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark');
} catch (err) {
  if (err.name !== 'SecurityError') throw err;
  console.warn('Theme preference storage is unavailable.', err);
}
themeToggle.onclick = () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  setTheme(theme);
  try {
    localStorage.setItem(themeKey, theme);
  } catch (err) {
    if (!['SecurityError', 'QuotaExceededError'].includes(err.name)) throw err;
    toast('Theme changed for this visit only.', 'info');
  }
};

/* ---------- État global ---------- */
const state = {
  dur: 4,        // durée de la vidéo (s)
  t: 0,          // temps courant
  playing: false,
  pps: 160,      // pixels par seconde (timeline)
  zoomIdx: 2,
  shot: 0,       // shot courant (0..2)
  hues: [0, 55, -35],
  gen: false,    // génération en cours
  clips: [],
  generationParams: {
    prompt: '', startFrameUrl: null, endFrameUrl: null, duration: 4,
    aspectRatio: '16:9', resolution: '720p', genre: 'None', movement: 'None',
  },
};
const { generationParams } = state;
const promptEl = $('#prompt');
promptEl.oninput = () => { generationParams.prompt = promptEl.value; };
promptEl.oninput();
const ZOOM_STEPS = [[40, '25%'], [80, '50%'], [160, '100%'], [320, '200%'], [640, '400%']];

/* 00:4.0 */
const fmt = t => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1)}`;
};

/* ---------- Toasts ---------- */
const toasts = $('#toasts');
function toast(msg, icon = 'check') {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<svg class="ic"><use href="#i-${icon}"/></svg><span></span>`;
  el.lastElementChild.textContent = msg;
  toasts.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 2600);
}

/* ---------- Historique (undo / redo) ---------- */
const undoStack = [], redoStack = [];
const tlUndo = $('#tl-undo'), tlRedo = $('#tl-redo');
function histBtns() { tlUndo.disabled = !undoStack.length; tlRedo.disabled = !redoStack.length; }
function pushH(label, undo, redo) {
  undoStack.push({ label, undo, redo });
  redoStack.length = 0;
  histBtns();
}
tlUndo.onclick = () => {
  const a = undoStack.pop(); if (!a) return;
  a.undo(); redoStack.push(a); histBtns();
  toast(`Undo — ${a.label}`, 'undo');
};
tlRedo.onclick = () => {
  const a = redoStack.pop(); if (!a) return;
  a.redo(); undoStack.push(a); histBtns();
  toast(`Redo — ${a.label}`, 'redo');
};

/* ---------- Dropdowns génériques ---------- */
document.addEventListener('click', e => {
  const dd = e.target.closest('[data-dd]');
  $$('.dd.open').forEach(d => { if (d !== dd) d.classList.remove('open'); });
  const item = e.target.closest('.dd-item');
  if (e.target.closest('.notif')) { if (dd) dd.classList.remove('open'); return; }
  if (!dd) return;
  if (item) selectItem(dd, item);
  else if (e.target.closest('.dd-btn')) dd.classList.toggle('open');
});
const paramByDropdown = { 'dd-dur': 'duration', 'dd-ratio': 'aspectRatio', 'dd-res': 'resolution', 'dd-genre': 'genre', 'dd-move': 'movement' };
function syncOption(dd, val) {
  const key = paramByDropdown[dd.id];
  if (!key) return;
  generationParams[key] = key === 'duration' ? parseInt(val, 10) : val;
  if (key === 'duration') {
    $$('.ramp-scale span')[1].textContent = generationParams.duration / 2 + 's';
    $('#ramp-scale-end').textContent = generationParams.duration + 's';
    if (!state.clips.length) setDur(generationParams.duration);
  }
}
function selectItem(dd, item) {
  const val = item.dataset.val ?? item.textContent.trim();
  const labelEl = dd.querySelector('.dd-value');
  const old = labelEl ? labelEl.textContent : null;

  if (val === 'Create workspace') { dd.classList.remove('open'); toast('Create workspace — demo', 'plus'); return; }

  $$('.dd-item', dd).forEach(i => i.classList.toggle('active', i === item));
  if (labelEl) labelEl.textContent = val;
  dd.classList.remove('open');

  syncOption(dd, val);
  if (dd.id === 'dd-ws') toast(`Switched to ${val}`);

  if (dd.hasAttribute('data-history') && old && old !== val) {
    const restore = v => {
      if (labelEl) labelEl.textContent = v;
      const it = $$('.dd-item', dd).find(i => i.dataset.val === v);
      if (it) $$('.dd-item', dd).forEach(x => x.classList.toggle('active', x === it));
      syncOption(dd, v);
    };
    pushH(`${old} → ${val}`, () => restore(old), () => restore(val));
  }
}

/* ---------- Onglets ---------- */
$$('#editor-tabs .tab').forEach(t => t.onclick = () => {
  $$('#editor-tabs .tab').forEach(x => x.classList.toggle('active', x === t));
});

const refsGrid = $('#refs-grid'), viewport = $('#viewport');
function setStageView(name) {
  $$('.stage-tab').forEach(x => x.classList.toggle('active', x.dataset.stab === name));
  refsGrid.hidden = name !== 'refs';
  viewport.style.display = name === 'refs' ? 'none' : 'flex';
}
$$('.stage-tab').forEach(t => t.onclick = () => setStageView(t.dataset.stab));

/* ---------- Multi-shot ---------- */
const msBtn = $('#ms-toggle'), msPanel = $('#ms-panel');
function setMultiShot(on, silent) {
  msBtn.classList.toggle('on', on);
  msBtn.setAttribute('aria-checked', String(on));
  msPanel.classList.toggle('off', !on);
  if (!silent) pushH(`Multi-shot ${on ? 'on' : 'off'}`, () => setMultiShot(!on, true), () => setMultiShot(on, true));
}
msBtn.onclick = () => setMultiShot(!msBtn.classList.contains('on'));

const shotsEl = $('#shots');
shotsEl.addEventListener('click', e => {
  const s = e.target.closest('.shot'); if (!s) return;
  $$('.shot', shotsEl).forEach(x => x.classList.toggle('active', x === s));
});
function addShot() {
  const n = $$('.shot', shotsEl).length + 1;
  const el = document.createElement('div');
  el.className = 'shot';
  el.innerHTML = `<div class="shot-thumb t${n % 8 || 8}"></div><span class="chip">${n}</span><span class="shot-dur">1.3s</span>`;
  shotsEl.insertBefore(el, $('#shot-add'));
  $$('.shot', shotsEl).forEach(x => x.classList.toggle('active', x === el));
  pushH(`Shot ${n} added`, () => el.remove(), () => shotsEl.insertBefore(el, $('#shot-add')));
}
$('#shot-add').onclick = addShot;

/* ---------- Boutons éditeur ---------- */
$('#btn-addmedia').onclick = () => toast('Add media — demo', 'image');
$('#btn-references').onclick = () => setStageView('refs');

/* ---------- Sliders génériques ---------- */
function bindRange(el, cb) {
  if (!el) return () => {};
  const min = +el.min || 0, max = +el.max || 100;
  const upd = () => {
    const v = +el.value;
    el.style.setProperty('--fill', ((v - min) / (max - min) * 100) + '%');
    if (cb) cb(v);
  };
  el.addEventListener('input', upd);
  upd();
  return upd;
}
function setRange(el, v, upd) { el.value = v; upd(); }

/* ---------- Vue (focal / pan / tilt / flip) ---------- */
const sceneWrap = $('#scene-wrap'), sceneEl = $('#scene');
const view = { focal: 35, pan: 0, tilt: 0 };
function applyView() {
  const scale = 0.82 + view.focal / 85 * 0.5;
  sceneWrap.style.transform = `translate(${view.pan * .5}px, ${view.tilt * .45}px) scale(${scale})`;
}
const updFocal = bindRange($('#slider-focal'), v => { view.focal = v; $('#focal-out').textContent = v + 'mm'; applyView(); });
const updPan = bindRange($('#slider-pan'), v => { view.pan = v; applyView(); });
const updTilt = bindRange($('#slider-tilt'), v => { view.tilt = v; applyView(); });

$('#btn-flip').onclick = () => sceneEl.classList.toggle('flipped');
$('#btn-camera').onclick = () => toast('Camera settings — demo', 'camera');
$('#btn-view-reset').onclick = () => {
  setRange($('#slider-focal'), 35, updFocal);
  setRange($('#slider-pan'), 0, updPan);
  setRange($('#slider-tilt'), 0, updTilt);
  sceneEl.classList.remove('flipped');
  toast('View reset', 'refresh');
};

/* ---------- Référence (blend) ---------- */
const refBlend = $('#ref-blend');
bindRange($('#slider-pos'), v => refBlend.style.backgroundPositionX = v + '%');
bindRange($('#slider-int'), v => refBlend.style.opacity = (v / 100 * 0.7).toFixed(2));
$('#ref-cam').onclick = e => {
  e.stopPropagation();
  refBlend.classList.toggle('off');
  $('#ref-thumb').classList.toggle('off');
};

/* ---------- Speedramp ---------- */
let midY = 32;
const rampMid = $('#ramp-mid');
function drawRamp() { $('#ramp-curve').setAttribute('d', `M8 32 L128 ${midY} L252 32`); }
function rampLabel() { $('#ramp-label').textContent = Math.abs(midY - 32) <= 2 ? 'Linear' : 'Custom'; }
rampMid.addEventListener('pointerdown', e => {
  e.preventDefault();
  rampMid.setPointerCapture(e.pointerId);
  const move = ev => {
    const r = $('#ramp-canvas').getBoundingClientRect();
    midY = clamp((ev.clientY - r.top) / r.height * 64, 8, 56);
    rampMid.style.top = (midY / 64 * 100) + '%';
    drawRamp(); rampLabel();
  };
  const up = () => { rampMid.removeEventListener('pointermove', move); rampMid.removeEventListener('pointerup', up); };
  rampMid.addEventListener('pointermove', move);
  rampMid.addEventListener('pointerup', up);
});
$('#ramp-reset').onclick = () => { midY = 32; rampMid.style.top = '50%'; drawRamp(); rampLabel(); };

/* ---------- Lecture de la timeline ---------- */
let raf = null, last = 0;
let currentClip = null;
function renderTime() {
  const t = state.t, d = state.dur;
  $('#t-cur').textContent = fmt(t);
  $('#tl-t-cur').textContent = fmt(t);
  $('#tl-corner-t').textContent = fmt(t);
  $('#pbar').style.width = (t / d * 100) + '%';
  $('#playhead').style.left = (t * state.pps) + 'px';
  $('#wave-prog').style.width = (t / d * 100) + '%';
}
function setPlaying(on) {
  state.playing = on;
  if (!on) { cancelAnimationFrame(raf); currentClip?.video.pause(); }
  [$('#btn-play'), $('#tl-play')].forEach(b => b.classList.toggle('playing', on));
  renderTime();
}
function tick(now) {
  if (!state.playing) return;
  state.t = Math.min(state.dur, state.t + (now - last) / 1000);
  last = now;
  renderTime();
  if (state.t >= state.dur) { setPlaying(false); return; }
  raf = requestAnimationFrame(tick);
}
function togglePlay() {
  if (state.gen) return;
  if (state.playing) { setPlaying(false); return; }
  if (state.t >= state.dur - 0.001) seek(0);
  setPlaying(true);
  if (currentClip) { playClip(currentClip); return; }
  last = performance.now();
  raf = requestAnimationFrame(tick);
}
$('#btn-play').onclick = togglePlay;
$('#tl-play').onclick = togglePlay;

function applyShot() {
  const hue = state.hues[state.shot];
  sceneEl.style.filter = `hue-rotate(${hue}deg) brightness(${1 + state.shot * 0.04})`;
  $('#film-thumbs').style.filter = `hue-rotate(${hue}deg)`;
}
function shiftShot(dir) {
  if (currentClip) {
    const index = state.clips.indexOf(currentClip);
    setPlaying(false);
    seek(state.clips[(index + dir + state.clips.length) % state.clips.length].start);
    return;
  }
  state.shot = (state.shot + dir + 3) % 3;
  state.t = 0; setPlaying(false); applyShot(); renderTime();
}
$('#btn-prev').onclick = () => shiftShot(-1);
$('#btn-next').onclick = () => shiftShot(1);

function playClip(clip) {
  clip.video.play().catch(err => {
    if (clip !== currentClip || err.name === 'AbortError') return;
    setPlaying(false);
    toast('Lecture impossible dans ce navigateur.', 'info');
  });
}
function seek(t) {
  state.t = clamp(t, 0, state.dur);
  const clip = state.clips.findLast(c => c.start <= state.t);
  if (clip) {
    if (clip !== currentClip) {
      currentClip?.video.pause();
      currentClip?.video.remove();
      currentClip = clip;
      sceneEl.append(clip.video);
    }
    clip.video.currentTime = clamp(state.t - clip.start, 0, clip.duration);
    if (state.playing && clip.video.paused) playClip(clip);
  }
  renderTime();
}

function appendClip(video, id) {
  const previous = state.clips.at(-1);
  const start = previous ? previous.start + previous.duration : 0;
  const duration = video.duration;
  const name = `Clip ${state.clips.length + 1}`;
  const button = document.createElement('button');
  button.className = 'clip shot-clip';
  button.innerHTML = '<span class="shot-badge"></span><span class="shot-dur"></span>';
  button.firstElementChild.textContent = name;
  button.lastElementChild.textContent = duration.toFixed(2) + 's';
  button.setAttribute('aria-label', `${name}, ${duration.toFixed(2)} secondes`);
  // Le pointeur utilise le scrub de la timeline ; Entrée/Espace sélectionne le début.
  button.onclick = e => { if (!e.detail) seek(start); };
  const clip = { start, duration, video, button, id };
  video.ontimeupdate = () => {
    if (currentClip === clip) { state.t = start + video.currentTime; renderTime(); }
  };
  video.onended = () => {
    if (currentClip !== clip) return;
    const next = state.clips[state.clips.indexOf(clip) + 1];
    if (next && state.playing) seek(next.start);
    else setPlaying(false);
  };
  video.onerror = () => {
    if (currentClip === clip) { setPlaying(false); toast('La vidéo ne peut plus être lue.', 'info'); }
  };
  setPlaying(false);
  state.clips.push(clip);
  $('#clip-audio').hidden = true;
  $('#tl-headers .row-audio .tl-head-meta').textContent = 'Video';
  $('#scene-one-clips').append(button);
  $('#scene > svg').setAttribute('hidden', '');
  sceneEl.style.filter = 'none';
  $('#film-thumbs').style.filter = 'none';
  setDur(start + duration);
  seek(start);
}

/* ---------- Timeline : layout / zoom / règle / miniatures ---------- */
const waveRects = (() => {
  let rects = '';
  for (let i = 0; i < 64; i++) {
    const x = i * 7.5;
    const h = 8 + Math.round((Math.sin(i * 0.7) * 0.5 + 0.5) * 14 + (i % 7 === 0 ? 5 : 0));
    rects += `<rect x="${x}" y="${(32 - h) / 2}" width="3.4" height="${h}" rx="1.5"/>`;
  }
  return rects;
})();
$('#wave').innerHTML = waveRects;
$('#wave2').innerHTML = waveRects;

function buildRuler() {
  const r = $('#tl-ruler');
  r.innerHTML = '';
  const step = state.pps >= 160 ? 0.5 : 1;
  for (let s = 0; s <= state.dur + 1e-9; s += step) {
    const major = Math.abs(s - Math.round(s)) < 1e-9;
    const tick = document.createElement('div');
    tick.className = 'tick' + (major ? ' major' : '');
    tick.style.left = (s * state.pps) + 'px';
    r.appendChild(tick);
    if (major && s < state.dur) {
      const lb = document.createElement('span');
      lb.className = 'tick-lb';
      lb.style.left = (s * state.pps) + 'px';
      lb.textContent = Math.round(s) + 's';
      r.appendChild(lb);
    }
  }
}
function buildThumbs() {
  const n = Math.max(6, Math.round(state.dur * 2));
  $('#film-thumbs').innerHTML =
    Array.from({ length: n }, (_, i) => `<div class="thumb t${i % 8 + 1}"></div>`).join('');
}
function layout() {
  const w = state.dur * state.pps;
  $('#tl-inner').style.width = (w + 140) + 'px';
  $$('[data-dur]').forEach(el => el.style.width = w + 'px');
  state.clips.forEach(c => c.button.style.width = (c.duration * state.pps) + 'px');
  $('#wave2').style.width = w + 'px';
  buildRuler(); buildThumbs(); renderTime();
}
function setDur(v) {
  state.dur = v;
  state.t = Math.min(state.t, v);
  $('#t-total').textContent = fmt(v);
  $('#tl-total').textContent = fmt(v);
  $$('[data-dur-text]').forEach(el => el.textContent = (el.dataset.durText === 's1' ? v.toFixed(1) : Number(v.toFixed(2))) + 's');
  layout();
}
function setZoom(i) {
  state.zoomIdx = clamp(i, 0, ZOOM_STEPS.length - 1);
  state.pps = ZOOM_STEPS[state.zoomIdx][0];
  $('#tl-zoom').textContent = ZOOM_STEPS[state.zoomIdx][1];
  layout();
}
$('#tl-zoomin').onclick = () => setZoom(state.zoomIdx + 1);
$('#tl-zoomout').onclick = () => setZoom(state.zoomIdx - 1);

/* ---------- Scrub (clic + drag sur la timeline) ---------- */
const tlWrap = $('#tl-lanes-wrap'), tlInner = $('#tl-inner');
let scrubbing = false;
const seekX = e => seek((e.clientX - tlInner.getBoundingClientRect().left) / state.pps);
tlWrap.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  scrubbing = true;
  try { tlWrap.setPointerCapture(e.pointerId); } catch {}
  seekX(e);
});
tlWrap.addEventListener('pointermove', e => { if (scrubbing) seekX(e); });
['pointerup', 'pointercancel'].forEach(ev => tlWrap.addEventListener(ev, () => scrubbing = false));
tlWrap.addEventListener('scroll', () => { $('#tl-headers').scrollTop = tlWrap.scrollTop; });

/* ---------- Ajout de scène / piste ---------- */
let sceneCount = 1;
$('#tl-add').onclick = () => {
  sceneCount++;
  const n = sceneCount;
  const h1 = document.createElement('div');
  h1.className = 'tl-h row-audio';
  h1.innerHTML = `<svg class="ic"><use href="#i-clapper"/></svg><span>Scene ${n}</span><span class="tl-head-meta">Audio</span>`;
  const h2 = document.createElement('div');
  h2.className = 'tl-h row-shot';
  h2.innerHTML = `<svg class="ic"><use href="#i-film"/></svg><span>Shot ${n}</span><span class="tl-head-meta">Linear</span>`;
  const l1 = document.createElement('div');
  l1.className = 'tl-lane row-audio';
  l1.innerHTML = `<div class="clip audio-clip" data-dur="${state.dur}"><svg class="ic wave-ic"><use href="#i-music"/></svg><div class="wave"><svg viewBox="0 0 480 32" preserveAspectRatio="none">${waveRects}</svg></div><span class="clip-dur" data-dur-text="s1">${state.dur.toFixed(1)}s</span></div>`;
  const l2 = document.createElement('div');
  l2.className = 'tl-lane row-shot';
  l2.innerHTML = `<div class="clip shot-clip" data-dur="${state.dur}"><span class="shot-thumb"></span><span class="shot-badge">Linear</span><span class="shot-dur" data-dur-text="s">${state.dur}s</span></div>`;
  $('#tl-headers').append(h1, h2);
  tlInner.append(l1, l2);
  layout();
  const undo = () => { [h1, h2, l1, l2].forEach(x => x.remove()); layout(); };
  const redo = () => { $('#tl-headers').append(h1, h2); tlInner.append(l1, l2); layout(); };
  pushH(`Scene ${n} added`, undo, redo);
  toast(`Scene ${n} added`, 'plus');
};

/* ---------- Projects ---------- */
const list = $('#project-list');
const defaults = { ...generationParams };
const drafts = new Map();
let director = { idea: '', template: 0, scenes: [] };
let projectBusy = false;
function projectRow(name, meta, id) {
  const li = el('li', 'project');
  li.dataset.name = name;
  if (id) li.dataset.id = id;
  li.append(el('span', 'project-dot'), el('span', 'project-name', name), el('span', 'project-meta', meta));
  list.prepend(li);
  return li;
}
function uniqueName(base) {
  let name = base, n = 2;
  while (projectNames().includes(name)) name = `${base} ${n++}`;
  return name;
}
async function loadProjects() {
  try {
    const projects = await api('projects');
    for (const p of projects.reverse()) {
      if ($$('.project', list).some(row => row.dataset.id === p.id)) continue;
      const li = projectRow(uniqueName(p.name), `${p.count} clips`, p.id);
      li.dataset.savedName = p.name;
    }
    if (curView === 'projects') renderProjects();
  } catch (err) { toast(errorText(err), 'info'); }
}
function snapshot() {
  const { startFrameUrl, endFrameUrl, ...params } = generationParams;
  return { params, director, clips: state.clips.map(c => c.id) };
}
function canSwitch() {
  if (!projectBusy && !state.gen && !uploads.size) return true;
  toast('Wait for the current operation to finish.', 'info');
  return false;
}
function activate(li, project, videos) {
  const params = { ...defaults, ...project.params };
  const options = Object.entries(paramByDropdown).map(([id, key]) => {
    const dd = $(`#${id}`);
    const value = key === 'duration' ? `${params[key]}s` : params[key];
    const item = $$('.dd-item', dd).find(b => b.dataset.val === value);
    if (!item) throw new Error(`Unsupported project setting: ${key}`);
    return [dd, item];
  });
  const previous = $('.project.active', list);
  if (previous) drafts.set(previous, { project: snapshot(), videos: state.clips.map(c => c.video) });
  setPlaying(false);
  currentClip?.video.remove();
  currentClip = null;
  for (const clip of state.clips) clip.button.remove();
  state.clips = [];
  state.t = 0;
  $('#clip-audio').hidden = false;
  $('#tl-headers .row-audio .tl-head-meta').textContent = 'Audio';
  $('#scene > svg').removeAttribute('hidden');
  setStageView('create');
  applyShot();
  for (const thumb of $$('.frame-thumb[role="button"]')) thumb.click();
  promptEl.value = params.prompt;
  promptEl.oninput();
  for (const [dd, item] of options) selectItem(dd, item);
  undoStack.length = redoStack.length = 0;
  histBtns();
  director = project.director;
  videos.forEach((video, i) => appendClip(video, project.clips[i]));
  seek(0);
  $$('.project', list).forEach(x => x.classList.toggle('active', x === li));
  $('#topbar-project').textContent = li.dataset.name;
  $('#gen-info').textContent = 'Seedance 2.0 · Facturation selon votre compte fal.ai';
}
function newProject(name = 'Untitled project') {
  if (!canSwitch()) return false;
  const li = projectRow(uniqueName(name), 'Draft');
  activate(li, { director: { idea: '', template: 0, scenes: [] }, clips: [] }, []);
  go('studio');
  return true;
}
async function saveProject() {
  if (!canSwitch()) return;
  const li = $('.project.active', list);
  const suggested = li.dataset.name === 'New draft' ? uniqueName('Untitled project') : li.dataset.name;
  const name = li.dataset.savedName ?? window.prompt('Project name', suggested)?.trim();
  if (name == null) return;
  if (!name || name.length > 80) return toast('Choose a name of 1 to 80 characters.', 'info');
  if (!li.dataset.id && $$('.project', list).some(row => row !== li && row.dataset.name === name))
    return toast('Choose a different project name.', 'info');
  const id = li.dataset.id || crypto.randomUUID();
  projectBusy = true;
  const button = $('#save-project');
  button.textContent = 'Saving…';
  try {
    const project = snapshot();
    await api(`projects/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...project, name }) });
    if (!li.dataset.id) {
      li.dataset.id = id;
      li.dataset.savedName = li.dataset.name = name;
      $('.project-name', li).textContent = $('#topbar-project').textContent = name;
    }
    $('.project-meta', li).textContent = `${project.clips.length} clips`;
    if (curView === 'director') $('#section-body h2').textContent = `Storyboard · ${li.dataset.name}`;
    if (curView === 'projects') renderProjects();
    toast('Project saved on this computer');
  } catch (err) { toast(errorText(err), 'info'); }
  finally { projectBusy = false; button.textContent = 'Save project'; }
}
$('#save-project').onclick = saveProject;
$('#export-video').onclick = async e => {
  if (!canSwitch()) return;
  if (!state.clips.length) return toast('Generate a clip before exporting.', 'info');
  const button = e.currentTarget;
  button.disabled = true;
  const label = button.lastChild;
  label.textContent = 'Exporting…';
  const name = $('#topbar-project').textContent;
  try {
    const res = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clips: snapshot().clips }) });
    if (res.headers.get('content-type')?.includes('application/json')) throw new Error((await res.json()).error);
    if (!res.ok || !res.headers.get('content-type')?.includes('video/mp4')) throw new Error('MP4 export failed. Check the local server.');
    const a = el('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = `${name}.mp4`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (err) { toast(errorText(err), 'info'); }
  finally { button.disabled = false; label.textContent = 'Export MP4'; }
};
list.addEventListener('click', e => {
  const li = e.target.closest('.project'); if (!li) return;
  openProject(li.dataset.name);
});
$('#project-search').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  $$('.project', list).forEach(li => li.style.display = li.dataset.name.toLowerCase().includes(q) ? '' : 'none');
});
$('#btn-add-project').onclick = () => newProject();

/* ---------- Recherche topbar ---------- */
$('#topbar-search-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.value.trim()) {
    searchSeed = e.target.value.trim();
    e.target.value = '';
    go('search');
  }
});

/* ---------- Pages (Projects, Assets, Chat, Upgrade) ---------- */
const VIEWS = {
  home: '#page-home',
  studio: '#content', projects: '#page-projects', directory: '#page-directory',
  chat: '#page-chat', upgrade: '#page-upgrade',
};
const SECTION_NAMES = ['director', 'search', 'image', 'edit', 'upscale', 'audio', 'film', 'community', 'tools', 'apps', 'more'];
for (const n of SECTION_NAMES) VIEWS[n] = '#page-section';
let curView = 'studio';
const SVG_NS = 'http://www.w3.org/2000/svg';
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function svgIcon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `ic ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
const motionButton = $('#home-motion');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function pausePreview(paused) {
  $('.home-shot').classList.toggle('paused', paused);
  motionButton.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  motionButton.replaceChildren(svgIcon(paused ? 'play' : 'pause'));
}
pausePreview(reducedMotion.matches);
reducedMotion.addEventListener('change', e => pausePreview(e.matches));
motionButton.onclick = () => pausePreview(!$('.home-shot').classList.contains('paused'));

function route() {
  const name = location.hash.replace(/^#\/?/, '') || 'home';
  curView = Object.hasOwn(VIEWS, name) ? name : 'studio';
  $('#app').hidden = curView === 'home';
  if (curView !== 'studio') setPlaying(false);
  stopTimers();
  for (const sel of new Set(Object.values(VIEWS))) $(sel).hidden = sel !== VIEWS[curView];
  for (const b of $$('.rail-btn[data-view]')) {
    const on = b.dataset.view === curView;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (SECTION_NAMES.includes(curView)) renderSection(curView);
  else ({ projects: renderProjects, directory: renderDirectory, chat: renderChat })[curView]?.();
}
function go(name) {
  location.hash = `#/${name}`;
  route();
  $(`${VIEWS[name]} h1`)?.focus();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (b) go(b.dataset.view);
});
window.addEventListener('hashchange', () => {
  if (location.hash.replace(/^#\/?/, '') !== curView) route();
});

async function openProject(name) {
  const li = $$('.project', list).find(row => row.dataset.name === name);
  if (!li) return toast('Project unavailable.', 'info');
  if (li.classList.contains('active')) return go('studio');
  if (!canSwitch()) return;
  projectBusy = true;
  $('#app').inert = true;
  try {
    let draft = drafts.get(li);
    if (!draft && li.dataset.id) {
      const project = await api(`projects/${li.dataset.id}`, { signal: AbortSignal.timeout(15000) });
      const signal = AbortSignal.timeout(60000);
      const videos = await Promise.all(project.clips.map(id => loadVideo(`/api/clips/${id}`, signal)));
      draft = { project, videos };
    }
    if (draft) activate(li, draft.project, draft.videos);
    else activate(li, { director: { idea: '', template: 0, scenes: [] }, clips: [] }, []);
    go('studio');
  } catch (err) { toast(errorText(err), 'info'); }
  finally { projectBusy = false; $('#app').inert = false; }
}

/* Projects page */
function renderProjects() {
  $('#project-grid').replaceChildren(...$$('.project', list).map(li => {
    const card = el('button', 'project-card');
    card.type = 'button';
    card.dataset.name = li.dataset.name;
    card.classList.toggle('active', li.classList.contains('active'));
    card.style.setProperty('--c', getComputedStyle($('.project-dot', li)).backgroundColor);
    const thumb = el('span', 'project-thumb');
    thumb.append(svgIcon('film'));
    if (li.classList.contains('active')) thumb.append(el('span', 'card-tag', 'Current'));
    const info = el('span', 'project-info');
    info.append(el('span', 'project-card-name', li.dataset.name), el('span', 'project-card-meta', $('.project-meta', li).textContent));
    card.append(thumb, info);
    return card;
  }));
}
$('#project-grid').addEventListener('click', e => {
  const card = e.target.closest('.project-card');
  if (card) openProject(card.dataset.name);
});
$('#page-new-project').onclick = () => { $('#btn-add-project').click(); renderProjects(); };

/* Assets (directory) page: sample content, like the project list */
const asset = (name, type, size, t, dur) => ({ name, type, size, t, dur });
const ASSETS = {
  __proto__: null,
  'Neon Night Drive': [
    asset('night-drive-wide.mp4', 'video', '18.2 MB', 2, '4.0s'),
    asset('rain-reflections.mp4', 'video', '12.7 MB', 5, '4.0s'),
    asset('dashboard-closeup.png', 'image', '3.1 MB', 4),
    asset('synthwave-loop.mp3', 'audio', '5.4 MB', 1, '0:32'),
  ],
  'Desert Dawn': [
    asset('dunes-sunrise.mp4', 'video', '21.5 MB', 7, '5.0s'),
    asset('caravan-silhouette.png', 'image', '2.6 MB', 7),
    asset('wind-ambience.wav', 'audio', '9.8 MB', 6, '1:10'),
  ],
  'Studio Portraits': [
    asset('portrait-key-light.png', 'image', '4.2 MB', 3),
    asset('portrait-rim-light.png', 'image', '3.9 MB', 1),
    asset('backdrop-test.mp4', 'video', '9.1 MB', 4, '4.0s'),
  ],
  'Product Loop 03': [
    asset('turntable-loop.mp4', 'video', '14.3 MB', 8, '8.0s'),
    asset('packshot.png', 'image', '1.8 MB', 8),
  ],
  'City Timelapse': [
    asset('skyline-dusk.mp4', 'video', '26.9 MB', 6, '10.0s'),
    asset('traffic-trails.mp4', 'video', '19.4 MB', 2, '8.0s'),
    asset('city-hum.wav', 'audio', '7.2 MB', 6, '0:48'),
    asset('rooftop-ref.png', 'image', '2.2 MB', 6),
  ],
  'Ocean Slow-Mo': [
    asset('wave-crash.mp4', 'video', '22.8 MB', 6, '5.0s'),
    asset('foam-detail.png', 'image', '3.4 MB', 3),
  ],
};
const TYPE_ICON = { video: 'film', image: 'image', audio: 'music' };
const dir = { path: null, type: 'all', q: '', selected: null };
const projectNames = () => $$('.project', list).map(li => li.dataset.name);
const allVideos = () => projectNames().flatMap(p => (ASSETS[p] ?? []).filter(f => f.type === 'video').map(f => ({ ...f, folder: p })));

function dirItems() {
  const q = dir.q.trim().toLowerCase();
  const match = f => (dir.type === 'all' || f.type === dir.type) && f.name.toLowerCase().includes(q);
  const inFolder = name => (ASSETS[name] ?? []).map(f => ({ ...f, folder: name }));
  if (dir.path) return { folders: [], files: inFolder(dir.path).filter(match) };
  if (dir.type === 'all' && !q) return { folders: projectNames(), files: [] };
  return { folders: [], files: projectNames().flatMap(inFolder).filter(match) };
}
function folderCard(name) {
  const count = (ASSETS[name] ?? []).length;
  const card = el('button', 'folder-card');
  card.type = 'button';
  card.dataset.folder = name;
  const icon = el('span', 'folder-ic');
  icon.append(svgIcon('folder'));
  const text = el('span', 'folder-text');
  text.append(el('span', 'asset-name', name), el('span', 'asset-sub', `${count} file${count === 1 ? '' : 's'}`));
  card.append(icon, text);
  return card;
}
function fileCard(f) {
  const card = el('button', 'asset-card');
  card.type = 'button';
  card.dataset.folder = f.folder;
  card.dataset.file = f.name;
  const selected = dir.selected?.folder === f.folder && dir.selected.name === f.name;
  card.classList.toggle('selected', selected);
  card.setAttribute('aria-pressed', String(selected));
  const thumb = el('span', `asset-thumb t${f.t}`);
  thumb.append(svgIcon(TYPE_ICON[f.type]), el('span', 'asset-type', f.dur ?? f.type));
  const info = el('span', 'asset-info');
  info.append(el('span', 'asset-name', f.name), el('span', 'asset-sub', `${dir.path ? '' : `${f.folder} · `}${f.size}`));
  card.append(thumb, info);
  return card;
}
function renderDetail() {
  const f = dir.selected && (ASSETS[dir.selected.folder] ?? []).find(x => x.name === dir.selected.name);
  $('#dir-detail').hidden = !f;
  if (!f) return;
  $('#dir-detail-name').textContent = f.name;
  $('#dir-detail-meta').textContent = [dir.selected.folder, f.type, f.dur, f.size].filter(Boolean).join(' · ');
}
function renderDirectory() {
  if (dir.path && !projectNames().includes(dir.path)) dir.path = null;
  const crumbs = $('#dir-crumbs');
  const current = el('span', '', dir.path ?? 'Assets');
  current.setAttribute('aria-current', 'page');
  if (dir.path) {
    const root = el('button', '', 'Assets');
    root.type = 'button';
    root.dataset.root = '';
    crumbs.replaceChildren(root, el('span', '', '/'), current);
  } else {
    crumbs.replaceChildren(current);
  }
  const { folders, files } = dirItems();
  $('#dir-grid').replaceChildren(...folders.map(folderCard), ...files.map(fileCard));
  const empty = $('#dir-empty');
  empty.hidden = folders.length + files.length > 0;
  empty.textContent = dir.path && !(ASSETS[dir.path] ?? []).length ? 'This folder is empty.' : 'No assets match your filters.';
  renderDetail();
}
$('#dir-crumbs').addEventListener('click', e => {
  if (!e.target.closest('[data-root]')) return;
  dir.path = null; dir.selected = null;
  renderDirectory();
  $('#dir-title').focus();
});
$('#dir-grid').addEventListener('click', e => {
  const folder = e.target.closest('.folder-card');
  if (folder) {
    dir.path = folder.dataset.folder; dir.selected = null;
    renderDirectory();
    $('#dir-title').focus();
    return;
  }
  const card = e.target.closest('.asset-card');
  if (!card) return;
  dir.selected = { folder: card.dataset.folder, name: card.dataset.file };
  $$('.asset-card', $('#dir-grid')).forEach(c => {
    c.classList.toggle('selected', c === card);
    c.setAttribute('aria-pressed', String(c === card));
  });
  renderDetail();
});
$('#dir-filter').addEventListener('input', e => { dir.q = e.target.value; renderDirectory(); });
$('#dir-types').addEventListener('click', e => {
  const b = e.target.closest('[data-type]'); if (!b) return;
  dir.type = b.dataset.type;
  $$('#dir-types .pill-btn').forEach(x => {
    x.classList.toggle('active', x === b);
    x.setAttribute('aria-pressed', String(x === b));
  });
  renderDirectory();
});
$('#dir-detail-open').onclick = () => { if (dir.selected) openProject(dir.selected.folder); };

/* Chat page: replies are generated locally, there is no AI backend */
const CAMERAS = ['slow dolly-in', 'handheld tracking shot', 'low-angle crane rise', 'smooth orbit around the subject'];
const LIGHTS = ['neon rim light with wet reflections', 'golden-hour backlight', 'soft diffused overcast light', 'high-contrast chiaroscuro'];
const STYLES = ['cinematic 35mm film look', 'shallow depth of field, anamorphic flare', 'muted teal and orange grade', 'crisp 4K detail with subtle film grain'];
const GREETING = 'Hi! Describe a scene and I will draft a prompt for the Create Video editor, or ask me about camera movements.';
const chatLog = $('#chat-log'), chatInput = $('#chat-input'), chatForm = $('#chat-form'), chatSend = $('#chat-send');
let chatTimer = 0;
const seedOf = s => [...s].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) >>> 0, 0);
function draftPrompt(text) {
  const s = seedOf(text.toLowerCase());
  const subject = text.trim().replace(/[.!?\s]+$/, '');
  return `${subject}, ${CAMERAS[s % CAMERAS.length]}, ${LIGHTS[(s >>> 3) % LIGHTS.length]}, ${STYLES[(s >>> 6) % STYLES.length]}.`;
}
function chatReply(text) {
  const t = text.toLowerCase();
  if (/\b(camera|movement|movements|angle)\b/.test(t)) {
    return { text: 'Camera moves that read well in short clips:', list: ['Slow dolly-in for tension', 'Handheld tracking for energy', 'Low-angle crane rise for scale', 'Orbit for product and portrait shots'] };
  }
  if (/^(hi|hello|hey|help)\b/.test(t)) {
    return { text: 'I can draft prompts from a short idea and suggest camera moves. Try “a lighthouse in a storm”.' };
  }
  return { text: 'Here is a prompt you can try in the editor:', prompt: draftPrompt(text) };
}
function addMsg(role, text, extra = {}) {
  const row = el('div', `msg ${role}`);
  const bubble = el('div', 'bubble');
  bubble.append(el('p', '', text));
  if (extra.list) {
    const ul = el('ul');
    extra.list.forEach(item => ul.append(el('li', '', item)));
    bubble.append(ul);
  }
  if (extra.prompt) {
    const use = el('button', 'btn ghost sm', 'Use as prompt');
    use.type = 'button';
    use.onclick = () => {
      promptEl.value = extra.prompt;
      promptEl.oninput();
      go('studio');
      promptEl.focus();
      toast('Prompt added to the editor', 'sparkle');
    };
    bubble.append(el('blockquote', '', extra.prompt), use);
  }
  row.append(bubble);
  chatLog.append(row);
  chatLog.scrollTop = chatLog.scrollHeight;
  return row;
}
function sendChat(raw) {
  const text = raw.trim();
  if (!text || chatSend.disabled) return;
  addMsg('user', text);
  chatInput.value = '';
  chatSend.disabled = true;
  const typing = el('div', 'msg bot typing');
  typing.setAttribute('aria-label', 'Assistant is typing');
  const dots = el('div', 'bubble');
  dots.append(el('i'), el('i'), el('i'));
  typing.append(dots);
  chatLog.append(typing);
  chatLog.scrollTop = chatLog.scrollHeight;
  chatTimer = setTimeout(() => {
    typing.remove();
    const r = chatReply(text);
    addMsg('bot', r.text, r);
    chatSend.disabled = false;
  }, 650);
}
function renderChat() {
  if (!chatLog.childElementCount) addMsg('bot', GREETING);
}
chatForm.onsubmit = e => { e.preventDefault(); sendChat(chatInput.value); };
chatInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); chatForm.requestSubmit(); }
});
$('#chat-suggest').addEventListener('click', e => {
  const b = e.target.closest('[data-text]');
  if (b) sendChat(b.dataset.text);
});
$('#chat-new').onclick = () => {
  clearTimeout(chatTimer);
  chatSend.disabled = false;
  chatLog.replaceChildren();
  addMsg('bot', GREETING);
  chatInput.focus();
};

/* Upgrade page: sample pricing, no billing backend */
function setBilling(mode) {
  $$('[data-bill]').forEach(b => {
    const on = b.dataset.bill === mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $$('.plan-price [data-monthly]').forEach(n => { n.textContent = n.dataset[mode]; });
  $$('.plan-period').forEach(n => { n.textContent = mode === 'yearly' ? '/mo, billed yearly' : '/mo'; });
}
$$('[data-bill]').forEach(b => b.onclick = () => setBilling(b.dataset.bill));
$$('.plan-cta').forEach(b => b.onclick = () => toast(`Billing isn't connected yet. ${b.dataset.plan} checkout is a demo.`, 'info'));
$('#upgrade-sales').onclick = () => toast('Contact sales — demo', 'chat');

/* Other rail sections: all sample content, nothing here calls a backend */
let searchSeed = '', trackTimer = 0, upTimer = 0, playingId = null, trackPos = 0;
function stopTimers() {
  clearInterval(trackTimer);
  clearInterval(upTimer);
  playingId = null;
}
const SECTIONS = {
  director: ['AI Director', 'Local templates · Edit the storyboard, then send each scene to the studio. Narration, music and transitions are planning notes only.', renderDirector],
  search: ['Search', 'Find projects, assets and pages in one place.', renderSearch],
  image: ['Image', 'Draft reference images from a prompt. Tiles are generated placeholders; no image model is connected.', renderImage],
  edit: ['Edit', 'Quick clip edits. Applying a tool only logs it; your clips are not modified.', renderEdit],
  upscale: ['Upscale', 'Raise a clip to a higher resolution. Progress is simulated.', renderUpscale],
  audio: ['Audio', 'Browse sample tracks. Playback is simulated, so no sound plays.', renderAudio],
  film: ['Film Studio', 'Start a project from a storyboard template.', renderFilm],
  community: ['Community', 'Sample creations from other users. Remix one to reuse its prompt.', renderCommunity],
  tools: ['Tools', 'Small helpers for writing prompts and choosing formats.', renderTools],
  apps: ['Apps', 'Connect integrations. Toggling an app is a demo; nothing is linked.', renderApps],
  more: ['More', 'Appearance, shortcuts and help.', renderMore],
};
function renderSection(name) {
  const [title, desc, render] = SECTIONS[name];
  $('#section-title').textContent = title;
  $('#section-desc').textContent = desc;
  const body = $('#section-body');
  body.replaceChildren();
  render(body);
}
function btn(label, cls, onClick, icon) {
  const b = el('button', `btn ${cls}`);
  b.type = 'button';
  if (icon) b.append(svgIcon(icon));
  b.append(label);
  if (onClick) b.onclick = onClick;
  return b;
}
function pills(items, current, onPick) {
  const row = el('div', 'pill-row');
  row.setAttribute('role', 'group');
  for (const [value, label] of items) {
    const b = el('button', `pill-btn${value === current ? ' active' : ''}`, label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(value === current));
    b.onclick = () => {
      $$('.pill-btn', row).forEach(x => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      onPick(value);
    };
    row.append(b);
  }
  return row;
}
function field(label, control) {
  const wrap = el('label', 'sec-field');
  wrap.append(el('span', 'sec-label', label), control);
  return wrap;
}
function select(options, onChange) {
  const s = el('select');
  options.forEach(([value, label]) => s.append(new Option(label, value)));
  if (onChange) s.onchange = () => onChange(s.value);
  return s;
}
const hueGrad = seed => `linear-gradient(135deg, hsl(${seed % 360} 55% 28%), hsl(${(seed + 50) % 360} 60% 10%))`;
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtSecs = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const clipOptions = () => allVideos().map(f => [`${f.folder}/${f.name}`, `${f.name} (${f.folder})`]);
function useAsPrompt(text) {
  promptEl.value = text;
  promptEl.oninput();
  go('studio');
  promptEl.focus();
  toast('Prompt added to the editor', 'sparkle');
}
function clipPicker(onChange) {
  const opts = clipOptions();
  const s = select(opts.length ? opts : [['', 'No video clips yet']], onChange);
  s.disabled = !opts.length;
  return s;
}
function panel(title) {
  const p = el('section', 'sec-panel');
  if (title) p.append(el('h2', '', title));
  return p;
}

/* Search */
function renderSearch(body) {
  const box = el('label', 'page-search wide');
  const input = el('input');
  input.type = 'search';
  input.placeholder = 'Search projects, assets and pages';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Search');
  box.append(svgIcon('search'), input);
  const results = el('div', 'result-list');
  results.setAttribute('role', 'status');
  body.append(box, results);

  const run = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { results.replaceChildren(el('p', 'page-empty', 'Type to search projects, assets and pages.')); return; }
    const hits = [];
    for (const n of projectNames()) {
      if (n.toLowerCase().includes(q)) hits.push({ kind: 'Project', label: n, sub: `${(ASSETS[n] ?? []).length} files`, act: () => openProject(n) });
      for (const f of ASSETS[n] ?? []) {
        if (!f.name.toLowerCase().includes(q)) continue;
        hits.push({
          kind: f.type, label: f.name, sub: `${n} · ${f.size}`,
          act: () => {
            dir.q = ''; dir.path = n; dir.selected = { folder: n, name: f.name };
            $('#dir-filter').value = '';
            $('#dir-types [data-type=all]').click();
            go('directory');
          },
        });
      }
    }
    const pages = [['Projects', 'projects'], ['Assets', 'directory'], ['Chat', 'chat'], ['Upgrade', 'upgrade'], ...SECTION_NAMES.map(n => [SECTIONS[n][0], n])];
    for (const [label, name] of pages) {
      if (label.toLowerCase().includes(q)) hits.push({ kind: 'Page', label, sub: 'Open page', act: () => go(name) });
    }
    if (!hits.length) { results.replaceChildren(el('p', 'page-empty', `No results for “${input.value.trim()}”.`)); return; }
    results.replaceChildren(...hits.slice(0, 30).map(h => {
      const row = el('button', 'result-row');
      row.type = 'button';
      const text = el('span', 'track-info');
      text.append(el('span', 'asset-name', h.label), el('span', 'asset-sub', h.sub));
      row.append(el('span', 'kind', h.kind), text);
      row.onclick = h.act;
      return row;
    }));
  };
  input.addEventListener('input', run);
  input.value = searchSeed;
  searchSeed = '';
  run();
  input.focus();
}

/* Image */
const images = ['Neon alley in the rain', 'Desert dunes at sunrise', 'Studio portrait with rim light', 'Product on a mirrored floor']
  .map(prompt => ({ prompt, seed: seedOf(prompt) }));
function renderImage(body) {
  const form = el('form', 'gen-form');
  const input = el('input');
  input.type = 'text';
  input.maxLength = 200;
  input.placeholder = 'Describe an image…';
  input.setAttribute('aria-label', 'Image prompt');
  const go_ = btn('Generate', 'primary sm', null, 'sparkle');
  go_.type = 'submit';
  form.append(input, go_);
  const grid = el('div', 'asset-grid');
  const draw = () => grid.replaceChildren(...images.map(img => {
    const card = el('div', 'asset-card');
    const thumb = el('span', 'asset-thumb');
    thumb.style.background = hueGrad(img.seed);
    thumb.append(svgIcon('image'));
    const info = el('span', 'asset-info');
    info.append(el('span', 'asset-sub', img.prompt), btn('Use in video', 'ghost sm', () => useAsPrompt(draftPrompt(img.prompt))));
    card.append(thumb, info);
    return card;
  }));
  form.onsubmit = e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    for (let i = 3; i >= 0; i--) images.unshift({ prompt: text, seed: seedOf(`${text}${i}`) });
    images.length = Math.min(images.length, 24);
    input.value = '';
    draw();
    toast('4 images generated', 'image');
  };
  body.append(form, grid);
  draw();
}

/* Edit */
const EDIT_TOOLS = [
  ['Trim', 'Cut the start and end of a clip.', 'crop'], ['Crop', 'Change the framing.', 'monitor'],
  ['Speed', 'Slow down or speed up playback.', 'clock'], ['Reverse', 'Play the clip backwards.', 'refresh'],
  ['Stabilize', 'Smooth out handheld motion.', 'move'], ['Color grade', 'Apply a colour look.', 'sparkle'],
  ['Captions', 'Add subtitles to the clip.', 'edit'], ['Loop', 'Repeat the clip seamlessly.', 'layers'],
];
const editLog = [];
function renderEdit(body) {
  let clip = '';
  const picker = clipPicker(v => { clip = v; });
  clip = picker.value;
  const grid = el('div', 'card-grid');
  const log = panel('Recent edits');
  const logList = el('ul', 'log-list');
  log.append(logList);
  const drawLog = () => logList.replaceChildren(...(editLog.length
    ? editLog.map(x => el('li', '', `${x.tool} on ${x.clip} at ${x.at}`))
    : [el('li', 'sec-muted', 'Nothing applied yet.')]));
  for (const [name, desc, icon] of EDIT_TOOLS) {
    const card = el('div', 'tool-card');
    const ic = el('span', 'folder-ic');
    ic.append(svgIcon(icon));
    const text = el('span', 'folder-text');
    text.append(el('span', 'asset-name', name), el('span', 'asset-sub', desc));
    const apply = btn('Apply', 'ghost sm', () => {
      if (!clip) { toast('Add a video clip first', 'info'); return; }
      editLog.unshift({ tool: name, clip: clip.split('/')[1], at: clock() });
      drawLog();
      toast(`${name} applied to ${clip.split('/')[1]}`, 'check');
    });
    card.append(ic, text, apply);
    grid.append(card);
  }
  body.append(field('Clip', picker), grid, log);
  drawLog();
}

/* Upscale */
const upResults = [];
function renderUpscale(body) {
  let factor = '2';
  const picker = clipPicker();
  const row = el('div', 'row-controls');
  const bar = el('span', 'bar wide');
  bar.append(el('i'));
  bar.hidden = true;
  const run = btn('Upscale', 'primary sm', null, 'upscale');
  const results = panel('Results');
  const resList = el('ul', 'log-list');
  results.append(resList);
  const drawRes = () => resList.replaceChildren(...(upResults.length
    ? upResults.map(r => el('li', '', `${r.name} · ${r.label} · ${r.at}`))
    : [el('li', 'sec-muted', 'No upscaled clips yet.')]));
  run.disabled = picker.disabled;
  run.onclick = () => {
    clearInterval(upTimer);
    let pct = 0;
    run.disabled = true;
    bar.hidden = false;
    $('i', bar).style.width = '0%';
    upTimer = setInterval(() => {
      pct += 5;
      $('i', bar).style.width = `${pct}%`;
      if (pct < 100) return;
      clearInterval(upTimer);
      const base = picker.value.split('/')[1].replace(/\.[^.]+$/, '');
      upResults.unshift({ name: `${base}_${factor === '4' ? '4k' : '2x'}.mp4`, label: factor === '4' ? '4K' : '1080p', at: clock() });
      drawRes();
      bar.hidden = true;
      run.disabled = false;
      toast('Upscale finished', 'check');
    }, 100);
  };
  row.append(pills([['2', '2× (1080p)'], ['4', '4× (4K)']], factor, v => { factor = v; }), run);
  body.append(field('Clip', picker), row, bar, results);
  drawRes();
}

/* Audio */
const TRACKS = [
  { id: 't1', name: 'Neon Pulse', mood: 'Energetic', bpm: 128, dur: 32 },
  { id: 't2', name: 'Slow Horizon', mood: 'Cinematic', bpm: 72, dur: 45 },
  { id: 't3', name: 'Midnight Rain', mood: 'Ambient', bpm: 60, dur: 40 },
  { id: 't4', name: 'Iron Gate', mood: 'Dark', bpm: 90, dur: 28 },
  { id: 't5', name: 'Golden Hour', mood: 'Cinematic', bpm: 84, dur: 36 },
  { id: 't6', name: 'Drift', mood: 'Ambient', bpm: 55, dur: 48 },
  { id: 't7', name: 'Overdrive', mood: 'Energetic', bpm: 140, dur: 24 },
];
function renderAudio(body) {
  let mood = 'all';
  const rows = el('div', 'track-list');
  const tick = () => {
    trackPos += .25;
    const t = TRACKS.find(x => x.id === playingId);
    if (!t || trackPos >= t.dur) { stopTimers(); draw(); return; }
    const fill = $(`.track[data-id="${t.id}"] .bar i`, rows);
    if (fill) fill.style.width = `${trackPos / t.dur * 100}%`;
  };
  const toggle = id => {
    const was = playingId === id;
    stopTimers();
    if (!was) { playingId = id; trackPos = 0; trackTimer = setInterval(tick, 250); }
    draw();
  };
  function draw() {
    rows.replaceChildren(...TRACKS.filter(t => mood === 'all' || t.mood === mood).map(t => {
      const on = playingId === t.id;
      const row = el('div', 'track');
      row.dataset.id = t.id;
      const play = el('button', 'icon-btn');
      play.type = 'button';
      play.setAttribute('aria-label', `${on ? 'Pause' : 'Play'} ${t.name}`);
      play.append(svgIcon(on ? 'pause' : 'play'));
      play.onclick = () => toggle(t.id);
      const info = el('span', 'track-info');
      info.append(el('span', 'asset-name', t.name), el('span', 'asset-sub', `${t.mood} · ${t.bpm} BPM`));
      const bar = el('span', 'bar');
      const fill = el('i');
      fill.style.width = on ? `${trackPos / t.dur * 100}%` : '0%';
      bar.append(fill);
      row.append(play, info, bar, el('span', 'asset-sub', fmtSecs(t.dur)),
        btn('Add', 'ghost sm', () => toast(`${t.name} added to ${$('#topbar-project').textContent}`, 'music')));
      return row;
    }));
  }
  body.append(pills([['all', 'All'], ['Cinematic', 'Cinematic'], ['Ambient', 'Ambient'], ['Energetic', 'Energetic'], ['Dark', 'Dark']], mood, v => { mood = v; draw(); }), rows);
  draw();
}

/* Film Studio */
const TEMPLATES = [
  { name: 'Product ad', scenes: ['Hero shot on a clean backdrop', 'Feature close-up', 'Lifestyle use', 'Logo end card'] },
  { name: 'Music video', scenes: ['Performer silhouette intro', 'Verse with slow dolly-in', 'Chorus with fast cuts', 'Final wide with lights'] },
  { name: 'Short story', scenes: ['Establishing wide', 'Character introduction', 'Turning point', 'Resolution at dusk'] },
  { name: 'Travel reel', scenes: ['Aerial arrival', 'Street life', 'Local food close-ups', 'Sunset viewpoint'] },
];
function buildStoryboard() {
  const template = TEMPLATES[director.template];
  const scripts = [
    ['Meet the unexpected.', 'Every detail has a purpose.', 'Made for your everyday.', 'Make it yours.'],
    ['Listen to the silence.', 'A rhythm begins.', 'Let the pulse take over.', 'One last note.'],
    ['It started on an ordinary day.', 'Someone had a different plan.', 'Then everything changed.', 'Nothing would be the same.'],
    ['Some places call to you.', 'Follow the streets.', 'Taste the local flavors.', 'Stay for the last light.'],
  ];
  const score = ['Minimal electronic beat', 'Driving synths', 'Cinematic strings', 'Acoustic guitar'][director.template];
  director.scenes = template.scenes.map((beat, i) => ({
    prompt: `${director.idea.trim()}. ${beat}. ${template.name}, consistent subject, lighting and color palette.`,
    duration: 4, camera: ['Crane up', 'Dolly in', 'Orbit', 'Zoom out'][i],
    narration: scripts[director.template][i], music: `${score} · ${['intro', 'build', 'peak', 'fade'][i]}`,
    transition: ['Cut', 'Match cut', 'Dissolve', 'Fade to black'][i],
  }));
}
function renderDirector(body) {
  function edit(obj, key, title, limit, rows = 1) {
    const input = el('textarea');
    input.rows = rows;
    input.maxLength = limit;
    input.value = obj[key];
    input.oninput = () => { obj[key] = input.value; };
    return field(title, input);
  }
  const setup = panel(`Storyboard · ${$('#topbar-project').textContent}`);
  const type = select(TEMPLATES.map((t, i) => [i, t.name]), value => { director.template = Number(value); });
  type.value = director.template;
  const controls = el('div', 'row-controls');
  const grid = el('div', 'director-grid');
  const build = btn(director.scenes.length ? 'Rebuild storyboard' : 'Build storyboard', 'primary sm', () => {
    if (!director.idea.trim()) return toast('Describe your idea first.', 'info');
    if (director.scenes.length && !confirm('Replace the current storyboard and its edits?')) return;
    buildStoryboard();
    renderSection('director');
  }, 'sparkle');
  controls.append(field('Template', type), build);
  setup.append(edit(director, 'idea', 'Your idea', 500, 3), controls);
  body.append(setup, grid);
  director.scenes.forEach((scene, i) => {
    const card = panel(`Scene ${i + 1}`);
    const row = el('div', 'row-controls');
    for (const [key, id, label] of [['camera', 'dd-move', 'Camera'], ['duration', 'dd-dur', 'Duration']]) {
      const values = $$(`#${id} .dd-item`).map(b => [b.dataset.val, b.dataset.val]);
      const control = select(values, v => { scene[key] = key === 'duration' ? parseInt(v, 10) : v; });
      control.value = key === 'duration' ? `${scene[key]}s` : scene[key];
      row.append(field(label, control));
    }
    card.append(edit(scene, 'prompt', 'Scene prompt', 4000, 4), row,
      edit(scene, 'narration', 'Narration', 500), edit(scene, 'music', 'Music', 500),
      edit(scene, 'transition', 'Transition', 100),
      btn('Send to studio', 'ghost sm', () => {
        if (!scene.prompt.trim()) return toast('Enter a scene prompt.', 'info');
        for (const [id, val] of [['dd-move', scene.camera], ['dd-dur', `${scene.duration}s`]]) {
          const dd = $(`#${id}`);
          selectItem(dd, $$('.dd-item', dd).find(b => b.dataset.val === val));
        }
        useAsPrompt(scene.prompt);
      }, 'film'));
    grid.append(card);
  });
}
function renderFilm(body) {
  let pick = 0;
  const grid = el('div', 'card-grid');
  const detail = panel();
  const drawDetail = () => {
    const t = TEMPLATES[pick];
    const ol = el('ol', 'scene-list');
    t.scenes.forEach(s => ol.append(el('li', '', `${s} (4s)`)));
    detail.replaceChildren(el('h2', '', `${t.name} storyboard`), ol, btn('Create project from template', 'primary sm', () => {
      if (!newProject(t.name)) return;
      director.idea = t.name;
      director.template = pick;
      buildStoryboard();
      go('director');
    }, 'plus'));
  };
  TEMPLATES.forEach((t, i) => {
    const card = el('button', `project-card${i === pick ? ' active' : ''}`);
    card.type = 'button';
    const thumb = el('span', 'project-thumb');
    thumb.style.background = hueGrad(seedOf(t.name));
    thumb.append(svgIcon('clapper'));
    const info = el('span', 'project-info');
    info.append(el('span', 'project-card-name', t.name), el('span', 'project-card-meta', `${t.scenes.length} scenes`));
    card.append(thumb, info);
    card.onclick = () => {
      pick = i;
      $$('.project-card', grid).forEach(c => c.classList.toggle('active', c === card));
      drawDetail();
    };
    grid.append(card);
  });
  body.append(grid, detail);
  drawDetail();
}

/* Community */
const POSTS = [
  { title: 'Rooftop at golden hour', by: 'mira.k', tag: 'Cinematic', likes: 342, prompt: 'A rooftop party at golden hour, slow dolly-in, warm backlight' },
  { title: 'Sneaker turntable', by: 'studio_lume', tag: 'Product', likes: 218, prompt: 'A white sneaker rotating on a mirrored floor, soft studio light' },
  { title: 'Misty pine forest', by: 'oakline', tag: 'Nature', likes: 506, prompt: 'Drone flight through a misty pine forest at dawn' },
  { title: 'Rainy neon market', by: 'kenji', tag: 'Cinematic', likes: 411, prompt: 'A night market in the rain, handheld tracking shot, neon reflections' },
  { title: 'Perfume splash', by: 'atelier9', tag: 'Product', likes: 127, prompt: 'A perfume bottle with a slow-motion water splash, black background' },
  { title: 'Whale breach', by: 'bluehour', tag: 'Nature', likes: 689, prompt: 'A whale breaching at sunrise, low-angle camera, spray in the light' },
];
const liked = new Set();
function renderCommunity(body) {
  let tag = 'all';
  const grid = el('div', 'card-grid');
  function draw() {
    grid.replaceChildren(...POSTS.filter(p => tag === 'all' || p.tag === tag).map(p => {
      const card = el('div', 'asset-card');
      const thumb = el('span', 'asset-thumb');
      thumb.style.background = hueGrad(seedOf(p.title));
      thumb.append(svgIcon('film'), el('span', 'asset-type', p.tag));
      const info = el('span', 'asset-info');
      const isLiked = liked.has(p.title);
      const like = btn(`${p.likes + (isLiked ? 1 : 0)}`, 'ghost sm', null, 'sparkle');
      like.setAttribute('aria-pressed', String(isLiked));
      like.setAttribute('aria-label', `${isLiked ? 'Unlike' : 'Like'} ${p.title}`);
      like.classList.toggle('on', isLiked);
      like.onclick = () => { if (liked.has(p.title)) liked.delete(p.title); else liked.add(p.title); draw(); };
      const actions = el('span', 'row-controls');
      actions.append(like, btn('Remix', 'ghost sm', () => useAsPrompt(p.prompt)));
      info.append(el('span', 'asset-name', p.title), el('span', 'asset-sub', `by ${p.by}`), actions);
      card.append(thumb, info);
      return card;
    }));
  }
  body.append(pills([['all', 'All'], ['Cinematic', 'Cinematic'], ['Product', 'Product'], ['Nature', 'Nature']], tag, v => { tag = v; draw(); }), grid);
  draw();
}

/* Tools */
const RATIOS = [['16:9', 16, 9], ['9:16', 9, 16], ['1:1', 1, 1], ['4:3', 4, 3], ['21:9', 21, 9]];
function renderTools(body) {
  const enh = panel('Prompt enhancer');
  const ta = el('textarea');
  ta.placeholder = 'A lighthouse in a storm';
  ta.setAttribute('aria-label', 'Prompt to enhance');
  const out = el('div', 'enh-out');
  out.setAttribute('role', 'status');
  const run = btn('Enhance', 'primary sm', () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    const draft = draftPrompt(text);
    out.replaceChildren(el('blockquote', '', draft), btn('Use as prompt', 'ghost sm', () => useAsPrompt(draft)));
  }, 'sparkle');
  enh.append(ta, run, out);

  const calc = panel('Aspect ratio calculator');
  const ratio = select(RATIOS.map(([l]) => [l, l]), () => update());
  const side = select([['480', '480p'], ['720', '720p'], ['1080', '1080p']], () => update());
  side.value = '720';
  const res = el('p', 'calc-out');
  res.setAttribute('role', 'status');
  const update = () => {
    const [, rw, rh] = RATIOS.find(r => r[0] === ratio.value);
    const short = Number(side.value);
    const even = n => Math.round(n / 2) * 2;
    const [w, h] = rw >= rh ? [even(short * rw / rh), short] : [short, even(short * rh / rw)];
    res.textContent = `${w} × ${h} px`;
  };
  const row = el('div', 'row-controls');
  row.append(field('Ratio', ratio), field('Short side', side));
  calc.append(row, res);
  update();

  const more = panel('More tools');
  const grid = el('div', 'card-grid');
  for (const [name, desc] of [['Background remover', 'Cut subjects out of frames.'], ['Subtitle generator', 'Transcribe speech to captions.'], ['Frame extractor', 'Export stills from a clip.'], ['Seed finder', 'Compare variations by seed.']]) {
    const card = el('div', 'tool-card');
    const text = el('span', 'folder-text');
    text.append(el('span', 'asset-name', name), el('span', 'asset-sub', desc));
    const soon = btn('Coming soon', 'ghost sm');
    soon.disabled = true;
    card.append(text, soon);
    grid.append(card);
  }
  more.append(grid);
  body.append(enh, calc, more);
}

/* Apps */
const APPS = [
  ['Google Drive', 'Save renders to a Drive folder.'], ['Slack', 'Post finished clips to a channel.'],
  ['Dropbox', 'Sync exports to Dropbox.'], ['Notion', 'Embed clips in your docs.'],
  ['Figma', 'Import frames as references.'], ['YouTube', 'Publish straight to a channel.'],
  ['Zapier', 'Trigger workflows on export.'], ['Frame.io', 'Collect review comments.'],
];
const installed = new Set(['Google Drive']);
function renderApps(body) {
  let q = '';
  const box = el('label', 'page-search wide');
  const input = el('input');
  input.type = 'search';
  input.placeholder = 'Filter apps';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Filter apps');
  box.append(svgIcon('search'), input);
  const grid = el('div', 'card-grid');
  function draw() {
    const shown = APPS.filter(([n]) => n.toLowerCase().includes(q));
    grid.replaceChildren(...(shown.length ? shown.map(([name, desc]) => {
      const card = el('div', 'tool-card');
      card.append(el('span', 'folder-ic', name[0]));
      const text = el('span', 'folder-text');
      text.append(el('span', 'asset-name', name), el('span', 'asset-sub', desc));
      const on = installed.has(name);
      const b = btn(on ? 'Connected' : 'Connect', on ? 'ghost sm on' : 'primary sm');
      b.setAttribute('aria-pressed', String(on));
      b.onclick = () => {
        if (installed.has(name)) installed.delete(name); else installed.add(name);
        draw();
        toast(`${name} ${installed.has(name) ? 'connected' : 'disconnected'} (demo)`, 'check');
      };
      card.append(text, b);
      return card;
    }) : [el('p', 'page-empty', 'No apps match your filter.')]));
  }
  input.addEventListener('input', () => { q = input.value.trim().toLowerCase(); draw(); });
  body.append(box, grid);
  draw();
}

/* More */
function renderMore(body) {
  const look = panel('Appearance');
  const themeBtn = btn('', 'ghost sm', () => { $('#theme-toggle').click(); label(); });
  const label = () => { themeBtn.textContent = document.documentElement.dataset.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'; };
  label();
  look.append(themeBtn);

  const keys = panel('Keyboard shortcuts');
  const dl = el('dl', 'kv');
  for (const [k, v] of [['Space', 'Play or pause the preview'], ['← / →', 'Seek 0.5 seconds'], ['Esc', 'Leave theater mode'], ['Enter', 'Send a chat message'], ['Shift + Enter', 'New line in chat']]) {
    dl.append(el('dt', '', k), el('dd', '', v));
  }
  keys.append(dl);

  const help = panel('Help');
  const row = el('div', 'row-controls');
  for (const label_ of ['Documentation', 'Report a problem', 'Sign out']) {
    row.append(btn(label_, 'ghost sm', () => toast(`${label_} — demo`, 'info')));
  }
  help.append(el('p', 'sec-muted', 'Vyra Studio demo. Generation runs through fal.ai Seedance when the local server is running.'), row);
  body.append(look, keys, help);
}

/* ---------- References grid ---------- */
refsGrid.addEventListener('click', e => {
  const card = e.target.closest('.ref-card'); if (!card) return;
  if (card.classList.contains('ref-add')) { toast('Upload reference — demo', 'image'); return; }
  $$('.ref-card').forEach(x => x.classList.toggle('active', x === card));
  const cls = [...card.classList].find(c => /^t\d$/.test(c));
  if (cls) $('#ref-thumb').className = 'ref-thumb ' + cls;
});

/* ---------- Envois d’images et génération Seedance ---------- */
const genBtn = $('#btn-generate');
const uploads = new Map();
let activeGeneration = null;
function refreshButtons() {
  for (const b of [genBtn, $('#btn-regen'), $('#btn-variants')]) b.disabled = state.gen || uploads.size > 0;
  for (const b of $$('.select-btn')) b.disabled = state.gen || uploads.has(b.dataset.frame);
  genBtn.classList.toggle('busy', state.gen);
  $('#gen-overlay').classList.toggle('on', state.gen);
  $('#gen-overlay').setAttribute('aria-hidden', String(!state.gen));
  $('#gen-label').textContent = state.gen ? 'Generating…' : 'Generate';
}
function report(message, icon = 'info') {
  $('#gen-info').textContent = message;
  toast(message, icon);
}
async function api(path, options) {
  if (location.protocol === 'file:') throw new Error('Démarrez le serveur avec npm start, puis ouvrez son adresse HTTP.');
  const res = await fetch(`/api/${path}`, { ...options, cache: 'no-store' });
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Error('API introuvable. Ouvrez l’adresse du serveur Node, pas un serveur de fichiers.');
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || `Erreur HTTP ${res.status}.`), { status: res.status });
  return data;
}
function errorText(err) {
  if (err.name === 'TimeoutError') return 'Délai dépassé. Si la tâche a été envoyée, vérifiez son état dans fal.ai avant de relancer.';
  if (err instanceof TypeError) return 'Connexion impossible. Vérifiez le réseau et que le serveur Node est démarré.';
  return err.message;
}

for (const button of $$('.select-btn')) {
  const key = button.dataset.frame;
  const input = document.getElementById(button.getAttribute('aria-controls'));
  const thumb = $('.frame-thumb', button.parentElement);
  button.onclick = () => input.click();
  const clear = () => {
    if (uploads.has(key) || state.gen || !generationParams[key]) return;
    generationParams[key] = null;
    $('img', thumb)?.remove();
    thumb.removeAttribute('role'); thumb.removeAttribute('tabindex'); thumb.removeAttribute('title');
    thumb.removeAttribute('aria-label');
  };
  thumb.onclick = clear;
  thumb.onkeydown = e => {
    if (['Enter', ' ', 'Delete'].includes(e.key)) { e.preventDefault(); clear(); }
  };
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || button.disabled) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      report('Sélectionnez un JPEG, PNG ou WebP de 10 Mo maximum.'); return;
    }
    const controller = new AbortController();
    uploads.set(key, controller);
    refreshButtons();
    button.textContent = 'Envoi…';
    try {
      const body = new FormData();
      body.append('frame', file);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(70_000)]);
      const { url } = await api('upload-frame', { method: 'POST', body, signal });
      signal.throwIfAborted();
      generationParams[key] = url;
      const img = new Image();
      img.alt = file.name;
      img.src = url;
      $('img', thumb)?.remove();
      thumb.append(img);
      thumb.title = 'Retirer cette image';
      thumb.setAttribute('aria-label', `${file.name} — retirer cette image`);
      thumb.setAttribute('role', 'button'); thumb.tabIndex = 0;
    } catch (err) {
      if (!controller.signal.aborted) report(errorText(err));
    } finally {
      uploads.delete(key); button.textContent = 'Select'; refreshButtons();
    }
  };
}

function waitForPoll(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 3000);
    signal.addEventListener('abort', abort, { once: true });
  });
}
async function pollVideo(taskId, signal) {
  let failures = 0;
  for (;;) {
    await waitForPoll(signal);
    let task;
    try {
      task = await api(`generate-video/status/${encodeURIComponent(taskId)}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
      });
      failures = 0;
    } catch (err) {
      signal.throwIfAborted();
      if (([429, 502, 504].includes(err.status) || err instanceof TypeError || err.name === 'TimeoutError') && ++failures < 3) continue;
      throw err;
    }
    if (task.status === 'completed' && task.videoUrl) return task.videoUrl;
    if (task.status === 'failed') throw new Error(task.error || 'Échec de la génération.');
    if (!['pending', 'processing'].includes(task.status)) throw new Error('Réponse de génération invalide.');
    $('#gen-status').textContent = task.status === 'pending' ? 'En file d’attente…' : 'Génération en cours…';
  }
}
function loadVideo(url, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.playsInline = true; video.preload = 'metadata';
    const cleanup = () => {
      video.onloadedmetadata = video.onerror = null;
      signal.removeEventListener('abort', abort);
    };
    const fail = err => {
      cleanup(); video.removeAttribute('src'); video.load(); reject(err);
    };
    const abort = () => fail(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    video.onloadedmetadata = () => {
      if (!(Number.isFinite(video.duration) && video.duration > 0)) { fail(new Error('Durée de la vidéo illisible.')); return; }
      cleanup(); resolve(video);
    };
    video.onerror = () => fail(new Error('La vidéo a été générée, mais le navigateur ne peut pas la lire.'));
    video.src = url;
  });
}
async function generateVideo() {
  if (uploads.size) return;
  if (!generationParams.prompt.trim()) { report('Saisissez un prompt.'); promptEl.focus(); return; }
  if (generationParams.endFrameUrl && !generationParams.startFrameUrl) {
    report('Ajoutez une image de départ avant l’image de fin.'); return;
  }
  activeGeneration?.abort();
  const controller = new AbortController();
  activeGeneration = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20 * 60_000)]);
  state.gen = true;
  setPlaying(false); setStageView('create'); refreshButtons();
  $('#gen-info').textContent = $('#gen-status').textContent = 'Envoi à Seedance…';
  try {
    const { taskId } = await api('generate-video', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(generationParams), signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
    });
    if (!taskId) throw new Error('Aucun identifiant de tâche reçu.');
    $('#gen-status').textContent = 'En file d’attente…';
    const url = await pollVideo(taskId, signal);
    $('#gen-status').textContent = 'Chargement de la vidéo…';
    const video = await loadVideo(url, AbortSignal.any([signal, AbortSignal.timeout(45_000)]));
    signal.throwIfAborted();
    appendClip(video, taskId);
    report(`Clip ajouté à Scene 1 · ${video.duration.toFixed(2)} s`, 'check');
  } catch (err) {
    if (!controller.signal.aborted) report(errorText(err));
  } finally {
    if (activeGeneration === controller) { activeGeneration = null; state.gen = false; refreshButtons(); }
  }
}
genBtn.onclick = generateVideo;
$('#btn-regen').onclick = $('#btn-variants').onclick = () => {
  if (state.gen) return;
  if (currentClip) {
    promptEl.focus();
    report('Ajustez le prompt puis cliquez sur Generate pour créer une variante.');
  } else {
    const hue = Math.round((Math.random() * 2 - 1) * 55);
    sceneEl.style.filter = $('#film-thumbs').style.filter = `hue-rotate(${hue}deg)`;
    seek(0);
    toast('Preview variant', 'sparkle');
  }
};
window.addEventListener('pagehide', () => {
  if (activeGeneration) $('#gen-info').textContent = 'Suivi local interrompu.';
  activeGeneration?.abort();
  for (const upload of uploads.values()) upload.abort();
  setPlaying(false);
});

/* ---------- Plein écran (avec fallback théâtre) ---------- */
$('#btn-full').onclick = async () => {
  try {
    if (!document.fullscreenElement) await viewport.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    $('#content').classList.toggle('theater');
  }
};

/* ---------- Clavier ---------- */
document.addEventListener('keydown', e => {
  if (curView !== 'studio') return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
  if (e.target.closest('button')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowLeft') seek(state.t - 0.5);
  else if (e.key === 'ArrowRight') seek(state.t + 0.5);
  else if (e.key === 'Escape') $('#content').classList.remove('theater');
});

/* ---------- Init ---------- */
setZoom(2);
applyShot();
renderTime();
histBtns();
$('.project.active', list).classList.remove('active');
for (const meta of $$('.project-meta', list)) meta.textContent = `Sample · ${meta.textContent}`;
projectRow('New draft', 'Draft').classList.add('active');
$('#topbar-project').textContent = 'New draft';
loadProjects();
route();
