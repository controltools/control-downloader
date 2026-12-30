'use strict';
/* global I18N, iconSvg, api */
// `api` preload (contextBridge) tarafından global olarak tanımlanır.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ===================================================================== sabitler
const VIDEO_FORMATS = ['mp4', 'mkv', 'webm', 'mov', 'avi'];
const AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'];
const LOSSLESS = new Set(['wav', 'flac']);
const QUALITIES = [
  ['best', null, ''],
  ['4320', '8K', '4320p'],
  ['2160', '4K', '2160p'],
  ['1440', '2K', '1440p'],
  ['1080', '1080p', 'Full HD'],
  ['720', '720p', 'HD'],
  ['480', '480p', 'SD'],
  ['360', '360p', ''],
  ['240', '240p', '']
];
const BITRATES = ['320', '256', '192', '160', '128', '96', '64'];
const CONV_PRESETS = {
  'conv.groupVideo': ['mp4', 'hevc-mp4', 'mkv', 'hevc-mkv', 'mov', 'webm', 'avi', 'wmv', 'flv', '3gp', 'gif'],
  'conv.groupDevice': ['iphone', 'ipad', 'android-phone', 'android-tablet'],
  'conv.groupAudio': ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'aiff', 'mka']
};
const AUDIO_PRESETS = new Set(CONV_PRESETS['conv.groupAudio']);
const SITES = [
  { name: 'YouTube', url: 'https://www.youtube.com', color: '#ff0033', l: '▶' },
  { name: 'YouTube Music', url: 'https://music.youtube.com', color: '#e91e63', l: '♪' },
  { name: 'TikTok', url: 'https://www.tiktok.com', color: '#111111', l: 'T' },
  { name: 'Instagram', url: 'https://www.instagram.com', color: '#d62976', l: 'I' },
  { name: 'Facebook', url: 'https://www.facebook.com/watch', color: '#1877f2', l: 'f' },
  { name: 'X', url: 'https://x.com', color: '#000000', l: 'X' },
  { name: 'Vimeo', url: 'https://vimeo.com/watch', color: '#1ab7ea', l: 'V' },
  { name: 'Dailymotion', url: 'https://www.dailymotion.com', color: '#0d0d0d', l: 'D' },
  { name: 'SoundCloud', url: 'https://soundcloud.com/discover', color: '#ff5500', l: 'S' },
  { name: 'Twitch', url: 'https://www.twitch.tv', color: '#9146ff', l: 'T' },
  { name: 'Reddit', url: 'https://www.reddit.com', color: '#ff4500', l: 'R' },
  { name: 'Bilibili', url: 'https://www.bilibili.tv', color: '#00a1d6', l: 'B' }
];
const VIDEO_URL_RE = [
  /youtube\.com\/(watch|shorts\/|live\/|playlist)/i, /youtu\.be\//i, /music\.youtube\.com\/(watch|playlist)/i,
  /tiktok\.com\/@[^/]+\/(video|photo)\//i, /instagram\.com\/(p|reel|reels|tv)\//i,
  /(twitter|x)\.com\/[^/]+\/status\//i, /vimeo\.com\/\d+/i, /dailymotion\.com\/video\//i,
  /facebook\.com\/(.+\/videos\/|watch\/?\?v=|reel\/)/i, /fb\.watch\//i, /soundcloud\.com\/[^/]+\/[^/?]+/i,
  /twitch\.tv\/(videos\/|[^/]+\/clip\/)|clips\.twitch\.tv/i, /reddit\.com\/r\/[^/]+\/comments\//i, /bilibili\.(com|tv)\/.*video/i
];

// ===================================================================== durum
const state = {
  settings: {},
  theme: 'dark',
  bin: { status: 'pending' },
  update: { status: 'idle' },
  vault: { hasPassword: false, unlocked: false },
  downloads: new Map(),
  placeholders: new Map(),
  conversions: new Map(),
  page: 'downloads',
  dlTab: 'active',
  dlSearch: '',
  opts: { cut: false, subs: false, private: false },
  vaultFiles: [],
  platform: 'win32',
  version: ''
};

// ===================================================================== yardımcılar
function t(key, vars) {
  const dict = I18N[state.settings.language] || I18N.tr;
  let s = dict[key] ?? I18N.tr[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return s;
}

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'svg') el.innerHTML = v; // yalnızca sabit ikonlar
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function ic(name, size) {
  return h('i', { class: 'ic', svg: iconSvg(name, size) });
}

function iconBtn(name, title, onClick, extra = '') {
  return h('button', { class: `icon-btn ghost sm ${extra}`, title, 'aria-label': title, onclick: onClick }, ic(name, 17));
}

function hydrateIcons(root = document) {
  $$('i[data-icon]', root).forEach((el) => {
    el.innerHTML = iconSvg(el.dataset.icon, Number(el.dataset.size) || 18);
    el.removeAttribute('data-icon');
  });
}

function applyI18n(root = document) {
  $$('[data-i18n]', root).forEach((el) => (el.textContent = t(el.dataset.i18n)));
  $$('[data-i18n-placeholder]', root).forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder)));
  $$('[data-i18n-title]', root).forEach((el) => (el.title = t(el.dataset.i18nTitle)));
  document.documentElement.lang = state.settings.language || 'tr';
}

function fmtBytes(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

function fmtDur(sec) {
  if (!sec && sec !== 0) return '';
  sec = Math.max(0, Math.round(sec));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = sec % 60;
  const p = (x) => String(x).padStart(2, '0');
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const lang = state.settings.language === 'en' ? 'en-US' : 'tr-TR';
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function validTime(s) {
  if (!s || !String(s).trim()) return true;
  return /^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(String(s).trim());
}

function cleanError(err) {
  const msg = String((err && err.message) || err || '');
  return msg.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

function isUrl(s) {
  return /^https?:\/\/\S+$/i.test(String(s).trim());
}

const SITE_NAMES = {
  youtube: 'YouTube', youtubetab: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook',
  twitter: 'X', vimeo: 'Vimeo', dailymotion: 'Dailymotion', soundcloud: 'SoundCloud', twitchvod: 'Twitch',
  twitchclips: 'Twitch', twitchstream: 'Twitch', reddit: 'Reddit', bilibili: 'Bilibili', biliintl: 'Bilibili'
};

function siteName(it) {
  const key = String(it.extractor || '').toLowerCase();
  if (SITE_NAMES[key]) return SITE_NAMES[key];
  if (key && key !== 'generic') return it.extractor;
  return hostOf(it.url);
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function call(channel, ...args) {
  try {
    return await api.invoke(channel, ...args);
  } catch (err) {
    toast(cleanError(err) || t('err.generic'), 'error');
    throw err;
  }
}

// ===================================================================== toast / menü / modal
function toast(msg, kind = 'info', action) {
  const iconName = { ok: 'check', warn: 'alert', error: 'alert', info: 'info' }[kind] || 'info';
  const el = h('div', { class: `toast ${kind}` }, ic(iconName, 18), h('span', { text: msg }));
  if (action) {
    el.append(h('button', { class: 'btn primary sm', onclick: () => { action.run(); close(); } }, action.label));
  }
  el.append(iconBtn('x', t('common.close'), () => close(), 'xs'));
  $('#toasts').append(el);
  let timer = setTimeout(close, action ? 9000 : 4200);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => (timer = setTimeout(close, 2500)));
  function close() {
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
  }
}

function openMenu(anchor, entries) {
  const menu = $('#ctxMenu');
  menu.replaceChildren();
  for (const e of entries) {
    if (e === '-') {
      menu.append(h('hr'));
      continue;
    }
    menu.append(h('button', { class: e.danger ? 'danger' : '', onclick: () => { closeMenu(); e.run(); } }, ic(e.icon, 16), e.label));
  }
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let x = r.right - mw;
  let y = r.bottom + 6;
  if (y + mh > window.innerHeight - 10) y = r.top - mh - 6;
  menu.style.left = `${Math.max(10, x)}px`;
  menu.style.top = `${Math.max(10, y)}px`;
}
function closeMenu() {
  $('#ctxMenu').hidden = true;
}

let modalOnClose = null;
function openModal({ title, icon, body, foot, narrow, onClose }) {
  const m = $('#modal');
  const titleEl = $('#modalTitle');
  titleEl.replaceChildren(icon ? ic(icon, 20) : '', h('span', { text: title }));
  $('#modalBody').replaceChildren(body);
  $('#modalFoot').replaceChildren(...(foot || []));
  $('.modal', m).classList.toggle('narrow', !!narrow);
  m.hidden = false;
  modalOnClose = onClose || null;
  const first = $('#modalBody input');
  if (first) setTimeout(() => first.focus(), 30);
}
function closeModal() {
  $('#modal').hidden = true;
  const cb = modalOnClose;
  modalOnClose = null;
  if (cb) cb();
}

function confirmDialog(message, { danger = false, okLabel } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      closeModal();
      resolve(v);
    };
    openModal({
      title: t('confirm.title'),
      icon: danger ? 'alert' : 'info',
      narrow: true,
      body: h('p', { text: message, style: 'margin:4px 0 6px' }),
      foot: [
        h('button', { class: 'btn ghost sm', onclick: () => finish(false) }, t('common.cancel')),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'} sm`, onclick: () => finish(true) }, okLabel || t('common.confirm'))
      ],
      onClose: () => finish(false)
    });
  });
}

// ===================================================================== tema & ayarlar
function setTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
}

async function saveSettings(patch, { silent = true } = {}) {
  Object.assign(state.settings, patch);
  state.settings = await call('settings:set', patch);
  if (!silent) toast(t('common.save'), 'ok');
  return state.settings;
}

// ===================================================================== gezinme
function showPage(page) {
  state.page = page;
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
  closePopover();
  closeMenu();
  if (page === 'vault') renderVault();
  if (page === 'settings') renderSettings();
  if (page === 'downloads') setTimeout(() => $('#urlInput').focus(), 30);
}

// ===================================================================== motor kartı
function renderEngine() {
  const b = state.bin;
  const card = $('#engineCard');
  card.className = `engine-card ${b.status}`;
  card.replaceChildren();
  let text;
  if (b.status === 'ready') text = t('bin.ready');
  else if (b.status === 'error') text = t('bin.error');
  else if (b.step === 'yt-dlp') text = t('bin.ytdlp', { p: Math.round((b.progress || 0) * 100) });
  else if (b.step === 'ffmpeg') text = t('bin.ffmpeg');
  else text = t('bin.pending');
  const row = h('div', { class: 'row', title: text },
    b.status === 'pending' ? h('span', { class: 'spinner' }) : h('span', { class: 'dot' }),
    h('span', { class: 'txt', text }));
  card.append(row);
  if (b.status === 'ready' && b.ytdlp) card.append(h('div', { class: 'ver', text: `yt-dlp ${b.ytdlp}` }));
  if (b.status === 'error') {
    card.append(h('div', { class: 'ver', text: b.error || '' }));
    card.append(h('button', { class: 'btn secondary sm', onclick: () => api.invoke('bin:retry') }, ic('retry', 15), t('bin.retry')));
  }
}

// ===================================================================== uygulama güncellemesi
function renderUpdate() {
  const u = state.update;
  const card = $('#updateCard');
  const show = u.status === 'ready' || u.status === 'available';
  card.hidden = !show;
  if (!show) return;
  const title = t(u.status === 'ready' ? 'upd.ready' : 'upd.available', { v: u.version });
  card.title = title;
  card.replaceChildren(ic(u.status === 'ready' ? 'sparkle' : 'external', 16),
    h('span', { class: 'txt' }, h('b', { text: title }), h('small', { text: t(u.status === 'ready' ? 'upd.restart' : 'upd.openPage') })));
}

async function applyUpdate() {
  const u = state.update;
  if (u.status === 'available') return api.invoke('shell:external', u.page);
  if ((await api.invoke('update:install')) === 'BUSY') toast(t('upd.busy'), 'warn');
}

function updateRow() {
  const u = state.update;
  const text = {
    checking: t('upd.checking'),
    latest: t('upd.latest'),
    downloading: t('upd.downloading', { v: u.version, p: u.percent }),
    ready: t('upd.ready', { v: u.version }),
    available: t('upd.available', { v: u.version }),
    error: t('upd.error'),
    off: t('upd.off')
  }[u.status];
  const go = u.status === 'ready' || u.status === 'available';
  const btn = go
    ? h('button', { class: 'btn primary sm', onclick: applyUpdate }, ic(u.status === 'ready' ? 'sparkle' : 'external', 15), t(u.status === 'ready' ? 'upd.restart' : 'upd.openPage'))
    : h('button', { class: 'btn secondary sm', disabled: ['checking', 'downloading', 'off'].includes(u.status), onclick: () => api.invoke('update:check') }, ic('retry', 15), t('upd.check'));
  return h('div', { class: 'set-row', id: 'updateRow' },
    h('div', { class: 'lbl' }, h('div', { text: t('upd.title') }), text ? h('small', { text }) : null),
    h('div', { class: 'ctl' }, btn));
}

// ===================================================================== format seçici
function formatLabel() {
  const s = state.settings;
  if (s.mode === 'audio') {
    const f = s.audioFormat || 'mp3';
    return { icon: 'music', text: `${f.toUpperCase()} · ${LOSSLESS.has(f) ? t('fmt.lossless') : `${s.audioBitrate} kbps`}` };
  }
  const q = QUALITIES.find((x) => x[0] === s.videoQuality);
  const ql = !q || q[0] === 'best' ? t('q.best') : q[1];
  return { icon: 'film', text: `${(s.videoFormat || 'mp4').toUpperCase()} · ${ql}` };
}

function renderFormatChips() {
  const { icon, text } = formatLabel();
  for (const chip of [$('#formatChip'), $('#bwFormatChip')]) {
    chip.replaceChildren(ic(icon, 16), h('span', { text }), h('span', { class: 'chev', svg: iconSvg('chevron', 15) }));
  }
}

let popAnchor = null;
function openPopover(anchor) {
  const pop = $('#fmtPopover');
  if (!pop.hidden && popAnchor === anchor) return closePopover();
  popAnchor = anchor;
  anchor.classList.add('open');
  buildPopover();
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  let x = r.left;
  if (x + w > window.innerWidth - 12) x = window.innerWidth - w - 12;
  let y = r.bottom + 8;
  if (y + pop.offsetHeight > window.innerHeight - 12) y = Math.max(12, r.top - pop.offsetHeight - 8);
  pop.style.left = `${x}px`;
  pop.style.top = `${y}px`;
}

function closePopover() {
  $('#fmtPopover').hidden = true;
  $$('.format-chip').forEach((c) => c.classList.remove('open'));
  popAnchor = null;
}

function buildPopover() {
  const pop = $('#fmtPopover');
  const s = state.settings;
  const set = async (patch) => {
    await saveSettings(patch);
    renderFormatChips();
    buildPopover();
    document.dispatchEvent(new CustomEvent('format-changed'));
  };
  const seg = h('div', { class: 'seg' },
    h('button', { class: s.mode !== 'audio' ? 'on' : '', onclick: () => set({ mode: 'video' }) }, ic('film', 16), t('fmt.video')),
    h('button', { class: s.mode === 'audio' ? 'on' : '', onclick: () => set({ mode: 'audio' }) }, ic('music', 16), t('fmt.audio')));
  const sections = [seg];
  if (s.mode === 'audio') {
    sections.push(h('div', { class: 'pop-section' }, h('h4', { text: t('fmt.format') }),
      h('div', { class: 'chips' }, AUDIO_FORMATS.map((f) =>
        h('button', { class: `chip ${s.audioFormat === f ? 'on' : ''}`, onclick: () => set({ audioFormat: f }) }, f.toUpperCase())))));
    const lossless = LOSSLESS.has(s.audioFormat);
    sections.push(h('div', { class: 'pop-section' }, h('h4', { text: t('fmt.bitrate') }),
      h('div', { class: 'chips' }, BITRATES.map((b) =>
        h('button', {
          class: `chip ${!lossless && s.audioBitrate === b ? 'on' : ''}`,
          disabled: lossless,
          onclick: () => set({ audioBitrate: b })
        }, b, h('small', { text: 'kbps' }))))));
  } else {
    sections.push(h('div', { class: 'pop-section' }, h('h4', { text: t('fmt.format') }),
      h('div', { class: 'chips cols-3', style: 'grid-template-columns:repeat(5,1fr)' }, VIDEO_FORMATS.map((f) =>
        h('button', { class: `chip ${s.videoFormat === f ? 'on' : ''}`, onclick: () => set({ videoFormat: f }) }, f.toUpperCase())))));
    sections.push(h('div', { class: 'pop-section' }, h('h4', { text: t('fmt.quality') }),
      h('div', { class: 'chips cols-3' }, QUALITIES.map(([v, label, sub]) =>
        h('button', { class: `chip ${s.videoQuality === v ? 'on' : ''}`, onclick: () => set({ videoQuality: v }) },
          v === 'best' ? t('q.best') : label, sub ? h('small', { text: v === 'best' ? '' : sub }) : null)))));
  }
  pop.replaceChildren(...sections);
}

// ===================================================================== indirme akışı
function currentOpts() {
  const s = state.settings;
  return {
    mode: s.mode === 'audio' ? 'audio' : 'video',
    format: s.mode === 'audio' ? s.audioFormat : s.videoFormat,
    quality: s.videoQuality,
    bitrate: s.audioBitrate,
    subtitles: state.opts.subs,
    private: state.opts.private,
    cut: state.opts.cut ? { start: $('#cutStart').value.trim(), end: $('#cutEnd').value.trim() } : null
  };
}

function checkReady() {
  if (state.bin.status !== 'ready') {
    toast(t('bin.notReady'), 'warn');
    return false;
  }
  return true;
}

function checkOpts() {
  if (state.opts.cut && (!validTime($('#cutStart').value) || !validTime($('#cutEnd').value))) {
    toast(t('dl.badCut'), 'error');
    return false;
  }
  if (state.opts.private && !state.vault.hasPassword) {
    toast(t('dl.needVault'), 'warn', { label: t('nav.vault'), run: () => showPage('vault') });
    return false;
  }
  return true;
}

async function submitInput(text) {
  text = String(text || '').trim();
  if (!text) {
    toast(t('dl.emptyUrl'), 'warn');
    return;
  }
  if (!checkReady() || !checkOpts()) return;
  const lines = text.split(/\s*[\r\n]+\s*/).filter(Boolean);
  if (lines.length > 1 && lines.every(isUrl)) {
    lines.forEach((l) => analyzeAndAdd(l));
  } else {
    analyzeAndAdd(text.replace(/\s+/g, ' '));
  }
  $('#urlInput').value = '';
  $('#urlClear').hidden = true;
  if (state.page === 'downloads' && state.dlTab !== 'active') setDlTab('active');
}

async function analyzeAndAdd(input) {
  const opts = currentOpts();
  const phId = `ph-${Math.random().toString(36).slice(2)}`;
  state.placeholders.set(phId, { id: phId, url: input, status: 'fetching', createdAt: Date.now(), placeholder: true });
  renderDownloads();
  try {
    const res = await api.invoke('dl:analyze', input);
    state.placeholders.delete(phId);
    renderDownloads();
    if (res.type === 'video') {
      if (res.isLive) toast(t('dl.liveWarn'), 'warn');
      await call('dl:add', [{ url: res.url, title: res.title, thumbnail: res.thumbnail, duration: res.duration, extractor: res.extractor }], opts);
      toast(t('dl.added', { title: opts.private ? '🔒' : res.title }), 'ok');
    } else {
      openPlaylistModal(res, opts);
    }
  } catch (err) {
    state.placeholders.delete(phId);
    renderDownloads();
    toast(cleanError(err), 'error');
  }
}

function openPlaylistModal(res, opts) {
  const entries = res.entries || [];
  const selected = new Set(res.type === 'search' ? [] : entries.map((_, i) => i).filter((i) => !entries[i].isList));
  const countBtn = h('button', { class: 'btn primary sm' });
  const allBox = h('input', { type: 'checkbox' });
  const list = h('div', { class: 'pl-list' });

  const sync = () => {
    countBtn.replaceChildren(ic('download', 16), t('pl.download', { n: selected.size }));
    countBtn.disabled = selected.size === 0;
    const selectable = entries.filter((e) => !e.isList).length;
    allBox.checked = selectable > 0 && selected.size === selectable;
    $$('.pl-row', list).forEach((row) => {
      const i = Number(row.dataset.i);
      row.classList.toggle('sel', selected.has(i));
      const cb = $('input', row);
      if (cb) cb.checked = selected.has(i);
    });
  };

  entries.forEach((e, i) => {
    const thumb = h('div', { class: 'thumb' }, e.thumbnail ? h('img', { src: e.thumbnail, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (ev) => ev.target.remove() }) : ic('film', 20),
      e.duration ? h('span', { class: 'dur', text: fmtDur(e.duration) }) : null);
    const row = h('div', { class: 'pl-row', dataset: { i: String(i) } },
      e.isList
        ? h('span')
        : h('label', { class: 'check', onclick: (ev) => ev.stopPropagation() },
          h('input', { type: 'checkbox', onchange: (ev) => { ev.target.checked ? selected.add(i) : selected.delete(i); sync(); } }),
          h('span', { class: 'box', svg: iconSvg('check', 14) })),
      h('span', { class: 'idx', text: String(i + 1) }),
      thumb,
      h('div', { class: 't' }, h('div', { text: e.title, title: e.title }), h('small', { text: [e.uploader, hostOf(e.url)].filter(Boolean).join(' · ') })),
      e.isList ? h('button', { class: 'btn secondary sm', onclick: (ev) => { ev.stopPropagation(); closeModal(); analyzeAndAdd(e.url); } }, ic('list', 15), t('pl.open')) : h('span'));
    if (!e.isList) {
      row.addEventListener('click', () => {
        selected.has(i) ? selected.delete(i) : selected.add(i);
        sync();
      });
    }
    list.append(row);
  });

  allBox.addEventListener('change', () => {
    selected.clear();
    if (allBox.checked) entries.forEach((e, i) => !e.isList && selected.add(i));
    sync();
  });

  const fmt = formatLabel();
  const body = h('div', null,
    h('div', { class: 'pl-toolbar' },
      h('label', { class: 'check' }, allBox, h('span', { class: 'box', svg: iconSvg('check', 14) }), t('pl.selectAll')),
      h('span', { class: 'muted', text: t('pl.items', { n: entries.length }) })),
    entries.length ? list : h('p', { class: 'muted', text: t('pl.none') }));

  countBtn.addEventListener('click', async () => {
    const chosen = entries.filter((_, i) => selected.has(i));
    if (!chosen.length) return;
    closeModal();
    const playlistTitle = res.type === 'playlist' ? res.title : null;
    const latest = { ...currentOpts(), private: opts.private, cut: opts.cut, subtitles: opts.subtitles };
    await call('dl:add', chosen.map((e) => ({ url: e.url, title: e.title, thumbnail: e.thumbnail, duration: e.duration })), { ...latest, playlistTitle });
    toast(t('dl.addedMany', { n: chosen.length }), 'ok');
    setDlTab('active');
  });

  const chip = h('button', { class: 'format-chip', onclick: (ev) => openPopover(ev.currentTarget) }, ic(fmt.icon, 16), h('span', { text: fmt.text }), h('span', { class: 'chev', svg: iconSvg('chevron', 15) }));
  const onFmt = () => {
    const f = formatLabel();
    chip.replaceChildren(ic(f.icon, 16), h('span', { text: f.text }), h('span', { class: 'chev', svg: iconSvg('chevron', 15) }));
  };
  document.addEventListener('format-changed', onFmt);

  openModal({
    title: res.type === 'search' ? `${t('pl.search')}: ${res.title}` : `${t('pl.playlist')}: ${res.title}`,
    icon: res.type === 'search' ? 'search' : 'list',
    body,
    foot: [
      h('div', { class: 'grow' }, t('pl.saveAs'), chip),
      h('button', { class: 'btn ghost sm', onclick: closeModal }, t('common.cancel')),
      countBtn
    ],
    onClose: () => {
      document.removeEventListener('format-changed', onFmt);
      closePopover();
    }
  });
  sync();
}

// ===================================================================== indirme listesi
function setDlTab(tab) {
  state.dlTab = tab;
  $$('[data-dltab]').forEach((b) => b.classList.toggle('active', b.dataset.dltab === tab));
  $('#toolsActive').hidden = tab !== 'active';
  $('#toolsDone').hidden = tab !== 'done';
  renderDownloads();
}

function tabOf(it) {
  return it.status === 'done' ? 'done' : 'active';
}

function sortedDownloads() {
  return [...state.downloads.values()].sort((a, b) => (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt));
}

function renderDownloads() {
  const list = $('#dlList');
  const all = sortedDownloads();
  const active = all.filter((x) => x.status !== 'done').sort((a, b) => b.createdAt - a.createdAt);
  const done = all.filter((x) => x.status === 'done');
  const ph = [...state.placeholders.values()];
  $('#cntActive').textContent = active.length + ph.length;
  $('#cntDone').textContent = done.length;

  const running = active.filter((x) => ['queued', 'downloading', 'processing'].includes(x.status)).length + ph.length;
  const badge = $('#badgeDl');
  badge.hidden = running === 0;
  badge.textContent = running;

  let shown;
  if (state.dlTab === 'active') shown = [...ph, ...active];
  else {
    const q = state.dlSearch.toLowerCase();
    shown = q ? done.filter((x) => `${x.title} ${x.url} ${x.extractor || ''}`.toLowerCase().includes(q)) : done;
  }

  const existing = new Map($$('.item', list).map((el) => [el.dataset.id, el]));
  const frag = [];
  const created = [];
  for (const it of shown) {
    let el = existing.get(it.id);
    if (el) existing.delete(it.id);
    else created.push((el = createDlRow(it)));
    updateDlRow(el, it);
    frag.push(el);
  }
  // Toplu eklemede (ör. 1000+ öğelik playlist) satır giriş animasyonu atlanır.
  if (created.length > 8) created.forEach((el) => (el.style.animation = 'none'));
  existing.forEach((el) => el.remove());
  frag.forEach((el, i) => {
    if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
  });

  $('#dlEmpty').hidden = !(state.dlTab === 'active' && shown.length === 0);
  const doneEmpty = $('#dlDoneEmpty');
  doneEmpty.hidden = !(state.dlTab === 'done' && shown.length === 0);
  $('p', doneEmpty).textContent = state.dlSearch ? t('dl.noMatch') : t('dl.doneEmpty');
}

function thumbEl(it) {
  const wrap = h('div', { class: 'thumb' });
  const fallback = () => wrap.prepend(ic(it.mode === 'audio' ? 'music' : 'film', 24));
  if (it.thumbnail && !it.private) {
    wrap.append(h('img', { src: it.thumbnail, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.remove(); fallback(); } }));
  } else if (it.private) {
    wrap.append(ic('lock', 24));
  } else fallback();
  if (it.duration) wrap.append(h('span', { class: 'dur', text: fmtDur(it.duration) }));
  wrap.append(h('span', { class: 'play-over', svg: iconSvg('play', 28) }));
  return wrap;
}

function createDlRow(it) {
  const el = h('div', { class: 'item', dataset: { id: it.id } });
  el._r = {
    thumb: h('div'),
    title: h('div', { class: 'item-title' }),
    meta: h('div', { class: 'item-meta' }),
    progress: h('div', { class: 'progress' }, h('div', { class: 'fill' })),
    status: h('div', { class: 'item-status' }),
    actions: h('div', { class: 'item-actions' })
  };
  el.append(el._r.thumb, h('div', { class: 'item-body' }, el._r.title, el._r.meta, el._r.progress, el._r.status), el._r.actions);
  el.addEventListener('dblclick', () => {
    const cur = state.downloads.get(it.id);
    if (cur && cur.status === 'done') openFile(cur);
  });
  return el;
}

function updateDlRow(el, it) {
  const r = el._r;
  el.className = `item ${it.status}`;
  if (it.placeholder) {
    if (!el._ph) {
      el._ph = true;
      r.thumb.replaceWith((r.thumb = h('div', { class: 'thumb' }, h('span', { class: 'spinner' }))));
      r.title.textContent = it.url;
      r.meta.replaceChildren(h('span', { class: 'tag accent', text: hostOf(it.url) || 'search' }));
      r.progress.className = 'progress indeterminate';
      r.status.replaceChildren(h('span', { text: t('dl.analyzing') }));
    }
    return;
  }

  const thumbKey = `${it.thumbnail}|${it.duration}|${it.private}`;
  if (el._thumbKey !== thumbKey) {
    el._thumbKey = thumbKey;
    const nt = thumbEl(it);
    nt.addEventListener('click', () => {
      const cur = state.downloads.get(it.id);
      if (cur && cur.status === 'done') openFile(cur);
    });
    r.thumb.replaceWith(nt);
    r.thumb = nt;
  }

  const title = it.private ? t('dl.privateItem') : it.title || it.url;
  if (r.title.textContent !== title) {
    r.title.textContent = title;
    r.title.title = title;
  }

  // meta
  const fmt = (it.format || '').toUpperCase();
  const q = it.mode === 'audio'
    ? (LOSSLESS.has(it.format) ? '' : `${it.bitrate} kbps`)
    : (it.quality === 'best' ? t('q.best') : (QUALITIES.find((x) => x[0] === it.quality) || [])[1] || '');
  const metaKey = `${it.extractor}|${fmt}|${q}|${it.fileSize}|${it.cut ? 1 : 0}|${it.subtitles}|${it.finishedAt}|${it.status}|${it.private}`;
  if (el._metaKey !== metaKey) {
    el._metaKey = metaKey;
    const parts = [];
    if (it.private) parts.push(h('span', { class: 'tag accent' }, ic('lock', 12), t('dl.private')));
    else if (siteName(it)) parts.push(h('span', { class: 'tag', text: siteName(it) }));
    parts.push(h('span', { class: 'tag accent' }, ic(it.mode === 'audio' ? 'music' : 'film', 12), `${fmt}${q ? ` · ${q}` : ''}`));
    if (it.cut) parts.push(h('span', { class: 'tag' }, ic('scissors', 12), `${it.cut.start || '0:00'} – ${it.cut.end || '∞'}`));
    if (it.subtitles) parts.push(h('span', { class: 'tag' }, ic('cc', 12)));
    if (it.playlistTitle) parts.push(h('span', { class: 'tag', title: it.playlistTitle }, ic('list', 12)));
    if (it.status === 'done') {
      if (it.fileSize) parts.push(h('span', { text: fmtBytes(it.fileSize) }));
      parts.push(h('span', { class: 'dot-sep' }), h('span', { text: fmtDate(it.finishedAt) }));
    }
    r.meta.replaceChildren(...parts);
  }

  // ilerleme
  const showBar = it.status !== 'done';
  r.progress.hidden = !showBar;
  if (showBar) {
    // Kayan animasyon yalnızca o an inen (boyutu henüz bilinmeyen) veya işlenen öğede; sıradakiler sabit durur.
    const indet = it.status === 'processing' || (it.status === 'downloading' && !it.total);
    r.progress.className = `progress ${indet ? 'indeterminate' : ''} ${it.status === 'paused' || it.status === 'canceled' ? 'paused' : ''} ${it.status === 'error' ? 'error' : ''}`;
    $('.fill', r.progress).style.width = `${it.status === 'error' ? 100 : Math.max(0, Math.min(100, it.progress || 0))}%`;
  }

  // durum satırı
  let statusNodes;
  let cls = 'item-status';
  switch (it.status) {
    case 'queued':
      statusNodes = [h('span', { text: t('status.queued') })];
      break;
    case 'downloading': {
      const bits = [`${(it.progress || 0).toFixed(1)}%`];
      if (it.total) bits.push(`${fmtBytes(it.downloaded)} / ${fmtBytes(it.total)}`);
      if (it.speed) bits.push(`${fmtBytes(it.speed)}/s`);
      if (it.eta !== null && it.eta !== undefined && it.eta > 0) bits.push(t('status.left', { t: fmtDur(it.eta) }));
      if (it.phase > 0 && it.mode === 'video') bits.push(`(${t('status.audioPhase')})`);
      statusNodes = [h('span', { text: bits.join('  ·  ') })];
      break;
    }
    case 'processing':
      statusNodes = [h('span', { class: 'spinner' }), h('span', { text: t(`pp.${it.ppName}`) === `pp.${it.ppName}` ? t('pp.default') : t(`pp.${it.ppName}`) })];
      break;
    case 'paused':
      statusNodes = [h('span', { text: `${t('status.paused')}${it.progress ? ` · ${(it.progress || 0).toFixed(1)}%` : ''}` })];
      break;
    case 'error':
      cls += ' error';
      statusNodes = [ic('alert', 14), h('span', { text: it.error || t('status.error'), title: it.error || '' })];
      break;
    case 'canceled':
      statusNodes = [h('span', { text: t('status.canceled') })];
      break;
    case 'done':
      cls += ' done';
      statusNodes = [ic('check', 14), h('span', { text: t('status.done') })];
      break;
    default:
      statusNodes = [];
  }
  r.status.className = cls;
  r.status.replaceChildren(...statusNodes);
  r.status.hidden = it.status === 'done';

  // eylemler
  if (el._actKey !== it.status) {
    el._actKey = it.status;
    r.actions.replaceChildren(...dlActions(it));
  }
}

function dlActions(it) {
  const id = it.id;
  const cur = () => state.downloads.get(id) || it;
  switch (it.status) {
    case 'queued':
    case 'downloading':
    case 'processing':
      return [
        iconBtn('pause', t('act.pause'), () => api.invoke('dl:pause', id)),
        iconBtn('x', t('act.cancel'), () => api.invoke('dl:cancel', id), 'danger')
      ];
    case 'paused':
      return [
        iconBtn('play', t('act.resume'), () => api.invoke('dl:resume', id), 'accent'),
        iconBtn('x', t('act.cancel'), () => api.invoke('dl:cancel', id), 'danger')
      ];
    case 'error':
    case 'canceled':
      return [
        iconBtn('retry', t('act.retry'), () => api.invoke('dl:retry', id), 'accent'),
        iconBtn('trash', t('act.remove'), () => api.invoke('dl:remove', id, false), 'danger')
      ];
    case 'done':
      return [
        iconBtn('play', t('act.open'), () => openFile(cur()), 'accent'),
        iconBtn('folder', t('act.folder'), () => showInFolder(cur())),
        iconBtn('more', t('act.more'), (ev) => openMenu(ev.currentTarget, [
          { icon: 'convert', label: t('act.convert'), run: () => sendToConverter(cur()) },
          { icon: 'lock', label: t('act.toVault'), run: () => moveToVault(cur()) },
          { icon: 'copy', label: t('act.copyLink'), run: () => copyText(cur().url) },
          { icon: 'external', label: t('act.openSource'), run: () => api.invoke('shell:external', cur().url) },
          { icon: 'retry', label: t('act.redownload'), run: () => { api.invoke('dl:retry', id); setDlTab('active'); } },
          '-',
          { icon: 'x', label: t('act.remove'), run: () => api.invoke('dl:remove', id, false) },
          { icon: 'trash', label: t('act.deleteFile'), danger: true, run: () => deleteWithFile(cur()) }
        ]))
      ];
    default:
      return [];
  }
}

// "İndiriliyor" listesini toplu temizleme menüsü
function openClearMenu(anchor) {
  const active = [...state.downloads.values()].filter((x) => x.status !== 'done');
  const count = (...st) => active.filter((x) => st.includes(x.status)).length;
  const failed = count('error', 'canceled');
  const paused = count('paused');
  const queued = count('queued');
  if (!active.length) return toast(t('dl.nothingToClear'), 'info');

  const run = async (statuses, n, ask) => {
    if (ask && !(await confirmDialog(t('dl.clearConfirm', { n }), { danger: true, okLabel: t('dl.clearBtn') }))) return;
    try {
      const removed = await api.invoke('dl:clearActive', statuses);
      toast(t('dl.cleared', { n: removed }), 'ok');
    } catch (err) {
      toast(cleanError(err), 'error');
    }
  };
  const entries = [];
  if (failed) entries.push({ icon: 'alert', label: t('dl.clearFailed', { n: failed }), run: () => run(['error', 'canceled'], failed, false) });
  if (paused) entries.push({ icon: 'pause', label: t('dl.clearPaused', { n: paused }), run: () => run(['paused'], paused, true) });
  if (queued) entries.push({ icon: 'list', label: t('dl.clearQueued', { n: queued }), run: () => run(['queued'], queued, true) });
  if (entries.length) entries.push('-');
  entries.push({ icon: 'trash', label: t('dl.clearAll', { n: active.length }), danger: true, run: () => run(null, active.length, true) });
  openMenu(anchor, entries);
}

async function openFile(it) {
  if (!it.filePath || !(await api.invoke('shell:exists', it.filePath))) return toast(t('err.notFound'), 'error');
  const err = await api.invoke('shell:open', it.filePath);
  if (err) toast(err, 'error');
}

async function showInFolder(it) {
  const r = await api.invoke('shell:show', it.filePath);
  if (r === 'NOT_FOUND') toast(t('err.notFound'), 'error');
}

async function sendToConverter(it) {
  if (!it.filePath || !(await api.invoke('shell:exists', it.filePath))) return toast(t('err.notFound'), 'error');
  await call('conv:add', [it.filePath]);
  toast(t('conv.sent'), 'ok', { label: t('nav.converter'), run: () => showPage('converter') });
}

async function moveToVault(it) {
  if (!state.vault.hasPassword) {
    toast(t('dl.needVault'), 'warn', { label: t('nav.vault'), run: () => showPage('vault') });
    return;
  }
  try {
    await api.invoke('dl:toVault', it.id);
    toast(t('vault.moved'), 'ok');
  } catch (err) {
    toast(cleanError(err) === 'NOT_FOUND' ? t('err.notFound') : cleanError(err), 'error');
  }
}

async function deleteWithFile(it) {
  if (await confirmDialog(t('confirm.deleteFile', { title: it.title }), { danger: true, okLabel: t('common.delete') })) {
    api.invoke('dl:remove', it.id, true);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('common.copied'), 'ok');
  } catch {
    /* yoksay */
  }
}

// ===================================================================== dönüştürücü
function buildConverterControls() {
  const presetSel = $('#convPreset');
  presetSel.replaceChildren(...Object.entries(CONV_PRESETS).map(([group, keys]) =>
    h('optgroup', { label: t(group) }, keys.map((k) => h('option', { value: k, text: t(`p.${k}`) })))));
  presetSel.value = state.settings.convPreset || 'mp4';

  const heightSel = $('#convHeight');
  heightSel.replaceChildren(...[['', t('conv.resSource')], ['2160', '4K (2160p)'], ['1440', '2K (1440p)'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p'], ['240', '240p']]
    .map(([v, l]) => h('option', { value: v, text: l })));
  heightSel.value = state.settings.convHeight || '';

  const brSel = $('#convBitrate');
  brSel.replaceChildren(...BITRATES.map((b) => h('option', { value: b, text: `${b} kbps` })));
  brSel.value = state.settings.convBitrate || '192';
  syncConvControls();
  renderConvDir();
}

function syncConvControls() {
  const p = $('#convPreset').value;
  const audio = AUDIO_PRESETS.has(p);
  $('#convHeight').disabled = audio;
  $('#convBitrate').disabled = !audio || ['wav', 'flac', 'aiff', 'mka'].includes(p);
}

function renderConvDir() {
  const d = state.settings.convertDir;
  $('#convDir').textContent = d ? `‎${d}‎` : t('conv.sameDir');
  $('#convDir').title = d || '';
  $('#convDirReset').hidden = !d;
}

function convOpts() {
  return {
    preset: $('#convPreset').value,
    height: $('#convHeight').disabled ? '' : $('#convHeight').value,
    bitrate: $('#convBitrate').value,
    cutStart: $('#convStart').value.trim(),
    cutEnd: $('#convEnd').value.trim()
  };
}

function startConversion(ids) {
  const o = convOpts();
  if (!validTime(o.cutStart) || !validTime(o.cutEnd)) return toast(t('dl.badCut'), 'error');
  if (!ids.length) return toast(t('conv.nothing'), 'warn');
  api.invoke('conv:start', ids, o);
  toast(t('conv.started', { n: ids.length }), 'ok');
}

function renderConversions() {
  const list = $('#convList');
  const items = [...state.conversions.values()].sort((a, b) => b.createdAt - a.createdAt);
  $('#cntConv').textContent = items.length;
  const busy = items.filter((x) => ['queued', 'converting'].includes(x.status)).length;
  $('#badgeConv').hidden = busy === 0;
  $('#badgeConv').textContent = busy;
  $('#convEmpty').hidden = items.length > 0;

  const existing = new Map($$('.item', list).map((el) => [el.dataset.id, el]));
  const order = [];
  for (const it of items) {
    let el = existing.get(it.id);
    if (el) existing.delete(it.id);
    else el = createConvRow(it);
    updateConvRow(el, it);
    order.push(el);
  }
  existing.forEach((el) => el.remove());
  order.forEach((el, i) => {
    if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
  });
}

function createConvRow(it) {
  const el = h('div', { class: 'item conv', dataset: { id: it.id } });
  el._r = {
    thumb: h('div', { class: 'thumb file-thumb' }, ic(/\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|ac3|amr|mka|ape|caf)$/i.test(it.name) ? 'music' : 'film', 24)),
    title: h('div', { class: 'item-title' }),
    meta: h('div', { class: 'item-meta' }),
    progress: h('div', { class: 'progress' }, h('div', { class: 'fill' })),
    status: h('div', { class: 'item-status' }),
    actions: h('div', { class: 'item-actions' })
  };
  el.append(el._r.thumb, h('div', { class: 'item-body' }, el._r.title, el._r.meta, el._r.progress, el._r.status), el._r.actions);
  return el;
}

function updateConvRow(el, it) {
  const r = el._r;
  el.className = `item conv ${it.status}`;
  r.title.textContent = it.name;
  r.title.title = it.input;
  const parts = [];
  if (it.size) parts.push(h('span', { text: fmtBytes(it.size) }));
  if (it.duration) parts.push(h('span', { class: 'dot-sep' }), h('span', { text: fmtDur(it.duration) }));
  if (it.preset) parts.push(h('span', { class: 'tag accent' }, ic('convert', 12), t(`p.${it.preset}`)));
  if (it.status === 'done' && it.outSize) parts.push(h('span', { text: `→ ${fmtBytes(it.outSize)}` }));
  r.meta.replaceChildren(...parts);

  const showBar = ['queued', 'converting'].includes(it.status);
  r.progress.hidden = !showBar;
  if (showBar) {
    r.progress.className = `progress ${it.status === 'converting' && !it.duration ? 'indeterminate' : ''}`;
    $('.fill', r.progress).style.width = `${it.progress || 0}%`;
  }
  let nodes;
  let cls = 'item-status';
  if (it.status === 'ready') nodes = [h('span', { text: t('conv.ready') })];
  else if (it.status === 'queued') nodes = [h('span', { text: t('conv.queued') })];
  else if (it.status === 'converting') nodes = [h('span', { text: `${t('conv.converting')} · ${(it.progress || 0).toFixed(1)}%${it.speed ? ` · ${it.speed}` : ''}` })];
  else if (it.status === 'done') {
    cls += ' done';
    nodes = [ic('check', 14), h('span', { text: `${t('conv.done')} · ${it.output ? it.output.split(/[\\/]/).pop() : ''}` })];
  } else if (it.status === 'error') {
    cls += ' error';
    nodes = [ic('alert', 14), h('span', { text: it.error || t('status.error'), title: it.error || '' })];
  } else nodes = [h('span', { text: t('status.canceled') })];
  r.status.className = cls;
  r.status.replaceChildren(...nodes);

  if (el._actKey !== it.status) {
    el._actKey = it.status;
    const id = it.id;
    const cur = () => state.conversions.get(id) || it;
    let acts;
    if (it.status === 'ready' || it.status === 'error' || it.status === 'canceled') {
      acts = [
        h('button', { class: 'btn secondary sm', onclick: () => startConversion([id]) }, ic(it.status === 'ready' ? 'convert' : 'retry', 15), t(it.status === 'ready' ? 'conv.convertNow' : 'act.retry')),
        iconBtn('x', t('act.remove'), () => api.invoke('conv:remove', id), 'danger')
      ];
    } else if (it.status === 'queued' || it.status === 'converting') {
      acts = [iconBtn('x', t('act.cancel'), () => api.invoke('conv:cancel', id), 'danger')];
    } else {
      acts = [
        iconBtn('play', t('act.open'), async () => {
          const e = await api.invoke('shell:open', cur().output);
          if (e) toast(e, 'error');
        }, 'accent'),
        iconBtn('folder', t('act.folder'), () => showInFolder({ filePath: cur().output })),
        iconBtn('x', t('act.remove'), () => api.invoke('conv:remove', id))
      ];
    }
    r.actions.replaceChildren(...acts);
  }
}

// ===================================================================== tarayıcı
const wv = () => $('#webview');
let wvReady = false;

function buildBrowserHome() {
  $('#siteGrid').replaceChildren(...SITES.map((s) =>
    h('button', { class: 'site-tile', onclick: () => browserGo(s.url) },
      h('i', { style: `background:${s.color}`, text: s.l }), s.name)));
  $('#siteChips').replaceChildren(...SITES.filter((s) => s.name !== 'YouTube Music').map((s) =>
    h('span', { class: 'site-chip' }, h('i', { style: `background:${s.color}`, text: s.l }), s.name)),
  h('span', { class: 'site-chip' }, '+1000'));
}

function browserGo(input) {
  let url = String(input || '').trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) {
    url = /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(url) ? `https://${url}` : `https://www.google.com/search?q=${encodeURIComponent(url)}`;
  }
  $('#bwHome').hidden = true;
  $('#bwAddress').value = url;
  try {
    if (wvReady) wv().loadURL(url);
    else wv().src = url;
  } catch {
    wv().src = url;
  }
}

function browserHome() {
  $('#bwHome').hidden = false;
  $('#bwAddress').value = '';
  updateBrowserButtons();
}

function currentBrowserUrl() {
  try {
    const u = wv().getURL();
    return /^https?:/i.test(u) ? u : '';
  } catch {
    return '';
  }
}

function updateBrowserButtons() {
  const home = !$('#bwHome').hidden;
  let back = false;
  let fwd = false;
  try {
    back = wvReady && wv().canGoBack();
    fwd = wvReady && wv().canGoForward();
  } catch {
    /* hazır değil */
  }
  $('#bwBack').disabled = !back && home;
  $('#bwForward').disabled = !fwd;
  const url = home ? '' : currentBrowserUrl();
  $('#bwDownload').classList.toggle('pulse', !!url && VIDEO_URL_RE.some((re) => re.test(url)));
}

function setupBrowser() {
  const view = wv();
  view.addEventListener('dom-ready', () => {
    wvReady = true;
    updateBrowserButtons();
  });
  const onNav = () => {
    const u = currentBrowserUrl();
    if (u && document.activeElement !== $('#bwAddress')) $('#bwAddress').value = u;
    updateBrowserButtons();
  };
  view.addEventListener('did-navigate', onNav);
  view.addEventListener('did-navigate-in-page', onNav);
  view.addEventListener('did-start-loading', () => ($('#bwLoading').hidden = false));
  view.addEventListener('did-stop-loading', () => {
    $('#bwLoading').hidden = true;
    onNav();
  });

  $('#bwBack').addEventListener('click', () => {
    try {
      if (wvReady && wv().canGoBack()) wv().goBack();
      else browserHome();
    } catch {
      browserHome();
    }
  });
  $('#bwForward').addEventListener('click', () => {
    try {
      $('#bwHome').hidden = true;
      wv().goForward();
    } catch {
      /* yoksay */
    }
  });
  $('#bwReload').addEventListener('click', () => {
    if (!$('#bwHome').hidden) return;
    try {
      wv().reload();
    } catch {
      /* yoksay */
    }
  });
  $('#bwHomeBtn').addEventListener('click', browserHome);
  $('#bwAddress').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      browserGo(e.target.value);
      e.target.blur();
    }
  });
  $('#bwAddress').addEventListener('focus', (e) => e.target.select());
  $('#bwFormatChip').addEventListener('click', (e) => openPopover(e.currentTarget));
  $('#bwDownload').addEventListener('click', () => {
    const url = !$('#bwHome').hidden ? '' : currentBrowserUrl();
    if (!url) return toast(t('bw.noVideo'), 'warn');
    if (!checkReady() || !checkOpts()) return;
    analyzeAndAdd(url);
    toast(t('dl.analyzing'), 'info', { label: t('nav.downloads'), run: () => showPage('downloads') });
  });
}

// ===================================================================== gizli klasör
async function renderVault() {
  state.vault = await api.invoke('vault:status');
  const body = $('#vaultBody');
  $('#vaultActions').hidden = !state.vault.unlocked;

  if (!state.vault.hasPassword) {
    const pw = h('input', { class: 'input', type: 'password', placeholder: t('vault.pw') });
    const pw2 = h('input', { class: 'input', type: 'password', placeholder: t('vault.pw2') });
    const err = h('div', { class: 'form-error' });
    const submit = async () => {
      if (pw.value.length < 4) return (err.textContent = t('vault.short'));
      if (pw.value !== pw2.value) return (err.textContent = t('vault.mismatch'));
      try {
        state.vault = await api.invoke('vault:setPassword', pw.value);
        renderVault();
      } catch (e) {
        err.textContent = cleanError(e) === 'PW_SHORT' ? t('vault.short') : cleanError(e);
      }
    };
    pw2.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
    body.replaceChildren(h('div', { class: 'vault-gate' }, h('div', { class: 'card gate-card' },
      h('div', { class: 'hero-icon' }, ic('shield', 32)),
      h('h2', { text: t('vault.setTitle') }), h('p', { text: t('vault.setSub') }),
      h('div', { class: 'form-stack' }, pw, pw2, err, h('button', { class: 'btn primary', onclick: submit }, ic('key', 17), t('vault.setBtn'))),
      h('div', { class: 'note' }, ic('info', 15), t('vault.note')))));
    setTimeout(() => pw.focus(), 30);
    return;
  }

  if (!state.vault.unlocked) {
    const pw = h('input', { class: 'input', type: 'password', placeholder: t('vault.pw') });
    const err = h('div', { class: 'form-error' });
    const submit = async () => {
      try {
        state.vault = await api.invoke('vault:unlock', pw.value);
        renderVault();
      } catch {
        err.textContent = t('vault.wrong');
        pw.select();
      }
    };
    pw.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
    body.replaceChildren(h('div', { class: 'vault-gate' }, h('div', { class: 'card gate-card' },
      h('div', { class: 'hero-icon' }, ic('lock', 32)),
      h('h2', { text: t('vault.lockedTitle') }), h('p', { text: t('vault.lockedSub') }),
      h('div', { class: 'form-stack' }, pw, err, h('button', { class: 'btn primary', onclick: submit }, ic('unlock', 17), t('vault.unlock'))),
      h('button', { class: 'link-btn', onclick: resetVault }, t('vault.forgot')))));
    setTimeout(() => pw.focus(), 30);
    return;
  }

  let files = [];
  try {
    files = await api.invoke('vault:list');
  } catch {
    state.vault.unlocked = false;
    return renderVault();
  }
  const list = h('div', { class: 'list' }, files.map((f) => {
    const audio = /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|mka)$/i.test(f.name);
    const el = h('div', { class: 'item conv' },
      h('div', { class: 'thumb file-thumb' }, ic(audio ? 'music' : /\.(mp4|mkv|webm|mov|avi|wmv|flv|3gp|m4v)$/i.test(f.name) ? 'film' : 'file', 24)),
      h('div', { class: 'item-body' },
        h('div', { class: 'item-title', text: f.name, title: f.name }),
        h('div', { class: 'item-meta' }, h('span', { text: fmtBytes(f.size) }), h('span', { class: 'dot-sep' }), h('span', { text: fmtDate(f.mtime) }))),
      h('div', { class: 'item-actions' },
        iconBtn('play', t('act.open'), () => api.invoke('vault:open', f.rel), 'accent'),
        h('button', {
          class: 'btn ghost sm',
          onclick: async () => {
            await call('vault:export', f.rel);
            toast(t('vault.exported'), 'ok');
            renderVault();
          }
        }, ic('external', 15), t('vault.export')),
        iconBtn('trash', t('common.delete'), async () => {
          if (await confirmDialog(t('vault.deleteConfirm', { name: f.name }), { danger: true, okLabel: t('common.delete') })) {
            await call('vault:remove', f.rel);
            renderVault();
          }
        }, 'danger')));
    el.addEventListener('dblclick', () => api.invoke('vault:open', f.rel));
    return el;
  }));
  body.replaceChildren(
    h('div', { class: 'list-head', style: 'margin-top:0' },
      h('div', { class: 'tabs static' }, h('span', { class: 'tab active' }, ic('lock', 14), t('vault.files', { n: files.length })))),
    files.length ? list : h('div', { class: 'dropzone' }, ic('lock', 26), h('span', { text: t('vault.empty') })),
    h('div', { class: 'note' }, ic('info', 15), t('vault.note')));
}

async function resetVault() {
  if (await confirmDialog(t('vault.resetConfirm'), { danger: true, okLabel: t('set.reset') })) {
    state.vault = await call('vault:reset');
    toast(t('vault.resetDone'), 'ok');
    renderVault();
  }
}

function changeVaultPassword() {
  const old = h('input', { class: 'input', type: 'password', placeholder: t('vault.oldPw') });
  const pw = h('input', { class: 'input', type: 'password', placeholder: t('vault.newPw') });
  const pw2 = h('input', { class: 'input', type: 'password', placeholder: t('vault.pw2') });
  const err = h('div', { class: 'form-error' });
  const submit = async () => {
    if (pw.value.length < 4) return (err.textContent = t('vault.short'));
    if (pw.value !== pw2.value) return (err.textContent = t('vault.mismatch'));
    try {
      await api.invoke('vault:setPassword', pw.value, old.value);
      closeModal();
      toast(t('vault.pwChanged'), 'ok');
    } catch (e) {
      err.textContent = cleanError(e) === 'PW_WRONG' ? t('vault.wrong') : cleanError(e);
    }
  };
  pw2.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  openModal({
    title: t('vault.changePw'),
    icon: 'key',
    narrow: true,
    body: h('div', { class: 'form-stack', style: 'padding:6px 0' }, old, pw, pw2, err),
    foot: [h('button', { class: 'btn ghost sm', onclick: closeModal }, t('common.cancel')), h('button', { class: 'btn primary sm', onclick: submit }, t('common.save'))]
  });
}

// ===================================================================== ayarlar
const SETTINGS_SCHEMA = [
  {
    title: 'set.general',
    fields: [
      { key: 'language', type: 'select', options: [['tr', 'Türkçe'], ['en', 'English']] },
      { key: 'theme', type: 'select', options: [['dark', 'set.themeDark'], ['light', 'set.themeLight'], ['system', 'set.themeSystem']] },
      { key: 'notifications', type: 'switch' },
      { key: 'clipboardWatch', type: 'switch' },
      { key: 'autoUpdate', type: 'switch' }
    ]
  },
  {
    title: 'set.download',
    fields: [
      { key: 'outputDir', type: 'folder' },
      { key: 'maxConcurrent', type: 'range', min: 1, max: 10 },
      { key: 'fragments', type: 'range', min: 1, max: 16 },
      { key: 'speedLimit', type: 'text', placeholder: '5M' },
      { key: 'playlistSubfolder', type: 'switch' },
      { key: 'embedThumbnail', type: 'switch' },
      { key: 'embedMetadata', type: 'switch' },
      { key: 'subtitleLangs', type: 'text', placeholder: 'tr,en' }
    ]
  },
  {
    title: 'set.network',
    fields: [
      { key: 'cookiesBrowser', type: 'select', options: [['', 'set.none'], ['firefox', 'Firefox'], ['chrome', 'Chrome'], ['edge', 'Edge'], ['brave', 'Brave'], ['opera', 'Opera'], ['vivaldi', 'Vivaldi'], ['chromium', 'Chromium']] },
      { key: 'proxy', type: 'text', placeholder: 'http://127.0.0.1:8080' }
    ]
  },
  { title: 'set.converter', fields: [{ key: 'convertDir', type: 'folder', clearable: true }] }
];

function renderSettings() {
  const s = state.settings;
  const root = $('#settingsBody');
  const sections = SETTINGS_SCHEMA.map((sec) => h('div', { class: 'set-section' }, h('h3', { text: t(sec.title) }),
    sec.fields.map((f) => {
      const hint = t(`set.h.${f.key}`);
      const lbl = h('div', { class: 'lbl' }, h('div', { text: t(`set.f.${f.key}`) }), hint !== `set.h.${f.key}` ? h('small', { text: hint }) : null);
      let ctl;
      if (f.type === 'select') {
        const sel = h('select', { onchange: async (e) => {
          await saveSettings({ [f.key]: e.target.value });
          if (f.key === 'language') relocalize();
        } }, f.options.map(([v, l]) => h('option', { value: v, text: l.startsWith('set.') ? t(l) : l })));
        sel.value = s[f.key] ?? '';
        ctl = sel;
      } else if (f.type === 'switch') {
        ctl = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: !!s[f.key], onchange: (e) => saveSettings({ [f.key]: e.target.checked }) }), h('span'));
      } else if (f.type === 'range') {
        const out = h('output', { text: String(s[f.key]) });
        ctl = h('div', { class: 'range' }, h('input', {
          type: 'range', min: String(f.min), max: String(f.max), value: String(s[f.key]),
          oninput: (e) => (out.textContent = e.target.value),
          onchange: (e) => saveSettings({ [f.key]: Number(e.target.value) })
        }), out);
      } else if (f.type === 'text') {
        ctl = h('input', { type: 'text', value: s[f.key] || '', placeholder: f.placeholder || '', spellcheck: 'false', onchange: (e) => saveSettings({ [f.key]: e.target.value.trim() }) });
      } else if (f.type === 'folder') {
        const box = h('div', { class: 'path-box', text: s[f.key] ? `‎${s[f.key]}‎` : t('conv.sameDir'), title: s[f.key] || '' });
        ctl = h('div', { class: 'ctl' }, box,
          h('button', {
            class: 'btn secondary sm',
            onclick: async () => {
              const p = await api.invoke('dialog:pickFolder', s[f.key]);
              if (p) {
                await saveSettings({ [f.key]: p });
                renderSettings();
                renderConvDir();
              }
            }
          }, t('set.change')),
          s[f.key] ? h('button', { class: 'btn ghost sm', onclick: () => api.invoke('shell:openDir', s[f.key]) }, t('set.open')) : null,
          f.clearable && s[f.key] ? iconBtn('x', t('set.reset'), async () => {
            await saveSettings({ [f.key]: '' });
            renderSettings();
            renderConvDir();
          }) : null);
        return h('div', { class: 'set-row' }, lbl, ctl);
      }
      return h('div', { class: 'set-row' }, lbl, h('div', { class: 'ctl' }, ctl));
    })));

  // motor bölümü
  const b = state.bin;
  const updBtn = h('button', { class: 'btn secondary sm', disabled: b.status !== 'ready' }, ic('retry', 15), t('set.update'));
  updBtn.addEventListener('click', async () => {
    updBtn.disabled = true;
    updBtn.replaceChildren(h('span', { class: 'spinner' }), t('set.updating'));
    try {
      const r = await api.invoke('bin:update');
      toast(t('set.updated', { v: r.version || '?' }), r.ok ? 'ok' : 'warn');
      if (!r.ok && r.output) toast(r.output.split('\n').pop(), 'warn');
    } catch (err) {
      toast(cleanError(err), 'error');
    }
    renderSettings();
  });
  sections.push(h('div', { class: 'set-section' }, h('h3', { text: t('set.engine') }),
    h('div', { class: 'set-row' }, h('div', { class: 'lbl' }, h('div', { text: t('set.ytdlp') }), h('small', { text: t('set.h.ytdlp') })),
      h('div', { class: 'ctl' }, h('span', { class: `status-pill ${b.status === 'ready' ? 'ok' : ''}`, text: b.ytdlp || (b.status === 'error' ? t('bin.error') : t('bin.pending')) }), updBtn)),
    h('div', { class: 'set-row' }, h('div', { class: 'lbl' }, h('div', { text: t('set.ffmpeg') })),
      h('div', { class: 'ctl' }, h('span', { class: 'status-pill ok' }, ic('check', 14), t('set.installed')))),
    h('div', { class: 'set-row' }, h('div', { class: 'lbl' }, h('div', { text: t('set.sites') })),
      h('div', { class: 'ctl' }, h('button', { class: 'btn ghost sm', onclick: () => api.invoke('shell:external', 'https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md') }, ic('external', 15), 'supportedsites.md')))));

  sections.push(h('div', { class: 'set-section' }, h('h3', { text: t('set.about') }),
    h('div', { class: 'set-row' }, h('div', { class: 'lbl' }, h('div', { text: 'Control Downloader' }), h('small', { text: `${t('set.version')} ${state.version}` })),
      h('div', { class: 'ctl' }, h('span', { class: 'status-pill', text: `Electron ${state.versions?.electron || ''}` }))),
    updateRow()));

  root.replaceChildren(...sections);
}

function relocalize() {
  applyI18n();
  renderEngine();
  renderUpdate();
  renderFormatChips();
  buildConverterControls();
  buildBrowserHome();
  $$('#dlList .item').forEach((el) => el.remove());
  $$('#convList .item').forEach((el) => el.remove());
  renderDownloads();
  renderConversions();
  renderSettings();
  if (state.page === 'vault') renderVault();
}

// ===================================================================== olaylar
function bindEvents() {
  $('#updateCard').addEventListener('click', applyUpdate);
  $$('.nav-item').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));
  $$('[data-dltab]').forEach((b) => b.addEventListener('click', () => setDlTab(b.dataset.dltab)));

  const input = $('#urlInput');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitInput(input.value);
  });
  input.addEventListener('input', () => ($('#urlClear').hidden = !input.value));
  $('#urlClear').addEventListener('click', (e) => {
    e.preventDefault();
    input.value = '';
    $('#urlClear').hidden = true;
    input.focus();
  });
  $('#btnPaste').addEventListener('click', async () => {
    const text = (await api.invoke('clipboard:read')).trim();
    if (!text) return toast(t('dl.clipEmpty'), 'warn');
    submitInput(text);
  });
  $('#btnDownload').addEventListener('click', () => submitInput(input.value));
  $('#formatChip').addEventListener('click', (e) => openPopover(e.currentTarget));

  const toggle = (btn, key, after) => {
    btn.addEventListener('click', () => {
      state.opts[key] = !state.opts[key];
      btn.classList.toggle('on', state.opts[key]);
      after && after();
    });
  };
  toggle($('#optCut'), 'cut', () => {
    $('#cutRow').hidden = !state.opts.cut;
    if (state.opts.cut) $('#cutStart').focus();
  });
  toggle($('#optSubs'), 'subs');
  toggle($('#optPrivate'), 'private', () => {
    if (state.opts.private && !state.vault.hasPassword) toast(t('dl.needVault'), 'warn', { label: t('nav.vault'), run: () => showPage('vault') });
  });

  $('#btnPauseAll').addEventListener('click', () => api.invoke('dl:pauseAll'));
  $('#btnResumeAll').addEventListener('click', () => api.invoke('dl:resumeAll'));
  $('#btnClearDone').addEventListener('click', () => api.invoke('dl:clearFinished'));
  $('#btnClearActive').addEventListener('click', (e) => openClearMenu(e.currentTarget));
  $('#btnOpenFolder').addEventListener('click', () => api.invoke('shell:openDir', state.settings.outputDir));
  $('#dlSearch').addEventListener('input', (e) => {
    state.dlSearch = e.target.value.trim();
    renderDownloads();
  });

  // dönüştürücü
  $('#convPreset').addEventListener('change', (e) => {
    syncConvControls();
    saveSettings({ convPreset: e.target.value });
  });
  $('#convHeight').addEventListener('change', (e) => saveSettings({ convHeight: e.target.value }));
  $('#convBitrate').addEventListener('change', (e) => saveSettings({ convBitrate: e.target.value }));
  $('#convAdd').addEventListener('click', () => api.invoke('conv:pickFiles'));
  $('#convDirBtn').addEventListener('click', async () => {
    const p = await api.invoke('dialog:pickFolder', state.settings.convertDir || state.settings.outputDir);
    if (p) {
      await saveSettings({ convertDir: p });
      renderConvDir();
    }
  });
  $('#convDirReset').addEventListener('click', async () => {
    await saveSettings({ convertDir: '' });
    renderConvDir();
  });
  $('#convAll').addEventListener('click', () => {
    const ids = [...state.conversions.values()].filter((x) => ['ready', 'error', 'canceled'].includes(x.status)).map((x) => x.id);
    startConversion(ids);
  });
  $('#convClear').addEventListener('click', () => api.invoke('conv:clearFinished'));

  // gizli klasör
  $('#vaultLock').addEventListener('click', async () => {
    state.vault = await api.invoke('vault:lock');
    renderVault();
  });
  $('#vaultAdd').addEventListener('click', async () => {
    await call('vault:import');
    renderVault();
  });
  $('#vaultChangePw').addEventListener('click', changeVaultPassword);

  // modal / popover / menü kapatma
  $('#modalClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('mousedown', (e) => {
    if (e.target.id === 'modal') closeModal();
  });
  document.addEventListener('mousedown', (e) => {
    const pop = $('#fmtPopover');
    if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.format-chip')) closePopover();
    const menu = $('#ctxMenu');
    if (!menu.hidden && !menu.contains(e.target)) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#fmtPopover').hidden) closePopover();
      else if (!$('#ctxMenu').hidden) closeMenu();
      else if (!$('#modal').hidden) closeModal();
    }
    // Ctrl+V her yerde: yapıştır ve indir
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !['INPUT', 'TEXTAREA', 'SELECT', 'WEBVIEW'].includes(tag) && $('#modal').hidden && state.page === 'downloads') {
      e.preventDefault();
      $('#btnPaste').click();
    }
  });
  window.addEventListener('resize', () => {
    closePopover();
    closeMenu();
  });

  // sürükle-bırak
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
  });
  document.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const files = [...(e.dataTransfer.files || [])].map((f) => api.pathForFile(f)).filter(Boolean);
    if (files.length) {
      if (state.page === 'vault' && state.vault.unlocked) {
        await call('vault:importPaths', files);
        renderVault();
      } else {
        await call('conv:add', files);
        if (state.page !== 'converter') showPage('converter');
      }
      return;
    }
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (text) {
      if (state.page !== 'downloads') showPage('downloads');
      submitInput(text.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).join('\n'));
    }
  });
}

function bindIpc() {
  api.on('dl:update', (it) => {
    const prev = state.downloads.get(it.id);
    state.downloads.set(it.id, it);
    const row = $(`#dlList .item[data-id="${it.id}"]`);
    if (row && prev && tabOf(prev) === tabOf(it)) {
      updateDlRow(row, it);
      // sayaçlar / rozet
      const all = [...state.downloads.values()];
      const running = all.filter((x) => ['queued', 'downloading', 'processing'].includes(x.status)).length + state.placeholders.size;
      $('#badgeDl').hidden = running === 0;
      $('#badgeDl').textContent = running;
    } else {
      renderDownloads();
    }
  });
  api.on('dl:removed', (id) => {
    state.downloads.delete(id);
    renderDownloads();
  });
  api.on('dl:removedMany', (ids) => {
    ids.forEach((id) => state.downloads.delete(id));
    renderDownloads();
  });
  api.on('conv:update', (it) => {
    state.conversions.set(it.id, it);
    const row = $(`#convList .item[data-id="${it.id}"]`);
    if (row) {
      updateConvRow(row, it);
      const busy = [...state.conversions.values()].filter((x) => ['queued', 'converting'].includes(x.status)).length;
      $('#badgeConv').hidden = busy === 0;
      $('#badgeConv').textContent = busy;
    } else renderConversions();
  });
  api.on('conv:removed', (id) => {
    state.conversions.delete(id);
    renderConversions();
  });
  api.on('bin:status', (b) => {
    state.bin = b;
    renderEngine();
    if (state.page === 'settings') renderSettings();
  });
  api.on('update:status', (u) => {
    state.update = u;
    renderUpdate();
    $('#updateRow')?.replaceWith(updateRow());
  });
  api.on('theme', setTheme);
  api.on('nav', (page) => showPage(page));
  api.on('toast', (p) => toast(t(`toast.${p.key}`, { arg: p.arg }), p.kind || 'info'));
  api.on('clipboard:url', (url) => {
    toast(`${t('clip.found')}: ${hostOf(url)}`, 'info', {
      label: t('clip.download'),
      run: () => {
        showPage('downloads');
        submitInput(url);
      }
    });
  });
}

// ===================================================================== başlat
async function init() {
  const data = await api.invoke('app:init');
  state.settings = data.settings;
  state.bin = data.bin;
  state.update = data.update;
  state.vault = data.vault;
  state.platform = data.platform;
  state.version = data.version;
  state.versions = data.versions;
  data.downloads.forEach((it) => state.downloads.set(it.id, it));
  data.conversions.forEach((it) => state.conversions.set(it.id, it));
  setTheme(data.theme);
  document.body.classList.add(`platform-${data.platform}`);

  hydrateIcons();
  applyI18n();
  renderEngine();
  renderUpdate();
  renderFormatChips();
  buildConverterControls();
  buildBrowserHome();
  setupBrowser();
  bindEvents();
  bindIpc();
  renderDownloads();
  renderConversions();
  $('#urlInput').focus();
}

init();
