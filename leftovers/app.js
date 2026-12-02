import { supabase, configured } from './supabase-client.js';

const $app = document.getElementById('app');
const $toastRoot = document.getElementById('toast-root');

/* ---------- small DOM helpers (all text goes in as text, never as HTML) ---------- */

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  fridge: 'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 10h16M9 3v4',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l5-5 4 4 2-2 5 5M15.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  bowl: 'M20 8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2c0 4 2 5 2 9a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2c0-4 2-5 2-9zM7 14h10',
  check: 'M20 6L9 17l-5-5',
  trash: 'M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6h12z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  back: 'M19 12H5M12 19l-7-7 7-7',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};

function icon(name, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const attrs = {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/* ---------- dates, always in the phone's own time zone ---------- */

function localISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return localISO(d);
}
function daysBetween(fromISO, toISO) {
  return Math.round((parseISO(toISO) - parseISO(fromISO)) / 86400000);
}
function formatDate(iso) {
  return parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
const DEFAULT_DAYS = { fridge: 4, freezer: 90 };

/* ---------- state ---------- */

const state = {
  view: 'list', // 'list' or 'history'
  items: [],
  history: [],
  historyLoaded: false,
  historyError: '',
  tab: 'all',
  search: '',
  loadError: '',
  loaded: false,
};
const photoUrls = new Map(); // photo_path -> { url, expires }
let channel = null;
let lastUid;
let reloadTimer = null;

/* ---------- start-up and sign-in ---------- */

function start() {
  if (!configured) {
    $app.replaceChildren(
      h('div', { class: 'signin' },
        h('h1', null, icon('fridge', 32), 'Leftovers'),
        h('p', null, 'This app isn’t connected to its database yet. Add the Supabase address and public key to config.js.')),
    );
    return;
  }
  supabase.auth.onAuthStateChange((_event, session) => {
    // Supabase advises against awaiting its own calls inside this callback.
    setTimeout(() => handleSession(session), 0);
  });
}

async function handleSession(session) {
  const uid = session?.user?.id ?? null;
  if (uid === lastUid) return; // token refreshes, repeated events
  lastUid = uid;
  stopLive();
  if (!session) return renderSignIn();

  $app.replaceChildren(h('div', { class: 'signin' }, h('p', null, 'Loading…')));
  const { data: isMember, error } = await supabase.rpc('is_household_member');
  if (error) return renderProblem('Couldn’t reach the database. Check your connection and reload.', session.user.email);
  if (!isMember) {
    return renderProblem(
      `You’re signed in as ${session.user.email}, but that email isn’t on the household list yet. Ask whoever set up the app to add it.`,
      session.user.email,
    );
  }
  renderMain(session.user.email);
  await loadItems();
  startLive();
}

function renderProblem(message) {
  $app.replaceChildren(
    h('div', { class: 'signin' },
      h('h1', null, icon('fridge', 32), 'Leftovers'),
      h('p', null, message),
      h('button', { class: 'btn btn-secondary', onClick: () => supabase.auth.signOut() }, 'Sign out')),
  );
}

function renderSignIn() {
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const showError = (msg) => { error.textContent = msg; error.hidden = !msg; };

  const email = h('input', {
    class: 'input', id: 'email', type: 'email', required: true, autocomplete: 'username',
    inputmode: 'email', autocapitalize: 'off', spellcheck: 'false',
  });
  const password = h('input', {
    class: 'input', id: 'password', type: 'password', required: true, autocomplete: 'current-password',
  });
  const button = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Sign in');
  const form = h('form', {
    onSubmit: async (e) => {
      e.preventDefault();
      const addr = email.value.trim();
      if (!addr || !password.value) return;
      button.disabled = true;
      button.textContent = 'Signing in…';
      showError('');
      const { error: err } = await supabase.auth.signInWithPassword({ email: addr, password: password.value });
      button.disabled = false;
      button.textContent = 'Sign in';
      if (err) {
        showError(/invalid login credentials/i.test(err.message)
          ? 'That email and password don’t match. Check them and try again.'
          : err.message);
      }
    },
  },
  h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), email),
  h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'), password),
  button, error,
  h('p', { class: 'hint' }, 'Forgot your password? Ask whoever set up the app to reset it.'));

  $app.replaceChildren(h('div', { class: 'signin' },
    h('h1', null, icon('fridge', 32), 'Leftovers'),
    h('p', null, 'Sign in to see what’s in the fridge and freezer. You’ll stay signed in on this device.'),
    form));
  email.focus();
}

/* ---------- back button closes pop-ups ---------- */

// Each pop-up (edit dialog, photo, History) adds a browser history entry, so the
// phone's Back button or swipe closes it instead of leaving the app.
const layers = [];
function openLayer(onBack) {
  layers.push(onBack);
  history.pushState({ leftoversLayer: layers.length }, '');
}
// Close the top pop-up from a button in the app: go back one entry, which runs onBack.
function closeLayer() {
  if (layers.length) history.back();
}
window.addEventListener('popstate', () => {
  const onBack = layers.pop();
  if (!onBack) return;
  // A pop-up can refuse (e.g. while saving): keep it open and restore its entry.
  if (onBack() === false) openLayer(onBack);
});

/* ---------- main screen ---------- */

let $list = null;
let $offline = null;
let $listView = null;
let $history = null;
let $historyBtn = null;

function renderMain(email) {
  const tabs = ['all', 'fridge', 'freezer'].map((t) =>
    h('button', {
      class: 'tab', type: 'button', 'aria-pressed': String(state.tab === t), 'data-tab': t,
      onClick: () => {
        state.tab = t;
        tabsEl.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === t)));
        renderList();
      },
    }, t[0].toUpperCase() + t.slice(1)));
  const tabsEl = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs);

  const search = h('input', {
    class: 'input', type: 'search', placeholder: 'Search your food…', 'aria-label': 'Search your food',
    value: state.search, onInput: (e) => { state.search = e.target.value; renderList(); },
  });

  $offline = h('div', { class: 'offline', role: 'status', hidden: navigator.onLine },
    'You’re offline. Changes will fail until you reconnect.');
  $list = h('div', { 'aria-live': 'polite' });
  $history = h('section', { 'aria-labelledby': 'history-title', hidden: state.view !== 'history' });
  $listView = h('div', { hidden: state.view !== 'list' },
    h('div', { class: 'toolbar' },
      tabsEl,
      h('div', { class: 'search' }, icon('search', 18), search)),
    $list);
  $historyBtn = h('button', {
    class: 'btn btn-icon btn-ghost', type: 'button', title: 'History', 'aria-label': 'History',
    'aria-pressed': String(state.view === 'history'),
    onClick: () => (state.view === 'history' ? closeLayer() : openHistory()),
  }, icon('clock', 18));

  $app.replaceChildren(
    $offline,
    h('header', { class: 'nav' },
      h('div', { class: 'nav-brand' }, icon('fridge', 24), h('span', null, 'Leftovers')),
      h('div', { class: 'nav-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', 'aria-label': 'Add food', onClick: () => openItemDialog() },
          icon('plus', 18), h('span', { class: 'btn-label' }, 'Add food')),
        $historyBtn,
        h('button', {
          class: 'btn btn-icon btn-ghost', type: 'button', title: `Sign out (${email})`,
          'aria-label': `Sign out (${email})`,
          onClick: () => supabase.auth.signOut(),
        }, icon('logout', 18)))),
    h('main', { class: 'main' }, $listView, $history),
  );
  renderList();
  renderHistory();
}

function openHistory() {
  showView('history');
  openLayer(() => showView('list'));
}

function showView(view) {
  state.view = view;
  $listView.hidden = view !== 'list';
  $history.hidden = view !== 'history';
  $historyBtn.setAttribute('aria-pressed', String(view === 'history'));
  window.scrollTo(0, 0);
  if (view === 'history') {
    renderHistory();
    $history.querySelector('h2')?.focus();
    // Loading re-draws the screen, so put focus back on the heading afterwards.
    loadHistory().then(() => { if (state.view === 'history') $history?.querySelector('h2')?.focus(); });
  } else {
    loadItems();
  }
}

function withStatus(items) {
  const today = localISO();
  return items.map((i) => {
    const days = daysBetween(today, i.use_by);
    let status = 'fresh';
    let label = `Use by ${formatDate(i.use_by)}`;
    if (days < 0) { status = 'expired'; label = 'Spoiled'; }
    else if (days <= 2) { status = 'soon'; label = days === 0 ? 'Use today' : days === 1 ? 'Use tomorrow' : `Use in ${days} days`; }
    return { ...i, days, status, statusLabel: label };
  }).sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
}

function renderList() {
  if (!$list) return;
  if (!state.loaded) {
    $list.replaceChildren(h('p', null, state.loadError || 'Loading your food…'));
    if (state.loadError) $list.append(h('button', { class: 'btn btn-secondary', onClick: loadItems }, 'Try again'));
    return;
  }

  let items = state.items;
  if (state.tab !== 'all') items = items.filter((i) => i.location === state.tab);
  const q = state.search.trim().toLowerCase();
  if (q) items = items.filter((i) => i.name.toLowerCase().includes(q));
  items = withStatus(items);

  const soon = items.filter((i) => i.status !== 'fresh');
  const fresh = items.filter((i) => i.status === 'fresh');

  if (!items.length) {
    const title = q ? 'No matches'
      : state.tab === 'fridge' ? 'Your fridge is empty'
      : state.tab === 'freezer' ? 'Your freezer is empty'
      : 'Nothing stored yet';
    $list.replaceChildren(h('div', { class: 'empty' },
      icon('bowl', 40),
      h('div', { class: 'empty-title' }, title),
      h('p', null, q ? 'Try a different search.' : 'Add leftovers so you know what to eat before it spoils.'),
      q ? null : h('button', { class: 'btn btn-secondary', onClick: () => openItemDialog() }, 'Add food')));
    return;
  }

  const section = (title, list, cls) => h('section', { class: 'section' },
    title ? h('h2', { class: `section-title ${cls || ''}` }, title) : null,
    h('ul', { class: 'list' }, list.map(foodCard)));

  // replaceChildren would print a null as the word "null", so leave empty sections out.
  $list.replaceChildren(...[
    soon.length ? section('Eat soon', soon, 'soon') : null,
    fresh.length ? section(soon.length ? 'Everything else' : '', fresh) : null,
  ].filter(Boolean));
}

function foodCard(item) {
  const url = item.photo_path ? photoUrls.get(item.photo_path)?.url : null;
  const photo = url
    ? h('button', { class: 'food-photo', type: 'button', 'aria-label': `Show photo of ${item.name}`, onClick: () => showPhoto(url, item.name) },
        h('img', { src: url, alt: '', loading: 'lazy' }))
    : h('div', { class: 'food-photo', 'aria-hidden': 'true' }, icon('camera', 24));

  return h('li', null,
    h('article', { class: 'card elev-sm food' },
      photo,
      h('button', {
        class: 'food-info', type: 'button', 'aria-label': `Edit ${item.name}`, onClick: () => openItemDialog(item),
      },
        h('div', { class: 'food-name' }, item.name),
        h('div', { class: 'food-meta' },
          h('span', { class: `tag ${item.location === 'freezer' ? 'tag-accent-2' : 'tag-accent'}` },
            item.location === 'freezer' ? 'Freezer' : 'Fridge'),
          h('span', { class: `status status-${item.status}` }, item.statusLabel))),
      h('div', { class: 'food-actions' },
        h('button', {
          class: 'btn btn-icon btn-secondary', type: 'button', title: 'Ate it',
          'aria-label': `Mark ${item.name} as eaten`, onClick: () => finish(item, 'eaten'),
        }, icon('check', 18)),
        h('button', {
          class: 'btn btn-icon btn-ghost', type: 'button', title: 'Threw it out',
          'aria-label': `Throw out ${item.name}`, onClick: () => finish(item, 'tossed'),
        }, icon('trash', 18)))));
}

/* ---------- history ---------- */

function startOfMonthISO() {
  const d = new Date();
  return localISO(new Date(d.getFullYear(), d.getMonth(), 1));
}
// finished_at is a timestamp: turn it into the local calendar day it happened on.
const finishedDay = (item) => localISO(new Date(item.finished_at));

function dayLabel(iso) {
  const today = localISO();
  if (iso === today) return 'Today';
  if (iso === addDays(today, -1)) return 'Yesterday';
  return parseISO(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function renderHistory() {
  if (!$history) return;
  const heading = h('div', { class: 'history-head' },
    h('button', { class: 'btn btn-ghost', type: 'button', onClick: closeLayer },
      icon('back', 18), 'Back to food'),
    h('h2', { class: 'history-title', id: 'history-title', tabindex: '-1' }, 'History'),
    h('p', { class: 'hint' }, 'What was eaten or thrown out in the last 30 days.'));

  if (!state.historyLoaded) {
    const body = [heading, h('p', null, state.historyError || 'Loading history…')];
    if (state.historyError) body.push(h('button', { class: 'btn btn-secondary', onClick: loadHistory }, 'Try again'));
    $history.replaceChildren(...body);
    return;
  }

  const monthStart = startOfMonthISO();
  const thisMonth = state.history.filter((i) => finishedDay(i) >= monthStart);
  const eaten = thisMonth.filter((i) => i.status === 'eaten').length;
  const tossed = thisMonth.length - eaten;
  const monthName = new Date().toLocaleDateString(undefined, { month: 'long' });
  const summary = h('div', { class: 'card history-summary' },
    h('div', { class: 'card-kicker' }, `${monthName} so far`),
    h('div', { class: 'history-stats' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, eaten), h('span', null, 'eaten')),
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, tossed), h('span', null, 'thrown out'))),
    thisMonth.length
      ? h('div', { class: 'hint' }, `${Math.round((eaten / thisMonth.length) * 100)}% of finished leftovers got eaten.`)
      : null);

  const cutoff = addDays(localISO(), -30);
  const recent = state.history.filter((i) => finishedDay(i) > cutoff);
  if (!recent.length) {
    $history.replaceChildren(heading, summary,
      h('div', { class: 'empty' },
        icon('clock', 40),
        h('div', { class: 'empty-title' }, 'Nothing here yet'),
        h('p', null, 'When you mark food as eaten or thrown out, it shows up here.')));
    return;
  }

  const groups = new Map();
  for (const item of recent) {
    const day = finishedDay(item);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(item);
  }
  $history.replaceChildren(heading, summary,
    ...[...groups].map(([day, items]) => h('section', { class: 'section' },
      h('h3', { class: 'section-title' }, dayLabel(day)),
      h('ul', { class: 'list' }, items.map(historyRow)))));
}

function historyRow(item) {
  const url = item.photo_path ? photoUrls.get(item.photo_path)?.url : null;
  const photo = url
    ? h('button', { class: 'food-photo small', type: 'button', 'aria-label': `Show photo of ${item.name}`, onClick: () => showPhoto(url, item.name) },
        h('img', { src: url, alt: '', loading: 'lazy' }))
    : h('div', { class: 'food-photo small', 'aria-hidden': 'true' }, icon('camera', 20));
  const wasEaten = item.status === 'eaten';
  return h('li', null,
    h('article', { class: 'card food history-row' },
      photo,
      h('div', { class: 'food-info static' },
        h('div', { class: 'food-name' }, item.name),
        h('div', { class: 'food-meta' },
          h('span', { class: `status ${wasEaten ? 'status-eaten' : 'status-tossed'}` }, wasEaten ? 'Eaten' : 'Thrown out'),
          h('span', { class: `tag ${item.location === 'freezer' ? 'tag-accent-2' : 'tag-accent'}` },
            item.location === 'freezer' ? 'Freezer' : 'Fridge'))),
      h('button', {
        class: 'btn btn-secondary put-back', type: 'button',
        'aria-label': `Put ${item.name} back in the ${item.location}`, onClick: () => putBack(item),
      }, 'Put back')));
}

async function putBack(item) {
  state.history = state.history.filter((i) => i.id !== item.id);
  renderHistory();
  const { error } = await supabase.from('items')
    .update({ status: 'active', finished_at: null })
    .eq('id', item.id);
  if (error) {
    toast('Couldn’t put that back. Try again.');
    return loadHistory();
  }
  toast(`Put “${item.name}” back in the ${item.location}`, {
    label: 'Undo',
    run: async () => {
      const { error: undoErr } = await supabase.from('items')
        .update({ status: item.status, finished_at: item.finished_at })
        .eq('id', item.id);
      if (undoErr) toast('Couldn’t undo. Try again.');
      loadHistory();
    },
  });
}

function showPhoto(url, name) {
  const dismiss = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const close = closeLayer;
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('button', { class: 'lightbox', type: 'button', 'aria-label': 'Close photo', onClick: close },
    h('img', { src: url, alt: name }));
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  openLayer(dismiss);
  box.focus();
}

/* ---------- data ---------- */

async function loadItems() {
  const { data, error } = await supabase
    .from('items')
    .select('id, name, photo_path, location, date_stored, use_by, status')
    .eq('status', 'active')
    .order('use_by', { ascending: true });
  if (error) {
    if (!state.loaded) { state.loadError = 'Couldn’t load your food. Check your connection.'; renderList(); }
    else toast('Couldn’t refresh the list.');
    return;
  }
  await refreshPhotoUrls(data);
  state.items = data;
  state.loaded = true;
  state.loadError = '';
  renderList();
}

async function loadHistory() {
  // Enough to cover both the last 30 days and the whole of this month.
  const sinceISO = [startOfMonthISO(), addDays(localISO(), -30)].sort()[0];
  const { data, error } = await supabase
    .from('items')
    .select('id, name, photo_path, location, date_stored, use_by, status, finished_at')
    .in('status', ['eaten', 'tossed'])
    .gte('finished_at', parseISO(sinceISO).toISOString())
    .order('finished_at', { ascending: false })
    .limit(500);
  if (error) {
    if (!state.historyLoaded) { state.historyError = 'Couldn’t load history. Check your connection.'; renderHistory(); }
    else toast('Couldn’t refresh history.');
    return;
  }
  await refreshPhotoUrls(data);
  state.history = data;
  state.historyLoaded = true;
  state.historyError = '';
  renderHistory();
}

async function refreshPhotoUrls(items) {
  const now = Date.now();
  const needed = items
    .map((i) => i.photo_path)
    .filter((p) => p && !(photoUrls.get(p)?.expires > now + 5 * 60 * 1000));
  if (!needed.length) return;
  const { data, error } = await supabase.storage.from('photos').createSignedUrls(needed, 60 * 60 * 12);
  if (error || !data) return;
  for (const row of data) {
    if (row.signedUrl && row.path) photoUrls.set(row.path, { url: row.signedUrl, expires: now + 60 * 60 * 12 * 1000 });
  }
}

function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => (state.view === 'history' ? loadHistory() : loadItems()), 300);
}

function startLive() {
  channel = supabase
    .channel('items-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, scheduleReload)
    .subscribe();
}

function stopLive() {
  if (channel) supabase.removeChannel(channel);
  channel = null;
  $list = null;
  $history = null;
  layers.length = 0;
  state.view = 'list';
  state.items = [];
  state.loaded = false;
  state.history = [];
  state.historyLoaded = false;
}

document.addEventListener('visibilitychange', () => {
  // Phones pause the live connection in the background: catch up on return.
  if (document.visibilityState === 'visible' && $list) scheduleReload();
});
window.addEventListener('online', () => { if ($offline) $offline.hidden = true; if ($list) scheduleReload(); });
window.addEventListener('offline', () => { if ($offline) $offline.hidden = false; });

async function finish(item, status) {
  state.items = state.items.filter((i) => i.id !== item.id);
  renderList();
  const { error } = await supabase.from('items')
    .update({ status, finished_at: new Date().toISOString() })
    .eq('id', item.id);
  if (error) {
    toast('Couldn’t save that change. Try again.');
    return loadItems();
  }
  toast(status === 'eaten' ? `Marked “${item.name}” as eaten` : `Threw out “${item.name}”`, {
    label: 'Undo',
    run: async () => {
      const { error: undoErr } = await supabase.from('items')
        .update({ status: 'active', finished_at: null })
        .eq('id', item.id);
      if (undoErr) toast('Couldn’t undo. Try again.');
      loadItems();
    },
  });
}

/* ---------- photos ---------- */

async function shrinkImage(file, maxSide = 1280, quality = 0.8) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const ht = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = ht;
    canvas.getContext('2d').drawImage(img, 0, 0, w, ht);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/jpeg', quality));
  } finally {
    URL.revokeObjectURL(src);
  }
}

/* ---------- add / edit food dialog ---------- */

// Phones and tablets get a separate "Take photo" button that opens the camera directly.
const hasTouchCamera = window.matchMedia('(pointer: coarse)').matches;
const placeName = (loc) => (loc === 'freezer' ? 'freezer' : 'fridge');

function openItemDialog(item) {
  const editing = Boolean(item);
  const today = localISO();
  const form = {
    name: editing ? item.name : '',
    photo: null, // a new, shrunk photo waiting to upload
    removePhoto: false, // editing: take the existing photo off
    preview: editing && item.photo_path ? photoUrls.get(item.photo_path)?.url || '' : '',
    dateStored: editing ? item.date_stored : today,
    location: editing ? item.location : 'fridge',
    useBy: editing ? item.use_by : addDays(today, DEFAULT_DAYS.fridge),
    useByTouched: editing,
    saving: false,
  };
  const opener = document.activeElement;

  const clearBlobPreview = () => { if (form.photo && form.preview) URL.revokeObjectURL(form.preview); };
  const dismiss = () => {
    clearBlobPreview();
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (opener && opener.isConnected && opener.focus) opener.focus();
  };
  const close = closeLayer;
  const onKey = (e) => { if (e.key === 'Escape' && !form.saving) close(); };

  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const showError = (msg) => { error.textContent = msg; error.hidden = !msg; };

  // Photo: "Take photo" opens the rear camera; "Choose photo" opens the library / files.
  const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const libraryInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const photoBox = h('div', { class: 'photo-box' });

  const takeBtn = (label) => h('button', { class: 'btn btn-secondary', type: 'button', onClick: () => cameraInput.click() },
    icon('camera', 18), label);
  const chooseBtn = (label) => h('button', { class: 'btn btn-secondary', type: 'button', onClick: () => libraryInput.click() },
    icon('image', 18), label);

  const drawPhoto = () => {
    if (form.preview) {
      photoBox.replaceChildren(
        h('div', { class: 'photo-preview' }, h('img', { src: form.preview, alt: 'Photo of the food' })),
        h('div', { class: 'photo-actions' },
          hasTouchCamera ? takeBtn('Retake') : null,
          chooseBtn(hasTouchCamera ? 'Choose' : 'Change photo'),
          h('button', {
            class: 'btn btn-ghost', type: 'button',
            onClick: () => {
              clearBlobPreview();
              form.photo = null;
              form.preview = '';
              form.removePhoto = true;
              drawPhoto();
            },
          }, 'Remove')));
    } else {
      photoBox.replaceChildren(
        h('span', { class: 'label' }, 'Photo (optional)'),
        h('div', { class: 'photo-empty' },
          hasTouchCamera ? takeBtn('Take photo') : null,
          chooseBtn(hasTouchCamera ? 'Choose photo' : 'Add a photo')));
    }
  };
  const onPicked = async (input) => {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    showError('');
    try {
      const blob = await shrinkImage(file);
      clearBlobPreview();
      form.photo = blob;
      form.preview = URL.createObjectURL(blob);
      drawPhoto();
    } catch {
      showError('Couldn’t read that photo. Try a different one.');
    }
  };
  cameraInput.addEventListener('change', () => onPicked(cameraInput));
  libraryInput.addEventListener('change', () => onPicked(libraryInput));
  drawPhoto();

  // Name
  const nameInput = h('input', {
    class: 'input', id: 'f-name', type: 'text', placeholder: 'e.g. Chicken curry', maxlength: 200,
    autocomplete: 'off', value: form.name,
    onInput: (e) => { form.name = e.target.value; saveBtn.disabled = !form.name.trim(); },
  });

  // Dates and location
  const useByInput = h('input', { class: 'input', id: 'f-useby', type: 'date', value: form.useBy });
  const hint = h('div', { class: 'hint' });
  const setUseBy = (iso) => { form.useBy = iso; useByInput.value = iso; };

  // Adding: suggest a use-by from the date stored, unless the person picked one.
  const suggest = () => {
    if (!form.useByTouched) setUseBy(addDays(form.dateStored, DEFAULT_DAYS[form.location]));
    hint.textContent = form.useByTouched
      ? 'Custom date'
      : `Suggested: ${DEFAULT_DAYS[form.location]} days for ${form.location} leftovers`;
  };
  // Editing: moving it starts a new clock from today; moving it back restores the saved date.
  const onMove = () => {
    if (form.location === item.location) {
      setUseBy(item.use_by);
      hint.textContent = '';
    } else {
      setUseBy(addDays(today, DEFAULT_DAYS[form.location]));
      hint.textContent = `Moving to the ${placeName(form.location)} today: suggested ${DEFAULT_DAYS[form.location]} days from now (was ${formatDate(item.use_by)}). You can change it.`;
    }
  };

  useByInput.addEventListener('change', (e) => {
    if (!e.target.value) return;
    form.useBy = e.target.value;
    form.useByTouched = true;
    if (editing) hint.textContent = '';
    else suggest();
  });
  const storedInput = h('input', {
    class: 'input', id: 'f-stored', type: 'date', value: form.dateStored, max: today,
    onChange: (e) => {
      if (!e.target.value) return;
      form.dateStored = e.target.value;
      if (!editing) suggest();
    },
  });
  const locBtns = ['fridge', 'freezer'].map((loc) => h('button', {
    class: 'loc', type: 'button', 'aria-pressed': String(form.location === loc), 'data-loc': loc,
    onClick: () => {
      if (form.location === loc) return;
      form.location = loc;
      locBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.loc === loc)));
      if (editing) onMove();
      else suggest();
    },
  }, loc === 'fridge' ? 'Fridge' : 'Freezer'));
  if (!editing) suggest();

  // Save
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'submit', disabled: !form.name.trim() }, 'Save');
  const cancelBtn = h('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, 'Cancel');

  const save = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name || form.saving) return;
    const unlock = (msg) => {
      form.saving = false;
      saveBtn.disabled = false;
      cancelBtn.disabled = false;
      saveBtn.textContent = 'Save';
      showError(msg);
    };
    form.saving = true;
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    saveBtn.textContent = form.photo ? 'Uploading…' : 'Saving…';
    showError('');

    let newPath = null;
    if (form.photo) {
      newPath = `${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await supabase.storage.from('photos')
        .upload(newPath, form.photo, { contentType: 'image/jpeg' });
      if (upErr) return unlock('The photo didn’t upload. Check your connection and try again.');
    }

    const oldPath = editing ? item.photo_path : null;
    const photoPath = newPath || (form.removePhoto ? null : oldPath);
    const fields = {
      name, photo_path: photoPath, location: form.location,
      date_stored: form.dateStored, use_by: form.useBy,
    };
    const { error: dbErr } = editing
      ? await supabase.from('items').update(fields).eq('id', item.id)
      : await supabase.from('items').insert(fields);
    if (dbErr) {
      if (newPath) supabase.storage.from('photos').remove([newPath]);
      return unlock('Couldn’t save. Check your connection and try again.');
    }
    if (oldPath && oldPath !== photoPath) {
      // The old photo is no longer used by anything.
      supabase.storage.from('photos').remove([oldPath]);
      photoUrls.delete(oldPath);
    }
    form.saving = false;
    close();
    if (editing && form.location !== item.location) toast(`Moved “${name}” to the ${placeName(form.location)}`);
    else if (editing) toast('Changes saved');
    loadItems();
  };

  const dialog = h('form', {
    class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'item-title', tabindex: '-1',
    onSubmit: save,
  },
  h('h2', { class: 'dialog-title', id: 'item-title' }, editing ? 'Edit food' : 'Add food'),
  h('div', { class: 'dialog-body' },
    photoBox, cameraInput, libraryInput,
    h('div', { class: 'field' }, h('label', { for: 'f-name' }, 'Name'), nameInput),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', { for: 'f-stored' }, 'Date stored'), storedInput),
      h('div', { class: 'field' },
        h('span', { class: 'label', id: 'loc-label' }, 'Location'),
        h('div', { class: 'loc-buttons', role: 'group', 'aria-labelledby': 'loc-label' }, locBtns))),
    h('div', { class: 'field' }, h('label', { for: 'f-useby' }, 'Use by'), useByInput, hint),
    error),
  h('div', { class: 'dialog-actions' }, cancelBtn, saveBtn));

  const backdrop = h('div', {
    class: 'dialog-backdrop',
    onClick: (e) => { if (e.target === backdrop && !form.saving) close(); },
  }, dialog);

  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  // Back while a save is in progress is ignored, so a half-finished save isn't lost.
  openLayer(() => (form.saving ? false : dismiss()));
  // Adding: jump straight to typing. Editing: don't pop the phone keyboard up uninvited.
  if (editing) dialog.focus();
  else nameInput.focus();
}

/* ---------- toast with optional undo ---------- */

let toastTimer = null;
function toast(message, action) {
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' },
    h('span', null, message),
    action ? h('button', {
      class: 'btn', type: 'button',
      onClick: () => { $toastRoot.replaceChildren(); action.run(); },
    }, action.label) : null);
  $toastRoot.replaceChildren(el);
  toastTimer = setTimeout(() => $toastRoot.replaceChildren(), action ? 7000 : 4000);
}

start();
