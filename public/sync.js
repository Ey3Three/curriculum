// i3 Curriculum Development Map sync engine.
// Works identically in the browser (Notion embed / standalone) and in Node (scripts/notion-sync.mjs).
// Syncs through one private GitHub Gist (i3-curriculum-map.json) and an hourly / on-demand
// GitHub Action that bidirectionally syncs the Notion Curriculum Map DB, Brand Doctrine,
// and the 6 Notion sequence pages.
(function () {
  'use strict';

  const GIST_FILE = 'i3-curriculum-map.json';
  const GIST_DESCRIPTION = 'i3 Curriculum Development Map (private, synced by Ey3Three/curriculum)';
  const SETTINGS_KEY = 'curriculum.sync.v1';
  const ACTIONS_KEY = 'curriculum.actions.v1';
  const SHARED_ACTIONS_KEY = 'ey3three.actions.v1';
  const FOCUS_ACTIONS_KEY = 'focus.actions.v1';
  const MACROS_ACTIONS_KEY = 'macros.actions.v1';
  const WORKFLOW_PATH = '/repos/Ey3Three/curriculum/actions/workflows/notion-sync.yml';
  const API = 'https://api.github.com';
  const MAX_HISTORY = 120;

  const ROW_META_PROPS = ['Name', 'Key', 'Kind', 'Order', 'Column', 'Month', 'Week', 'Focus', 'Sequence page'];
  const CONTENT_PROPS = [
    'Text',
    'Values',
    'Calendar label',
    'North star',
    'Cue',
    'Region',
    'Postures',
    'Actions',
    'Mental',
    'Spirit',
    'Sweet spot',
  ];

  const now = () => new Date().toISOString();
  const later = (a, b) => String(a || '') > String(b || '');

  function parseValues(v) {
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
      try {
        const a = JSON.parse(v);
        if (Array.isArray(a)) return a.map((x) => String(x)).filter(Boolean);
      } catch {
        return v
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      }
    }
    return [];
  }

  function pageIdFromUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const clean = url.split('?')[0].split('#')[0];
    const m = clean.match(/([0-9a-f]{32})$/i);
    if (m) return m[1].toLowerCase();
    const m2 = clean.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m2 ? m2[1].replace(/-/g, '').toLowerCase() : '';
  }

  function canonical(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) {
      return (
        '[' +
        val
          .map((v) => (v === undefined || typeof v === 'function' || typeof v === 'symbol' ? 'null' : canonical(v)))
          .join(',') +
        ']'
      );
    }
    const keys = Object.keys(val).sort();
    const parts = [];
    for (const k of keys) {
      const v = val[k];
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      parts.push(JSON.stringify(k) + ':' + canonical(v));
    }
    return '{' + parts.join(',') + '}';
  }

  const sameData = (a, b) => canonical(a) === canonical(b);

  class SyncError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'SyncError';
      this.status = status;
    }
  }

  function cloneRow(r) {
    if (!r || typeof r !== 'object') return null;
    const copy = {};
    for (const k of Object.keys(r)) {
      if (r[k] === undefined) continue;
      copy[k] = k === 'Values' ? parseValues(r[k]) : r[k];
    }
    if (!Array.isArray(copy.Values)) copy.Values = [];
    return copy;
  }

  function createSeedState(seed) {
    const src = seed || (typeof window !== 'undefined' && window.CurriculumSeed) || {};
    const rows = {};
    const notionPages = {};
    for (const r of src.SNAPSHOT || []) {
      if (!r || !r.Key) continue;
      const copy = cloneRow(r);
      rows[r.Key] = copy;
      const pid = pageIdFromUrl(copy.url);
      if (pid) notionPages[r.Key] = pid;
    }
    const valueText = { ...(src.DEFAULT_VALUE_TEXT || {}) };
    const sequences = {};
    for (const sp of src.SEQUENCE_PAGES || []) {
      sequences[sp.key] = {
        month: sp.month,
        key: sp.key,
        id: sp.id,
        title: sp.title,
        url: sp.url,
        lastEditedTime: '',
        fetchedAt: '',
        blocks: [],
      };
    }
    return ensure({
      version: 1,
      rows,
      valueText,
      sequences,
      meta: {
        fieldStamp: {},
        rowStamp: {},
        deleted: {},
        archivedRows: {},
        history: [],
        notionPages,
        valueStamp: '',
        sequencesStamp: '',
        notionSyncedAt: '',
      },
    });
  }

  function ensure(data) {
    if (!data || typeof data !== 'object') data = {};
    data.version = 1;
    data.rows = data.rows && typeof data.rows === 'object' ? data.rows : {};
    for (const k of Object.keys(data.rows)) {
      if (data.rows[k] && typeof data.rows[k] === 'object') {
        data.rows[k].Key = data.rows[k].Key || k;
        data.rows[k].Values = parseValues(data.rows[k].Values);
      }
    }
    data.valueText = data.valueText && typeof data.valueText === 'object' ? data.valueText : {};
    data.sequences = data.sequences && typeof data.sequences === 'object' ? data.sequences : {};
    data.meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
    const m = data.meta;
    m.fieldStamp = m.fieldStamp && typeof m.fieldStamp === 'object' ? m.fieldStamp : {};
    m.rowStamp = m.rowStamp && typeof m.rowStamp === 'object' ? m.rowStamp : {};
    m.deleted = m.deleted && typeof m.deleted === 'object' ? m.deleted : {};
    m.archivedRows = m.archivedRows && typeof m.archivedRows === 'object' ? m.archivedRows : {};
    m.history = Array.isArray(m.history) ? m.history : [];
    m.notionPages = m.notionPages && typeof m.notionPages === 'object' ? m.notionPages : {};
    m.valueStamp = typeof m.valueStamp === 'string' ? m.valueStamp : '';
    m.sequencesStamp = typeof m.sequencesStamp === 'string' ? m.sequencesStamp : '';
    m.notionSyncedAt = typeof m.notionSyncedAt === 'string' ? m.notionSyncedAt : '';
    return data;
  }

  function recordHistory(data, entry) {
    ensure(data);
    const beforeStr = Array.isArray(entry.before) ? entry.before.join(', ') : String(entry.before || '').trim();
    const afterStr = Array.isArray(entry.after) ? entry.after.join(', ') : String(entry.after || '').trim();
    if (!beforeStr || beforeStr === afterStr) return;
    const item = {
      id: (entry.at || now()) + ':' + entry.key + ':' + entry.prop,
      at: entry.at || now(),
      key: entry.key,
      prop: entry.prop,
      label: entry.label || entry.key,
      before: beforeStr,
      after: afterStr,
    };
    const prev = data.meta.history[0];
    // Coalesce rapid edits to the exact same field within 2 minutes while keeping original `before`
    if (
      prev &&
      prev.key === item.key &&
      prev.prop === item.prop &&
      Date.parse(item.at) - Date.parse(prev.at) < 120000
    ) {
      prev.after = item.after;
      prev.at = item.at;
    } else {
      data.meta.history.unshift(item);
      if (data.meta.history.length > MAX_HISTORY) {
        data.meta.history.length = MAX_HISTORY;
      }
    }
  }

  function setField(data, key, prop, value, stamp) {
    ensure(data);
    const t = stamp || now();
    if (!data.rows[key]) data.rows[key] = { Key: key, Values: [] };
    const row = data.rows[key];
    const normalized = prop === 'Values' ? parseValues(value) : value == null ? '' : String(value);
    const prevVal = prop === 'Values' ? parseValues(row[prop]) : row[prop] == null ? '' : String(row[prop]);
    if (canonical(prevVal) === canonical(normalized)) return false;

    if (prevVal && (typeof prevVal === 'string' ? prevVal.trim() : prevVal.length)) {
      recordHistory(data, {
        at: t,
        key,
        prop,
        label: (row.Name || key) + ' · ' + prop,
        before: prevVal,
        after: normalized,
      });
    }

    row[prop] = normalized;
    data.meta.fieldStamp[key + '|' + prop] = t;
    delete data.meta.deleted[key];
    delete data.meta.archivedRows[key];
    return true;
  }

  function addRow(data, row, stamp) {
    ensure(data);
    const t = stamp || now();
    const copy = cloneRow(row);
    if (!copy || !copy.Key) return false;
    data.rows[copy.Key] = copy;
    data.meta.rowStamp[copy.Key] = t;
    for (const p of CONTENT_PROPS) {
      if (copy[p] !== undefined && copy[p] !== '' && !(Array.isArray(copy[p]) && !copy[p].length)) {
        data.meta.fieldStamp[copy.Key + '|' + p] = t;
      }
    }
    delete data.meta.deleted[copy.Key];
    delete data.meta.archivedRows[copy.Key];
    return true;
  }

  function archiveRow(data, key, stamp) {
    ensure(data);
    const t = stamp || now();
    const existing = data.rows[key];
    if (!existing) return false;
    data.meta.archivedRows[key] = { ...cloneRow(existing), archivedAt: t };
    data.meta.deleted[key] = t;
    delete data.rows[key];
    return true;
  }

  function restoreRow(data, key, stamp) {
    ensure(data);
    const t = stamp || now();
    const archived = data.meta.archivedRows[key];
    if (!archived) return false;
    const copy = cloneRow(archived);
    delete copy.archivedAt;
    data.rows[key] = copy;
    data.meta.rowStamp[key] = t;
    for (const p of CONTENT_PROPS) {
      if (copy[p] !== undefined) data.meta.fieldStamp[key + '|' + p] = t;
    }
    delete data.meta.deleted[key];
    delete data.meta.archivedRows[key];
    return true;
  }

  function mergeMaxMap(a, b) {
    const out = { ...(a || {}) };
    for (const [k, v] of Object.entries(b || {})) {
      if (later(v, out[k])) out[k] = v;
    }
    return out;
  }

  function latestRowActivity(key, data) {
    let best = data.meta.rowStamp[key] || '';
    const prefix = key + '|';
    for (const [fk, ts] of Object.entries(data.meta.fieldStamp || {})) {
      if (fk.startsWith(prefix) && later(ts, best)) best = ts;
    }
    return best;
  }

  function mergeHistory(listA, listB) {
    const byId = new Map();
    for (const item of [...(listA || []), ...(listB || [])]) {
      if (!item || !item.id) continue;
      const have = byId.get(item.id);
      if (!have || later(item.at, have.at)) byId.set(item.id, item);
    }
    return [...byId.values()]
      .sort((x, y) => (later(x.at, y.at) ? -1 : later(y.at, x.at) ? 1 : 0))
      .slice(0, MAX_HISTORY);
  }

  function merge(A, B) {
    const a = ensure(JSON.parse(JSON.stringify(A || {})));
    const b = ensure(JSON.parse(JSON.stringify(B || {})));

    const fieldStamp = mergeMaxMap(a.meta.fieldStamp, b.meta.fieldStamp);
    const rowStamp = mergeMaxMap(a.meta.rowStamp, b.meta.rowStamp);
    const deleted = mergeMaxMap(a.meta.deleted, b.meta.deleted);

    const archivedRows = {};
    for (const k of new Set([...Object.keys(a.meta.archivedRows), ...Object.keys(b.meta.archivedRows)])) {
      const aa = a.meta.archivedRows[k];
      const bb = b.meta.archivedRows[k];
      if (!aa) archivedRows[k] = bb;
      else if (!bb) archivedRows[k] = aa;
      else archivedRows[k] = later(bb.archivedAt, aa.archivedAt) ? bb : aa;
    }

    const rows = {};
    const allKeys = new Set([...Object.keys(a.rows), ...Object.keys(b.rows)]);
    for (const k of allKeys) {
      const ra = a.rows[k];
      const rb = b.rows[k];
      const delTs = deleted[k] || '';
      const actA = ra ? latestRowActivity(k, a) : '';
      const actB = rb ? latestRowActivity(k, b) : '';
      const maxAct = later(actB, actA) ? actB : actA;

      // If deleted at or after the latest edit/creation on either side, deletion wins
      if (delTs && !later(maxAct, delTs)) {
        if (!archivedRows[k] && (ra || rb)) {
          archivedRows[k] = { ...cloneRow(rb || ra), archivedAt: delTs };
        }
        continue;
      }

      // Live row: delete stale archive snapshot if restored
      delete archivedRows[k];

      const base = cloneRow(later(b.meta.rowStamp[k], a.meta.rowStamp[k]) ? rb || ra : ra || rb);
      if (ra && rb) {
        for (const mp of ROW_META_PROPS) {
          if (base[mp] === undefined || base[mp] === '') {
            base[mp] = ra[mp] !== undefined && ra[mp] !== '' ? ra[mp] : rb[mp];
          }
        }
        base.url = rb.url || ra.url || base.url;
        base.notionId = rb.notionId || ra.notionId || base.notionId;
      }

      for (const prop of CONTENT_PROPS) {
        const fk = k + '|' + prop;
        const sa = a.meta.fieldStamp[fk] || '';
        const sb = b.meta.fieldStamp[fk] || '';
        const hasA = ra && ra[prop] !== undefined;
        const hasB = rb && rb[prop] !== undefined;
        if (sa || sb) {
          if (later(sb, sa) && hasB) {
            base[prop] = prop === 'Values' ? parseValues(rb[prop]) : rb[prop];
          } else if (later(sa, sb) && hasA) {
            base[prop] = prop === 'Values' ? parseValues(ra[prop]) : ra[prop];
          } else if (hasA && !hasB) {
            base[prop] = prop === 'Values' ? parseValues(ra[prop]) : ra[prop];
          } else if (hasB && !hasA) {
            base[prop] = prop === 'Values' ? parseValues(rb[prop]) : rb[prop];
          }
        } else if (!hasA && hasB) {
          base[prop] = prop === 'Values' ? parseValues(rb[prop]) : rb[prop];
        } else if (hasA && !hasB) {
          base[prop] = prop === 'Values' ? parseValues(ra[prop]) : ra[prop];
        } else if (hasA && hasB) {
          // Neither side has a fieldStamp (e.g., baseline vs initial Notion pull): prefer newer notionSyncedAt
          const bNewer = later(b.meta.notionSyncedAt, a.meta.notionSyncedAt);
          const pick = bNewer ? rb[prop] : ra[prop];
          base[prop] = prop === 'Values' ? parseValues(pick) : pick;
        }
      }
      base.Key = k;
      if (!Array.isArray(base.Values)) base.Values = [];
      rows[k] = base;
    }

    const bNewerValues = later(b.meta.valueStamp, a.meta.valueStamp);
    const valueText = bNewerValues
      ? { ...a.valueText, ...b.valueText }
      : { ...b.valueText, ...a.valueText };
    const valueStamp = bNewerValues ? b.meta.valueStamp : a.meta.valueStamp;

    const sequences = {};
    for (const k of new Set([...Object.keys(a.sequences), ...Object.keys(b.sequences)])) {
      const sa = a.sequences[k];
      const sb = b.sequences[k];
      if (!sa) sequences[k] = sb;
      else if (!sb) sequences[k] = sa;
      else {
        const tsA = sa.fetchedAt || sa.lastEditedTime || '';
        const tsB = sb.fetchedAt || sb.lastEditedTime || '';
        sequences[k] = later(tsB, tsA) ? sb : sa;
      }
    }
    const bNewerSeq = later(b.meta.sequencesStamp, a.meta.sequencesStamp);
    const sequencesStamp = bNewerSeq ? b.meta.sequencesStamp : a.meta.sequencesStamp;

    const bNewerNotion = later(b.meta.notionSyncedAt, a.meta.notionSyncedAt);
    const notionPages = bNewerNotion
      ? { ...a.meta.notionPages, ...b.meta.notionPages }
      : { ...b.meta.notionPages, ...a.meta.notionPages };
    const notionSyncedAt = bNewerNotion ? b.meta.notionSyncedAt : a.meta.notionSyncedAt;

    return ensure({
      version: 1,
      rows,
      valueText,
      sequences,
      meta: {
        fieldStamp,
        rowStamp,
        deleted,
        archivedRows,
        history: mergeHistory(a.meta.history, b.meta.history),
        notionPages,
        valueStamp,
        sequencesStamp,
        notionSyncedAt,
      },
    });
  }

  // ---------- GitHub Gist & Actions REST ----------
  function fetchOpts(init = {}) {
    const opts = { cache: 'no-store', ...init };
    if (!opts.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      opts.signal = AbortSignal.timeout(15000);
    }
    return opts;
  }

  async function gh(token, path, init = {}) {
    const method = (init.method || 'GET').toUpperCase();
    const res = await fetch(
      API + path,
      fetchOpts({
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      }),
    );
    if (res.status === 401) throw new SyncError('GitHub rejected the token.', 401);
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw new SyncError('GitHub returned ' + res.status + '.', res.status);
    if (res.status === 204) return null;
    return res.json();
  }

  async function findGist(token) {
    for (let page = 1; page <= 10; page++) {
      const gists = await gh(token, '/gists?per_page=100&page=' + page);
      if (!gists || !gists.length) return undefined;
      const hit = gists.find((g) => g.files && g.files[GIST_FILE]);
      if (hit) return hit.id;
      if (gists.length < 100) return undefined;
    }
    return undefined;
  }

  async function readGist(token, id) {
    const g = await gh(token, '/gists/' + id);
    if (!g) return null;
    const f = g.files && g.files[GIST_FILE];
    if (!f) return null;
    let text;
    if (f.truncated) {
      const rawRes = await fetch(f.raw_url, fetchOpts());
      if (!rawRes.ok) throw new SyncError('Failed to fetch full gist file (' + rawRes.status + ').', rawRes.status);
      text = await rawRes.text();
    } else {
      text = f.content;
    }
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new SyncError('Remote gist file is not a valid JSON object.');
      }
      return ensure(parsed);
    } catch (err) {
      if (err instanceof SyncError) throw err;
      throw new SyncError('Remote gist file contains invalid JSON.');
    }
  }

  async function writeGist(token, id, data) {
    const files = { [GIST_FILE]: { content: JSON.stringify(data, null, 1) } };
    if (id) {
      await gh(token, '/gists/' + id, { method: 'PATCH', body: JSON.stringify({ description: GIST_DESCRIPTION, files }) });
      return id;
    }
    const created = await gh(token, '/gists', {
      method: 'POST',
      body: JSON.stringify({ description: GIST_DESCRIPTION, public: false, files }),
    });
    return created.id;
  }

  // ---------- token discovery (shared across ey3three.github.io) ----------
  function parseStoredToken(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{')) {
      try {
        const obj = JSON.parse(trimmed);
        return typeof obj?.token === 'string' ? obj.token.trim() : '';
      } catch {
        return '';
      }
    }
    return trimmed;
  }

  function settings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveSettings(s) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s || {}));
    } catch {
      /* ignore */
    }
  }

  async function savedGistToken() {
    try {
      for (const k of [SETTINGS_KEY, 'macros.sync.v1', 'yogaJourney.sync.v1', 'focus.sync.v1']) {
        const tok = parseStoredToken(localStorage.getItem(k));
        if (tok) return tok;
      }
    } catch {
      /* ignore */
    }
    if (typeof indexedDB === 'undefined') return null;
    try {
      const dbs = indexedDB.databases ? await indexedDB.databases() : [];
      if (!dbs.some((d) => d.name === 'study')) return null;
      return await new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve(val);
        };
        const timeout = setTimeout(() => done(null), 2000);
        const req = indexedDB.open('study');
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
        req.onsuccess = () => {
          const db = req.result;
          if (settled) {
            db.close();
            return;
          }
          try {
            const g = db.transaction('kv', 'readonly').objectStore('kv').get('settings');
            g.onsuccess = () => {
              db.close();
              const tok = g.result && typeof g.result.gistToken === 'string' ? g.result.gistToken.trim() : '';
              done(tok || null);
            };
            g.onerror = () => {
              db.close();
              done(null);
            };
          } catch {
            db.close();
            done(null);
          }
        };
      });
    } catch {
      return null;
    }
  }

  function readActionsToken() {
    try {
      for (const key of [ACTIONS_KEY, SHARED_ACTIONS_KEY, FOCUS_ACTIONS_KEY, MACROS_ACTIONS_KEY]) {
        const tok = parseStoredToken(localStorage.getItem(key));
        if (tok) return tok;
      }
    } catch {
      /* ignore */
    }
    return '';
  }

  function saveActionsToken(token) {
    const trimmed = String(token || '').trim();
    try {
      if (trimmed) {
        localStorage.setItem(ACTIONS_KEY, trimmed);
        localStorage.setItem(SHARED_ACTIONS_KEY, trimmed);
      } else {
        localStorage.removeItem(ACTIONS_KEY);
      }
    } catch {
      /* ignore */
    }
  }

  async function actionsReq(token, path, init = {}) {
    const res = await fetch(
      API + path,
      fetchOpts({
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      }),
    );
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new SyncError('Actions token needs "Actions: Read and write" for Ey3Three/curriculum.', res.status);
    }
    if (!res.ok) throw new SyncError('GitHub Actions returned ' + res.status + '.', res.status);
    if (res.status === 204) return null;
    return res.json();
  }

  async function runNotionSync(actionsToken, onStatus, opts = {}) {
    const token = String(actionsToken || '').trim();
    if (!token) throw new SyncError('Missing GitHub Actions token.', 401);
    const pollIntervalMs = opts.pollIntervalMs ?? 3000;
    const timeoutMs = opts.timeoutMs ?? 120000;
    const runsPath = WORKFLOW_PATH + '/runs?event=workflow_dispatch&per_page=5';

    const before = await actionsReq(token, runsPath, { method: 'GET' });
    const beforeRuns = Array.isArray(before?.workflow_runs) ? before.workflow_runs : [];
    const prevId = beforeRuns.reduce((max, r) => Math.max(max, Number(r?.id) || 0), 0);

    if (onStatus) onStatus('Starting Notion sync…');
    await actionsReq(token, WORKFLOW_PATH + '/dispatches', {
      method: 'POST',
      body: JSON.stringify({ ref: 'main' }),
    });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      let data;
      try {
        data = await actionsReq(token, runsPath, { method: 'GET' });
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403 || err.status === 404)) throw err;
        continue;
      }
      const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      const match = runs.find((r) => (Number(r?.id) || 0) > prevId);
      if (match) {
        if (match.status === 'completed') return match.conclusion === 'success';
        if (onStatus) onStatus('Syncing with Notion…');
      }
    }
    throw new SyncError('Notion sync timed out. Check GitHub Actions.', 408);
  }

  // ---------- browser runtime controller ----------
  let hooks = null;
  let busy = false;
  let notionBusy = false;
  let timer = null;
  let lastSyncAt = 0;
  let rev = 0;
  let pendingSync = false;
  let listenersBound = false;

  function emitStatus(text, tone) {
    if (hooks && typeof hooks.onStatus === 'function') hooks.onStatus(text, tone || '');
  }

  async function syncGistNow(opts = {}) {
    clearTimeout(timer);
    timer = null;
    if (!hooks) return { ok: false, reason: 'not-started' };
    let s = settings();
    if (!s.token && opts.autoAdopt !== false) {
      const discovered = await savedGistToken();
      if (discovered) {
        s = { ...s, token: discovered };
        saveSettings(s);
      }
    }
    if (!s.token) {
      emitStatus('Saved in this browser · Connect Gist to sync with Notion.', '');
      return { ok: false, reason: 'no-token' };
    }
    if (busy) {
      pendingSync = true;
      return { ok: false, reason: 'busy' };
    }
    busy = true;
    pendingSync = false;
    emitStatus('Syncing Gist…', '');
    try {
      let id = s.gistId;
      let remote = id ? await readGist(s.token, id) : null;
      if (!remote) {
        id = await findGist(s.token);
        remote = id ? await readGist(s.token, id) : null;
      }
      const snapRev = rev;
      const local = ensure(JSON.parse(JSON.stringify(hooks.getData())));
      const merged = remote ? merge(local, remote) : local;
      if (!remote || !sameData(merged, remote)) {
        id = await writeGist(s.token, id, merged);
      }
      saveSettings({ ...settings(), token: s.token, gistId: id, lastSync: now() });
      if (rev !== snapRev) {
        const latestLocal = ensure(JSON.parse(JSON.stringify(hooks.getData())));
        const remerged = merge(latestLocal, merged);
        if (!sameData(remerged, latestLocal)) hooks.applyData(remerged);
        pendingSync = true;
      } else if (!sameData(merged, local)) {
        hooks.applyData(merged);
      }
      lastSyncAt = Date.now();
      const nSync = merged.meta && merged.meta.notionSyncedAt;
      const label = nSync
        ? 'Synced · Notion ' + new Date(nSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : 'Synced with Gist · Ready for Notion sync';
      emitStatus(label, 'ok');
      return { ok: true, gistId: id, data: merged };
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403)) {
        emitStatus('GitHub token rejected · open Sync settings.', 'err');
      } else {
        emitStatus('Saved locally · will retry Gist sync.', 'err');
      }
      return { ok: false, error: err };
    } finally {
      busy = false;
      if (pendingSync) {
        pendingSync = false;
        schedule();
      }
    }
  }

  async function syncWithNotion() {
    if (notionBusy) return { ok: false, reason: 'busy' };
    const gistRes = await syncGistNow();
    const actionsToken = readActionsToken();
    if (!actionsToken) {
      return { ok: false, reason: 'need-actions-token', gistOk: gistRes.ok };
    }
    notionBusy = true;
    try {
      emitStatus('Triggering Notion sync…', '');
      const ok = await runNotionSync(actionsToken, (msg) => emitStatus(msg, ''));
      if (!ok) {
        emitStatus('Notion sync workflow failed · check GitHub Actions.', 'err');
        return { ok: false, reason: 'workflow-failed' };
      }
      await syncGistNow();
      emitStatus('Synced with Notion.', 'ok');
      return { ok: true };
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403 || err.status === 404)) {
        emitStatus('Actions token needs Ey3Three/curriculum permission.', 'err');
        return { ok: false, reason: 'bad-actions-token', error: err };
      }
      emitStatus(err && err.message ? err.message : 'Notion sync failed.', 'err');
      return { ok: false, error: err };
    } finally {
      notionBusy = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      syncGistNow();
    }, 1800);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function changed() {
    rev++;
    schedule();
  }

  function start(appHooks, opts = {}) {
    clearTimeout(timer);
    timer = null;
    hooks = appHooks;
    if (opts.immediate !== false) syncGistNow();
    if (!listenersBound) {
      listenersBound = true;
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && Date.now() - lastSyncAt > 60000) {
            syncGistNow();
          }
        });
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('online', () => syncGistNow());
      }
    }
  }

  window.CurriculumSync = {
    GIST_FILE,
    GIST_DESCRIPTION,
    ROW_META_PROPS,
    CONTENT_PROPS,
    SyncError,
    parseValues,
    pageIdFromUrl,
    canonical,
    sameData,
    createSeedState,
    ensure,
    setField,
    addRow,
    archiveRow,
    restoreRow,
    merge,
    gh,
    findGist,
    readGist,
    writeGist,
    settings,
    saveSettings,
    savedGistToken,
    readActionsToken,
    saveActionsToken,
    runNotionSync,
    syncGistNow,
    syncWithNotion,
    changed,
    start,
  };
})();
