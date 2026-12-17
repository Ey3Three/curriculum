(function () {
  'use strict';

  const Seed = window.CurriculumSeed;
  const Sync = window.CurriculumSync;

  const LOCAL_DATA_KEY = 'curriculum.data.v1';
  const TAB_KEY = 'curriculum.tab.v1';
  const THEME_KEY = 'curriculum.theme.v1';
  const COMPACT_KEY = 'curriculum.compact.v1';
  const GAPS_KEY = 'curriculum.gaps.v1';
  const COLLAPSE_KEY = 'curriculum.collapse.v1';
  const START_MONTH = 3;

  // DOM refs
  const statusEl = document.getElementById('status');
  const noticeEl = document.getElementById('notice');
  const editBtn = document.getElementById('editBtn');
  const syncNotionBtn = document.getElementById('syncNotionBtn');
  const syncDrawerBtn = document.getElementById('syncDrawerBtn');
  const syncDrawer = document.getElementById('syncDrawer');
  const closeSyncDrawerBtn = document.getElementById('closeSyncDrawerBtn');
  const syncGistOnlyBtn = document.getElementById('syncGistOnlyBtn');
  const syncNotionDrawerBtn = document.getElementById('syncNotionDrawerBtn');
  const syncMetaInfo = document.getElementById('syncMetaInfo');
  const gistTokenArea = document.getElementById('gistTokenArea');
  const actionsTokenArea = document.getElementById('actionsTokenArea');
  const briefBtn = document.getElementById('briefBtn');
  const historyBtn = document.getElementById('historyBtn');
  const historyCountEl = document.getElementById('historyCount');
  const gapsBtn = document.getElementById('gapsBtn');
  const compactBtn = document.getElementById('compactBtn');
  const themeBtn = document.getElementById('themeBtn');
  const exportBtn = document.getElementById('exportBtn');
  const importBtn = document.getElementById('importBtn');
  const importFile = document.getElementById('importFile');
  const resetBtn = document.getElementById('resetBtn');
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const searchMeta = document.getElementById('searchMeta');
  const doctrineBadge = document.getElementById('doctrineBadge');
  const addPrincipleBtn = document.getElementById('addPrincipleBtn');
  const addOpenBtn = document.getElementById('addOpenBtn');

  // Brief Modal
  const briefModal = document.getElementById('briefModal');
  const briefTitle = document.getElementById('briefTitle');
  const briefContent = document.getElementById('briefContent');
  const briefCopyStatus = document.getElementById('briefCopyStatus');
  const copyBriefBtn = document.getElementById('copyBriefBtn');
  const closeBriefBtn = document.getElementById('closeBriefBtn');
  const doneBriefBtn = document.getElementById('doneBriefBtn');
  const briefFmtText = document.getElementById('briefFmtText');
  const briefFmtMd = document.getElementById('briefFmtMd');
  const briefIncludeSeq = document.getElementById('briefIncludeSeq');

  // History Modal
  const historyModal = document.getElementById('historyModal');
  const historyBody = document.getElementById('historyBody');
  const closeHistoryBtn = document.getElementById('closeHistoryBtn');
  const doneHistoryBtn = document.getElementById('doneHistoryBtn');

  // App state
  let state = null;
  let editable = false;
  let activeValue = 'ALL';
  let searchTerm = '';
  let currentMonth = START_MONTH;
  let themeMode = 'auto';
  let compactMode = false;
  let showGaps = false;
  let collapsedSections = {};
  let briefCtx = { month: START_MONTH, week: null, format: 'text', includeSeq: false };
  let lastFocusedEl = null;
  let pendingTimers = {};
  let resetArmed = null;

  // ---------- helpers ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim();
  }

  function setStatus(text, tone) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = 'status' + (tone === 'err' ? ' err' : tone === 'ok' ? ' ok' : '');
  }

  function formatShortTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function byKind(kind) {
    return Object.keys(state.rows)
      .map((k) => state.rows[k])
      .filter((r) => r && r.Kind === kind)
      .sort((a, b) => (a.Order || 0) - (b.Order || 0));
  }

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_DATA_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }

  function loadLocal() {
    const seed = Sync.createSeedState(Seed);
    try {
      const raw = localStorage.getItem(LOCAL_DATA_KEY);
      if (!raw) return seed;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.rows) return seed;
      return Sync.merge(seed, parsed);
    } catch {
      return seed;
    }
  }

  function flattenSequenceBlocks(blocks, depth) {
    const lines = [];
    const indent = '  '.repeat(depth || 0);
    for (const b of blocks || []) {
      if (!b || !b.type) continue;
      if (b.type === 'divider') {
        lines.push(indent + '---');
        continue;
      }
      if (b.type === 'table' && Array.isArray(b.rows)) {
        for (const row of b.rows) {
          lines.push(indent + '| ' + row.join(' | ') + ' |');
        }
        continue;
      }
      const txt = norm(b.text);
      if (b.type === 'heading_1') lines.push('# ' + txt);
      else if (b.type === 'heading_2') lines.push('## ' + txt);
      else if (b.type === 'heading_3') lines.push('### ' + txt);
      else if (b.type === 'bulleted_list_item') lines.push(indent + '- ' + txt);
      else if (b.type === 'numbered_list_item') lines.push(indent + '1. ' + txt);
      else if (b.type === 'to_do') lines.push(indent + (b.checked ? '[x] ' : '[ ] ') + txt);
      else if (b.type === 'callout') lines.push(indent + (b.icon ? b.icon + ' ' : '> ') + txt);
      else if (b.type === 'quote') lines.push(indent + '> ' + txt);
      else if (b.type === 'toggle') lines.push(indent + '▸ ' + txt);
      else if (txt) lines.push(indent + txt);
      if (Array.isArray(b.children) && b.children.length) {
        lines.push(...flattenSequenceBlocks(b.children, (depth || 0) + 1));
      }
    }
    return lines;
  }

  function countSequenceSearchHits(seq, q) {
    if (!q || !seq || !Array.isArray(seq.blocks)) return 0;
    let hits = 0;
    function walk(blocks) {
      for (const b of blocks || []) {
        if (!b) continue;
        const text =
          b.type === 'table' && Array.isArray(b.rows)
            ? b.rows.map((r) => r.join(' ')).join(' ')
            : String(b.text || '');
        if (text.toLowerCase().includes(q)) hits++;
        if (Array.isArray(b.children)) walk(b.children);
      }
    }
    walk(seq.blocks);
    return hits;
  }

  function monthCompleteness(mNum) {
    const mKey = 'm' + mNum;
    const mRow = state.rows[mKey] || {};
    const checkFields = [mRow['North star']];
    for (const q of Seed.QUESTIONS) checkFields.push(mRow[q[0]]);
    for (let w = 1; w <= 4; w++) {
      const wr = state.rows[mKey + '-w' + w] || {};
      checkFields.push(wr.Cue);
      for (const q of Seed.QUESTIONS) checkFields.push(wr[q[0]]);
      checkFields.push(wr['Sweet spot']);
    }
    const filled = checkFields.filter((v) => norm(v).length > 0).length;
    return { filled, total: checkFields.length, open: checkFields.length - filled };
  }

  // ---------- theme, compact, gaps, embed ----------
  function applyTheme(mode) {
    themeMode = mode;
    const root = document.documentElement;
    if (mode === 'light') root.setAttribute('data-theme', 'light');
    else if (mode === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    if (themeBtn) {
      themeBtn.textContent = mode === 'auto' ? 'Theme: Auto' : mode === 'light' ? 'Theme: Light' : 'Theme: Dark';
    }
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      /* ignore */
    }
  }

  function applyCompact(on) {
    compactMode = Boolean(on);
    document.body.classList.toggle('is-compact', compactMode);
    if (compactBtn) {
      compactBtn.setAttribute('aria-pressed', compactMode ? 'true' : 'false');
      compactBtn.textContent = compactMode ? 'Compact: On' : 'Compact: Off';
      compactBtn.classList.toggle('active-toggle', compactMode);
    }
    try {
      localStorage.setItem(COMPACT_KEY, compactMode ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  function applyShowGaps(on) {
    showGaps = Boolean(on);
    document.body.classList.toggle('show-gaps', showGaps);
    if (gapsBtn) {
      gapsBtn.setAttribute('aria-pressed', showGaps ? 'true' : 'false');
      gapsBtn.textContent = showGaps ? 'Showing Gaps' : 'Show Gaps';
      gapsBtn.classList.toggle('active-toggle', showGaps);
    }
    try {
      localStorage.setItem(GAPS_KEY, showGaps ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  function applyCollapseState() {
    document.querySelectorAll('.collapse-btn[data-collapse]').forEach((btn) => {
      const targetId = btn.getAttribute('data-collapse');
      const target = document.getElementById(targetId);
      const isCollapsed = Boolean(collapsedSections[targetId]);
      if (target) target.hidden = isCollapsed;
      btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
      btn.textContent = isCollapsed ? 'Expand' : 'Collapse';
    });
  }

  // ---------- field helpers ----------
  function field(tag, cls, key, prop, ph) {
    const f = document.createElement(tag);
    if (cls) f.className = cls;
    f.setAttribute('data-row', key);
    f.setAttribute('data-prop', prop);
    if (tag === 'input') {
      f.type = 'text';
      f.placeholder = ph || '';
      f.readOnly = !editable;
    } else {
      f.setAttribute('data-ph', ph || 'Empty');
      f.setAttribute('contenteditable', editable ? 'true' : 'false');
    }
    return f;
  }

  function allFields() {
    return Array.from(document.querySelectorAll('[data-row][data-prop]'));
  }

  function readField(f) {
    return f.tagName === 'INPUT' ? f.value : f.textContent;
  }

  function writeField(f, v) {
    if (f.tagName === 'INPUT') f.value = v;
    else f.textContent = v;
    updateEmptySlotClass(f);
  }

  function updateEmptySlotClass(f) {
    const val = norm(readField(f));
    const isEmpty = val.length === 0;
    f.classList.toggle('is-empty-slot', isEmpty);
    const parentCard = f.closest('.card');
    if (parentCard) parentCard.classList.toggle('is-empty-slot', isEmpty);
  }

  function setEditable(on) {
    editable = Boolean(on);
    allFields().forEach((f) => {
      if (f.tagName === 'INPUT') f.readOnly = !editable;
      else f.setAttribute('contenteditable', editable ? 'true' : 'false');
    });
    document.querySelectorAll('.tags button').forEach((b) => {
      b.disabled = !editable;
    });
    document.querySelectorAll('.edit-only').forEach((elItem) => {
      elItem.hidden = !editable;
    });
    if (editBtn) {
      editBtn.setAttribute('aria-pressed', editable ? 'true' : 'false');
      editBtn.textContent = editable ? 'Edit Mode: On' : 'Edit Mode: Off';
      editBtn.classList.toggle('active-toggle', editable);
      editBtn.classList.toggle('primary', !editable);
    }
  }

  // ---------- builders ----------
  function buildFilterChips() {
    const wrap = document.getElementById('valueFilters');
    if (!wrap) return;
    wrap.textContent = '';
    wrap.appendChild(el('span', 'filter-label', 'Value filter:'));

    const allBtn = el('button', 'chip-btn', 'All values');
    allBtn.type = 'button';
    allBtn.setAttribute('aria-pressed', activeValue === 'ALL' ? 'true' : 'false');
    allBtn.addEventListener('click', () => {
      activeValue = 'ALL';
      syncFilterChips();
      applyFiltersAndSearch();
    });
    wrap.appendChild(allBtn);

    Seed.VALUES.forEach((v) => {
      const btn = el('button', 'chip-btn', v);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', activeValue === v ? 'true' : 'false');
      btn.addEventListener('click', () => {
        activeValue = activeValue === v ? 'ALL' : v;
        syncFilterChips();
        applyFiltersAndSearch();
      });
      wrap.appendChild(btn);
    });
  }

  function syncFilterChips() {
    document.querySelectorAll('#valueFilters .chip-btn').forEach((b) => {
      const txt = b.textContent;
      const pressed = (activeValue === 'ALL' && txt === 'All values') || txt === activeValue;
      b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    });
  }

  function buildValues() {
    const wrap = document.getElementById('values');
    if (!wrap) return;
    wrap.textContent = '';
    if (doctrineBadge) {
      doctrineBadge.textContent = state.meta.valueStamp
        ? 'Brand Doctrine · Synced ' + formatShortTime(state.meta.valueStamp)
        : 'Brand Doctrine';
    }
    Seed.VALUES.forEach((v, i) => {
      const cell = el('div', 'cell');
      const card = el('div', 'value' + (i === 3 ? ' foundation' : ''));
      card.setAttribute('data-value-card', v);
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', 'Filter objectives by ' + v);
      card.appendChild(el('span', 'rank', String(i + 1)));
      card.appendChild(el('h3', null, v));
      const m = el('p', 'meaning');
      m.setAttribute('data-value', v);
      m.textContent = state.valueText[v] || Seed.DEFAULT_VALUE_TEXT[v] || '';
      card.appendChild(m);
      const s = el('p', 'serves');
      s.setAttribute('data-serves', v);
      card.appendChild(s);

      const toggleVal = () => {
        activeValue = activeValue === v ? 'ALL' : v;
        syncFilterChips();
        applyFiltersAndSearch();
      };
      card.addEventListener('click', toggleVal);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          toggleVal();
        }
      });
      cell.appendChild(card);
      wrap.appendChild(cell);
    });
  }

  function refreshServes() {
    const objs = byKind('Objective');
    Seed.VALUES.forEach((v) => {
      const target = document.querySelector('[data-serves="' + v + '"]');
      if (!target) return;
      const hits = objs
        .filter((o) => (o.Values || []).includes(v))
        .map((o) => {
          const col = Seed.COLUMNS.find((c) => c.name === o.Column);
          const n = String(o.Key || '').split('-').pop();
          return (col ? col.short : o.Column) + ' ' + n;
        });
      target.textContent = '';
      target.appendChild(el('b', null, hits.length ? 'Objectives (' + hits.length + '): ' : 'No objective tagged yet'));
      if (hits.length) target.appendChild(document.createTextNode(hits.join(', ')));
    });
  }

  function tagButtons(o) {
    const t = el('div', 'tags');
    t.setAttribute('data-tags', o.Key);
    Seed.VALUES.forEach((v) => {
      const b = el('button', null, v);
      b.type = 'button';
      b.setAttribute('data-value', v);
      b.setAttribute('aria-pressed', (o.Values || []).includes(v) ? 'true' : 'false');
      b.disabled = !editable;
      b.addEventListener('click', () => toggleValue(o.Key, v));
      t.appendChild(b);
    });
    return t;
  }

  function buildObjectives() {
    const wrap = document.getElementById('objectives');
    if (!wrap) return;
    wrap.textContent = '';
    const objs = byKind('Objective');
    Seed.COLUMNS.forEach((c) => {
      const cell = el('div', 'cell');
      const col = el('div', 'goal-col');
      const head = el('div', 'goal-head', c.name);
      if (c.sub) head.appendChild(el('span', null, c.sub));
      col.appendChild(head);

      objs
        .filter((o) => o.Column === c.name)
        .forEach((o) => {
          const box = el('div', 'obj');
          box.setAttribute('data-obj-key', o.Key);
          const g = field('div', 'goal', o.Key, 'Text', 'Write teaching objective…');
          g.textContent = o.Text || '';
          updateEmptySlotClass(g);
          box.appendChild(g);

          const foot = el('div', 'obj-foot');
          foot.appendChild(tagButtons(o));

          const archBtn = el('button', 'danger-btn edit-only', 'Archive');
          archBtn.type = 'button';
          archBtn.hidden = !editable;
          archBtn.title = 'Archive objective (saved in Wording History)';
          archBtn.addEventListener('click', () => handleArchiveRow(o.Key, 'objective'));
          foot.appendChild(archBtn);

          box.appendChild(foot);
          col.appendChild(box);
        });

      const addBtn = el('button', 'col-add-btn edit-only', '+ Add ' + c.short + ' Objective');
      addBtn.type = 'button';
      addBtn.hidden = !editable;
      addBtn.addEventListener('click', () => addObjective(c));
      col.appendChild(addBtn);

      cell.appendChild(col);
      wrap.appendChild(cell);
    });
  }

  function card(key, prop, question, cls) {
    const c = el('div', cls || 'card');
    c.appendChild(el('div', 'q', question));
    const a = field('div', 'a', key, prop, 'Empty');
    a.textContent = (state.rows[key] && state.rows[key][prop]) || '';
    c.appendChild(a);
    updateEmptySlotClass(a);
    return c;
  }

  // ---------- 6-month compass ----------
  function polarPoint(cx, cy, r, deg) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function arcPath(cx, cy, r, startDeg, endDeg) {
    const p1 = polarPoint(cx, cy, r, startDeg);
    const p2 = polarPoint(cx, cy, r, endDeg);
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  function renderCompass() {
    const group = document.getElementById('compassSectors');
    if (!group) return;
    group.textContent = '';
    const months = byKind('Month');
    const total = months.length || 6;
    const step = 360 / total;
    const gap = 5;
    const cx = 160;
    const cy = 104;
    const rArc = 70;
    const rLbl = 90;
    const colors = ['#d9730d', '#337ea9', '#ce1126', '#9065b0', '#337ea9', '#d9730d'];

    months.forEach((m, idx) => {
      const mNum = m.Month || idx + 1;
      const a1 = idx * step + gap / 2;
      const a2 = (idx + 1) * step - gap / 2;
      const mid = (a1 + a2) / 2;
      const isSel = mNum === currentMonth;

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'compass-sector' + (isSel ? ' is-active' : ''));
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      g.setAttribute('aria-label', 'Select Month ' + mNum);

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', arcPath(cx, cy, rArc, a1, a2));
      path.setAttribute('class', 'compass-arc');
      path.setAttribute('stroke', isSel ? 'var(--red)' : colors[idx % colors.length]);
      path.setAttribute('opacity', isSel ? '1' : '0.68');
      g.appendChild(path);

      const pt = polarPoint(cx, cy, rLbl, mid);
      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      txt.setAttribute('x', pt.x.toFixed(1));
      txt.setAttribute('y', (pt.y + 3.5).toFixed(1));
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('class', 'compass-lbl');
      txt.textContent = 'M' + mNum;
      g.appendChild(txt);

      g.addEventListener('click', () => selectMonth(mNum));
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          selectMonth(mNum);
        }
      });
      group.appendChild(g);
    });

    const mObj = state.rows['m' + currentMonth] || {};
    const codeEl = document.getElementById('compassCode');
    const nameEl = document.getElementById('compassName');
    if (codeEl) codeEl.textContent = 'MONTH ' + currentMonth + ' OF ' + total;
    if (nameEl) nameEl.textContent = (mObj.Name || 'Month ' + currentMonth).split('· ').pop();
  }

  // ---------- Notion Sequence Page Renderer ----------
  function renderNotionBlocks(blocks, q) {
    const frag = document.createDocumentFragment();
    let listEl = null;
    let listType = null;

    const flushList = () => {
      if (listEl) {
        frag.appendChild(listEl);
        listEl = null;
        listType = null;
      }
    };

    for (const b of blocks || []) {
      if (!b || !b.type) continue;
      const text = String(b.text || '');
      const isHit = Boolean(q && text.toLowerCase().includes(q));

      if (b.type === 'bulleted_list_item' || b.type === 'numbered_list_item') {
        const want = b.type === 'bulleted_list_item' ? 'ul' : 'ol';
        if (listType !== want) {
          flushList();
          listEl = el(want, want === 'ul' ? 'nb-ul' : 'nb-ol');
          listType = want;
        }
        const li = el('li', 'nb-li' + (isHit ? ' nb-hit' : ''), text);
        if (Array.isArray(b.children) && b.children.length) {
          li.appendChild(renderNotionBlocks(b.children, q));
        }
        listEl.appendChild(li);
        continue;
      }

      flushList();

      if (b.type === 'heading_1') {
        frag.appendChild(el('div', 'nb-h1' + (isHit ? ' nb-hit' : ''), text));
      } else if (b.type === 'heading_2') {
        frag.appendChild(el('div', 'nb-h2' + (isHit ? ' nb-hit' : ''), text));
      } else if (b.type === 'heading_3') {
        frag.appendChild(el('div', 'nb-h3' + (isHit ? ' nb-hit' : ''), text));
      } else if (b.type === 'callout') {
        const box = el('div', 'nb-callout' + (isHit ? ' nb-hit' : ''), (b.icon ? b.icon + ' ' : '') + text);
        if (Array.isArray(b.children) && b.children.length) box.appendChild(renderNotionBlocks(b.children, q));
        frag.appendChild(box);
      } else if (b.type === 'quote') {
        frag.appendChild(el('blockquote', 'nb-quote' + (isHit ? ' nb-hit' : ''), text));
      } else if (b.type === 'toggle') {
        const det = el('details', 'nb-toggle' + (isHit ? ' nb-hit' : ''));
        if (isHit) det.open = true;
        det.appendChild(el('summary', null, text || 'Toggle'));
        if (Array.isArray(b.children) && b.children.length) det.appendChild(renderNotionBlocks(b.children, q));
        frag.appendChild(det);
      } else if (b.type === 'to_do') {
        const row = el('div', 'nb-todo' + (b.checked ? ' is-done' : '') + (isHit ? ' nb-hit' : ''));
        row.appendChild(el('span', 'nb-todo-box', b.checked ? '✓' : ''));
        row.appendChild(el('span', null, text));
        frag.appendChild(row);
      } else if (b.type === 'divider') {
        frag.appendChild(el('hr', 'nb-hr'));
      } else if (b.type === 'table' && Array.isArray(b.rows)) {
        const tbl = el('table', 'nb-table');
        b.rows.forEach((cells, rIdx) => {
          const tr = el('tr');
          (cells || []).forEach((cellTxt) => {
            const cell = el(rIdx === 0 ? 'th' : 'td', null, cellTxt);
            if (q && String(cellTxt || '').toLowerCase().includes(q)) cell.classList.add('nb-hit');
            tr.appendChild(cell);
          });
          tbl.appendChild(tr);
        });
        frag.appendChild(tbl);
      } else if (text) {
        const p = el('p', 'nb-p' + (isHit ? ' nb-hit' : ''), text);
        if (Array.isArray(b.children) && b.children.length) p.appendChild(renderNotionBlocks(b.children, q));
        frag.appendChild(p);
      }
    }
    flushList();
    return frag;
  }

  function buildSequenceDrawer(m) {
    const seqMeta = Seed.SEQUENCE_PAGES.find((s) => s.key === m.Key) || {};
    const seq = state.sequences[m.Key] || {
      key: m.Key,
      title: seqMeta.title || m.Name,
      url: m['Sequence page'] || seqMeta.url || '',
      blocks: [],
    };
    const det = el('details', 'seq-drawer');
    det.setAttribute('data-seq-drawer', m.Key);

    const sum = el('summary');
    const left = el('div');
    left.appendChild(el('span', 'seq-drawer-title', 'Notion Sequence Notes · ' + (seq.title || m.Name)));
    const blockCount = Array.isArray(seq.blocks) ? seq.blocks.length : 0;
    const metaText = seq.error
      ? 'Notion access note: ' + seq.error
      : blockCount
        ? blockCount + ' top-level blocks · Updated ' + (formatShortTime(seq.lastEditedTime || seq.fetchedAt) || 'synced')
        : 'Not pulled yet · Click Sync Notion to load live page blocks';
    left.appendChild(el('span', 'seq-drawer-meta', metaText));
    sum.appendChild(left);
    sum.appendChild(el('span', 'meta-badge', blockCount ? 'Expand ▾' : 'Pending sync'));
    det.appendChild(sum);

    const body = el('div', 'seq-drawer-body');
    body.setAttribute('data-seq-body', m.Key);
    if (blockCount) {
      body.appendChild(renderNotionBlocks(seq.blocks, norm(searchTerm).toLowerCase()));
    } else {
      body.appendChild(
        el(
          'p',
          'seq-empty',
          seq.error
            ? seq.error + ' Share this sequence page with your Notion integration (••• → Connections) and sync again.'
            : 'Once Notion sync runs, the headings, callouts, cues, and posture toggles from this Notion sequence page appear live right here.',
        ),
      );
    }
    det.appendChild(body);

    const foot = el('div', 'seq-drawer-actions');
    const link = el('a', 'seq-link', 'Open sequence page in Notion ↗');
    link.href = seq.url || m['Sequence page'] || seqMeta.url || '#';
    link.target = '_blank';
    link.rel = 'noopener';
    foot.appendChild(link);

    const copyBtn = el('button', 'subtle', 'Copy Sequence Notes');
    copyBtn.type = 'button';
    copyBtn.disabled = !blockCount;
    copyBtn.addEventListener('click', () => {
      const txt = flattenSequenceBlocks(seq.blocks, 0).join('\n');
      copyText(txt, () => setStatus('Copied Month ' + m.Month + ' sequence notes.', 'ok'));
    });
    foot.appendChild(copyBtn);
    det.appendChild(foot);

    return det;
  }

  function buildCycle() {
    const tabsEl = document.getElementById('tabs');
    const panelsEl = document.getElementById('panels');
    if (!tabsEl || !panelsEl) return;
    tabsEl.textContent = '';
    panelsEl.textContent = '';

    const months = byKind('Month');
    months.forEach((m) => {
      const n = m.Month;
      const label = (m.Name || '').split('· ').pop();
      const comp = monthCompleteness(n);

      const btn = el('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', n === currentMonth ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'panel-' + n);
      btn.setAttribute('data-month-tab', String(n));
      btn.id = 'tab-' + n;

      const tabTop = el('div', 'tab-top');
      tabTop.appendChild(el('span', 'tn', 'Month ' + n));
      const rightMeta = el('span');
      const fillSpan = el('span', 'tab-fill', comp.filled + '/' + comp.total);
      fillSpan.setAttribute('data-month-fill', String(n));
      rightMeta.appendChild(fillSpan);
      const hitSpan = el('span', 'tab-hit');
      hitSpan.setAttribute('data-month-hit', String(n));
      hitSpan.hidden = true;
      rightMeta.appendChild(hitSpan);
      tabTop.appendChild(rightMeta);
      btn.appendChild(tabTop);
      btn.appendChild(document.createTextNode(label));
      btn.addEventListener('click', () => selectMonth(n));
      tabsEl.appendChild(btn);

      const p = el('div', 'panel');
      p.id = 'panel-' + n;
      p.setAttribute('role', 'tabpanel');
      p.setAttribute('aria-labelledby', 'tab-' + n);
      if (n !== currentMonth) p.hidden = true;

      // Top grid: Month header card + Live Notion Sequence Page Drawer
      const headGrid = el('div', 'month-header-grid');

      const node = el('div', 'month-node');
      const nodeTop = el('div', 'month-node-top');
      const titleBox = el('div');
      titleBox.appendChild(el('h3', null, 'Month ' + n + ': ' + label));
      titleBox.appendChild(el('p', 'seq', 'Sequence ' + n + ': ' + (m.Focus || '')));
      nodeTop.appendChild(titleBox);
      const badge = el(
        'span',
        'meta-badge' + (comp.open > 0 ? ' has-gaps' : ''),
        comp.open > 0 ? comp.open + ' open slots' : 'All filled',
      );
      badge.setAttribute('data-panel-fill', String(n));
      nodeTop.appendChild(badge);
      node.appendChild(nodeTop);

      const cal = field('input', null, m.Key, 'Calendar label', 'Calendar month and theme');
      cal.value = m['Calendar label'] || '';
      node.appendChild(cal);

      const ns = field('input', null, m.Key, 'North star', 'North star cue');
      ns.value = m['North star'] || '';
      updateEmptySlotClass(ns);
      node.appendChild(ns);

      const linkRow = el('div', 'month-node-links');
      const seqUrl = m['Sequence page'] || (Seed.SEQUENCE_PAGES.find((s) => s.key === m.Key) || {}).url;
      if (seqUrl) {
        const link = el('a', 'seq-link', 'Open the sequence in Notion ↗');
        link.href = seqUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        linkRow.appendChild(link);
      }
      const mBriefBtn = el('button', 'subtle', 'Month ' + n + ' Brief');
      mBriefBtn.type = 'button';
      mBriefBtn.addEventListener('click', () => openBrief(n, null));
      linkRow.appendChild(mBriefBtn);
      node.appendChild(linkRow);
      headGrid.appendChild(node);

      headGrid.appendChild(buildSequenceDrawer(m));
      p.appendChild(headGrid);

      // 5 Month Focal Cards
      const fan = el('div', 'fan');
      fan.style.setProperty('--edge', '10%');
      const row = el('div', 'fan-row cols-5');
      Seed.QUESTIONS.forEach((q) => {
        const cell = el('div', 'cell');
        cell.appendChild(card(m.Key, q[0], q[1]));
        row.appendChild(cell);
      });
      fan.appendChild(row);
      p.appendChild(fan);

      // Four Weeks
      p.appendChild(el('p', 'sub-tag', 'The four weeks'));
      const lg = el('div', 'legend');
      [
        ['var(--c-orange)', 'Orange: isometric strength'],
        ['var(--c-blue)', 'Blue: range of motion'],
        ['var(--c-purple)', 'Purple: active range of motion, strength and length together'],
      ].forEach((x) => {
        const s = el('span');
        const sw = el('i');
        sw.style.background = x[0];
        s.appendChild(sw);
        s.appendChild(document.createTextNode(x[1]));
        lg.appendChild(s);
      });
      p.appendChild(lg);

      const fan2 = el('div', 'fan');
      const weeks = el('div', 'weeks');
      for (let w = 1; w <= 4; w++) {
        const wk = 'm' + n + '-w' + w;
        const col = el('div', 'week');
        col.setAttribute('data-week', wk);

        const top = el('div', 'week-top');
        const wh = el('h4', null, 'Week ' + w);
        wh.appendChild(el('span', 'wjob', Seed.WEEKJOB[w - 1]));
        const chip = el('span', 'angle');
        chip.hidden = true;
        wh.appendChild(chip);
        top.appendChild(wh);

        const wBrief = el('button', 'week-brief-btn', 'Brief');
        wBrief.type = 'button';
        wBrief.title = 'Open Week ' + w + ' teaching brief';
        wBrief.addEventListener('click', () => openBrief(n, w));
        top.appendChild(wBrief);
        col.appendChild(top);

        const cue = field(
          'input',
          'wcue',
          wk,
          'Cue',
          w === 4 ? 'All three, blended' : 'Weekly cue into the north star',
        );
        cue.value = (state.rows[wk] && state.rows[wk].Cue) || '';
        updateEmptySlotClass(cue);
        col.appendChild(cue);

        const stack = el('div', 'stack');
        Seed.QUESTIONS.forEach((q) => stack.appendChild(card(wk, q[0], q[1])));
        stack.appendChild(card(wk, 'Sweet spot', 'Where does this week land in all three?', 'card spot-card'));
        col.appendChild(stack);
        weeks.appendChild(col);
      }
      fan2.appendChild(weeks);
      p.appendChild(fan2);
      panelsEl.appendChild(p);
    });
  }

  function buildPrinciplesAndOpen() {
    const wrap = document.getElementById('principles');
    if (wrap) {
      wrap.textContent = '';
      byKind('Principle').forEach((r) => {
        const box = el('div', 'p-card');
        box.setAttribute('data-principle-key', r.Key);
        const g = field('div', 'goal', r.Key, 'Text', 'Write standing principle…');
        g.textContent = r.Text || '';
        updateEmptySlotClass(g);
        box.appendChild(g);

        const foot = el('div', 'p-card-foot edit-only');
        foot.hidden = !editable;
        const arch = el('button', 'danger-btn', 'Archive');
        arch.type = 'button';
        arch.addEventListener('click', () => handleArchiveRow(r.Key, 'principle'));
        foot.appendChild(arch);
        box.appendChild(foot);
        wrap.appendChild(box);
      });
    }

    const ul = document.getElementById('open');
    if (ul) {
      ul.textContent = '';
      byKind('Open question').forEach((r) => {
        const li = el('li');
        const row = el('div', 'open-row');
        const txt = field('div', 'open-txt', r.Key, 'Text', 'Write open question…');
        txt.textContent = r.Text || '';
        row.appendChild(txt);

        const resBtn = el('button', 'subtle edit-only', 'Resolve');
        resBtn.type = 'button';
        resBtn.hidden = !editable;
        resBtn.title = 'Move to Resolved toggle (preserves original wording)';
        resBtn.addEventListener('click', () => handleArchiveRow(r.Key, 'open question'));
        row.appendChild(resBtn);
        li.appendChild(row);
        ul.appendChild(li);
      });
    }

    // Resolved open questions toggle (honoring non-destructive wording rule)
    const resolvedWrap = document.getElementById('resolvedWrap');
    const resolvedList = document.getElementById('resolvedOpen');
    const resolvedSummary = document.getElementById('resolvedSummary');
    if (resolvedWrap && resolvedList) {
      const archivedOpen = Object.values(state.meta.archivedRows || {}).filter((r) => r && r.Kind === 'Open question');
      resolvedList.textContent = '';
      resolvedWrap.hidden = archivedOpen.length === 0;
      if (resolvedSummary) {
        resolvedSummary.textContent = `Resolved / archived open questions (${archivedOpen.length})`;
      }
      archivedOpen.forEach((r) => {
        const li = el('li', 'resolved-item');
        li.appendChild(el('span', null, r.Text || r.Name));
        const reopen = el('button', 'subtle', 'Reopen');
        reopen.type = 'button';
        reopen.addEventListener('click', () => handleRestoreRow(r.Key));
        li.appendChild(reopen);
        resolvedList.appendChild(li);
      });
    }
  }

  function refreshHistoryBadge() {
    if (!historyCountEl) return;
    const total = (state.meta.history || []).length + Object.keys(state.meta.archivedRows || {}).length;
    historyCountEl.textContent = String(total);
    historyCountEl.hidden = total === 0;
  }

  function refreshCompletenessBadges() {
    for (let m = 1; m <= 6; m++) {
      const comp = monthCompleteness(m);
      const tabFill = document.querySelector('[data-month-fill="' + m + '"]');
      if (tabFill) tabFill.textContent = comp.filled + '/' + comp.total;
      const panelFill = document.querySelector('[data-panel-fill="' + m + '"]');
      if (panelFill) {
        panelFill.textContent = comp.open > 0 ? comp.open + ' open slots' : 'All filled';
        panelFill.classList.toggle('has-gaps', comp.open > 0);
      }
    }
  }

  function angleOf(r) {
    const s = norm(r && r.Region).toLowerCase();
    if (s.indexOf('orange') === 0) return ['orange', 'Orange · strength'];
    if (s.indexOf('blue') === 0) return ['blue', 'Blue · range of motion'];
    if (s.indexOf('purple') === 0) return ['purple', 'Purple · active range of motion'];
    if (s.indexOf('all three together') === 0) return ['all', 'All three together'];
    return null;
  }

  function paintAngles() {
    document.querySelectorAll('.week[data-week]').forEach((col) => {
      const a = angleOf(state.rows[col.getAttribute('data-week')]);
      const chip = col.querySelector('.angle');
      if (a) {
        col.setAttribute('data-angle', a[0]);
        if (chip) {
          chip.textContent = a[1];
          chip.hidden = false;
        }
      } else {
        col.removeAttribute('data-angle');
        if (chip) chip.hidden = true;
      }
    });
  }

  function selectMonth(n) {
    currentMonth = n;
    document.querySelectorAll('[role="tab"]').forEach((b) => {
      b.setAttribute('aria-selected', b.id === 'tab-' + n ? 'true' : 'false');
    });
    document.querySelectorAll('.panel').forEach((p) => {
      p.hidden = p.id !== 'panel-' + n;
    });
    renderCompass();
    applyFiltersAndSearch();
    try {
      localStorage.setItem(TAB_KEY, String(n));
    } catch {
      /* ignore */
    }
  }

  // ---------- cross-month global search & value filter ----------
  function applyFiltersAndSearch() {
    const q = norm(searchTerm).toLowerCase();
    const objs = byKind('Objective');
    let objMatches = 0;

    objs.forEach((o) => {
      const box = document.querySelector('[data-obj-key="' + o.Key + '"]');
      if (!box) return;
      const valMatch = activeValue === 'ALL' || (o.Values || []).includes(activeValue);
      const txtMatch = !q || norm(o.Text).toLowerCase().includes(q);
      const combined = valMatch && txtMatch;
      box.classList.toggle('dimmed', !combined);
      box.classList.toggle('search-hit', Boolean(q && txtMatch && valMatch));
      if (combined) objMatches++;
    });

    document.querySelectorAll('[data-value-card]').forEach((vc) => {
      const vName = vc.getAttribute('data-value-card');
      vc.classList.toggle('dimmed', activeValue !== 'ALL' && vName !== activeValue);
      vc.classList.toggle('is-filtered', activeValue === vName);
    });

    // Search across ALL 6 months (month cards + week cards + cues/north star + pulled sequence blocks!)
    let totalMonthHits = 0;
    for (let m = 1; m <= 6; m++) {
      const mKey = 'm' + m;
      const panel = document.getElementById('panel-' + m);
      let mHits = 0;
      if (panel) {
        panel.querySelectorAll('.card').forEach((c) => {
          const aEl = c.querySelector('.a');
          const qEl = c.querySelector('.q');
          const str = ((qEl ? qEl.textContent : '') + ' ' + (aEl ? aEl.textContent : '')).toLowerCase();
          const hit = Boolean(q && str.includes(q));
          c.classList.toggle('search-hit', hit);
          if (hit) mHits++;
        });
        panel.querySelectorAll('input[data-row]').forEach((inp) => {
          const hit = Boolean(q && String(inp.value || '').toLowerCase().includes(q));
          inp.classList.toggle('search-hit', hit);
          if (hit) mHits++;
        });
      }
      const seq = state.sequences[mKey];
      const seqHits = countSequenceSearchHits(seq, q);
      mHits += seqHits;
      const drawer = document.querySelector('[data-seq-drawer="' + mKey + '"]');
      if (drawer) {
        drawer.classList.toggle('search-hit', seqHits > 0);
        const body = drawer.querySelector('[data-seq-body="' + mKey + '"]');
        if (body && seq && Array.isArray(seq.blocks) && seq.blocks.length) {
          body.textContent = '';
          body.appendChild(renderNotionBlocks(seq.blocks, q));
        }
      }

      const hitBadge = document.querySelector('[data-month-hit="' + m + '"]');
      if (hitBadge) {
        hitBadge.textContent = mHits + (mHits === 1 ? ' hit' : ' hits');
        hitBadge.hidden = !(q && mHits > 0);
      }
      totalMonthHits += mHits;
    }

    // Principles & Open questions search hits
    let otherHits = 0;
    document.querySelectorAll('.p-card').forEach((pc) => {
      const g = pc.querySelector('.goal');
      const hit = Boolean(q && norm(g && g.textContent).toLowerCase().includes(q));
      pc.classList.toggle('search-hit', hit);
      if (hit) otherHits++;
    });
    document.querySelectorAll('.open-txt').forEach((ot) => {
      const hit = Boolean(q && norm(ot.textContent).toLowerCase().includes(q));
      ot.classList.toggle('search-hit', hit);
      if (hit) otherHits++;
    });

    if (searchMeta) {
      if (!q && activeValue === 'ALL') {
        searchMeta.textContent = '';
      } else if (!q) {
        searchMeta.textContent = objMatches + ' objective' + (objMatches === 1 ? '' : 's');
      } else {
        const total = objMatches + totalMonthHits + otherHits;
        searchMeta.textContent = total + ' hit' + (total === 1 ? '' : 's') + ' across map';
      }
    }
  }

  function buildAll() {
    buildFilterChips();
    buildValues();
    buildObjectives();
    buildCycle();
    buildPrinciplesAndOpen();
    renderCompass();
    refreshServes();
    paintAngles();
    refreshCompletenessBadges();
    refreshHistoryBadge();
    setEditable(editable);
    applyFiltersAndSearch();
    renderSyncDrawer();
  }

  // ---------- edits, adds, archives, restores ----------
  function commitField(key, prop, value) {
    const id = key + '|' + prop;
    if (pendingTimers[id]) {
      clearTimeout(pendingTimers[id]);
      delete pendingTimers[id];
    }
    const changed = Sync.setField(state, key, prop, value);
    if (!changed) return;
    saveLocal();
    Sync.changed();
    if (prop === 'Values') refreshServes();
    if (prop === 'Region') paintAngles();
    refreshCompletenessBadges();
    refreshHistoryBadge();
    applyFiltersAndSearch();
    setStatus('Saved locally · syncing to Gist…');
  }

  function scheduleField(f) {
    const key = f.getAttribute('data-row');
    const prop = f.getAttribute('data-prop');
    const id = key + '|' + prop;
    updateEmptySlotClass(f);
    if (pendingTimers[id]) clearTimeout(pendingTimers[id]);
    pendingTimers[id] = setTimeout(() => {
      commitField(key, prop, readField(f));
    }, 450);
    setStatus('Editing…');
  }

  function flushField(f) {
    const key = f.getAttribute('data-row');
    const prop = f.getAttribute('data-prop');
    const id = key + '|' + prop;
    if (pendingTimers[id]) {
      commitField(key, prop, readField(f));
    }
  }

  function toggleValue(key, v) {
    if (!editable) return;
    const r = state.rows[key];
    if (!r) return;
    const next = Seed.VALUES.filter((x) => {
      const on = (r.Values || []).includes(x);
      return x === v ? !on : on;
    });
    const tg = document.querySelector('[data-tags="' + key + '"]');
    if (tg) {
      tg.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', next.includes(b.getAttribute('data-value')) ? 'true' : 'false');
      });
    }
    commitField(key, 'Values', next);
  }

  function addObjective(col) {
    const allObjs = byKind('Objective');
    const colObjs = allObjs.filter((o) => o.Column === col.name);
    let idx = colObjs.length + 1;
    let key = 'obj-' + col.slug + '-' + idx;
    while (state.rows[key] || state.meta.archivedRows[key]) {
      idx++;
      key = 'obj-' + col.slug + '-' + idx;
    }
    const maxOrder = allObjs.reduce((m, o) => Math.max(m, o.Order || 0), 0);
    Sync.addRow(state, {
      Name: 'Objective · ' + col.name + ' ' + idx,
      Key: key,
      Kind: 'Objective',
      Order: maxOrder + 1,
      Column: col.name,
      Text: '',
      Values: [],
    });
    saveLocal();
    Sync.changed();
    setEditable(true);
    buildObjectives();
    refreshServes();
    applyFiltersAndSearch();
    const f = document.querySelector('[data-row="' + key + '"][data-prop="Text"]');
    if (f) f.focus();
    setStatus('Added ' + col.short + ' objective. Syncs to Notion on next sync.', 'ok');
  }

  function addPrinciple() {
    const existing = byKind('Principle');
    let idx = existing.length + 1;
    let key = 'principle-' + idx;
    while (state.rows[key] || state.meta.archivedRows[key]) {
      idx++;
      key = 'principle-' + idx;
    }
    const maxOrder = existing.reduce((m, r) => Math.max(m, r.Order || 0), 0);
    Sync.addRow(state, {
      Name: 'Principle ' + idx,
      Key: key,
      Kind: 'Principle',
      Order: maxOrder + 1,
      Text: '',
    });
    saveLocal();
    Sync.changed();
    setEditable(true);
    buildPrinciplesAndOpen();
    applyFiltersAndSearch();
    const f = document.querySelector('[data-row="' + key + '"][data-prop="Text"]');
    if (f) f.focus();
    setStatus('Added Principle ' + idx + '. Syncs to Notion on next sync.', 'ok');
  }

  function addOpenQuestion() {
    const existing = byKind('Open question');
    let idx = existing.length + 1;
    let key = 'open-' + idx;
    while (state.rows[key] || state.meta.archivedRows[key]) {
      idx++;
      key = 'open-' + idx;
    }
    const maxOrder = existing.reduce((m, r) => Math.max(m, r.Order || 0), 0);
    Sync.addRow(state, {
      Name: 'Open question ' + idx,
      Key: key,
      Kind: 'Open question',
      Order: maxOrder + 1,
      Text: '',
    });
    saveLocal();
    Sync.changed();
    setEditable(true);
    buildPrinciplesAndOpen();
    applyFiltersAndSearch();
    const f = document.querySelector('[data-row="' + key + '"][data-prop="Text"]');
    if (f) f.focus();
    setStatus('Added Open question ' + idx + '. Syncs to Notion on next sync.', 'ok');
  }

  function handleArchiveRow(key, label) {
    if (!Sync.archiveRow(state, key)) return;
    saveLocal();
    Sync.changed();
    buildObjectives();
    buildPrinciplesAndOpen();
    refreshServes();
    refreshHistoryBadge();
    applyFiltersAndSearch();
    setStatus('Archived ' + label + ' (preserved in Wording History).', 'ok');
  }

  function handleRestoreRow(key) {
    if (!Sync.restoreRow(state, key)) return;
    saveLocal();
    Sync.changed();
    buildAll();
    renderHistoryModal();
    setStatus('Restored archived item.', 'ok');
  }

  // ---------- Teaching Brief Modal ----------
  function buildBriefText(monthNum, weekNum, format, includeSeq) {
    const md = format === 'md';
    const mRow = state.rows['m' + monthNum] || {};
    const mLabel = (mRow.Name || 'Month ' + monthNum).split('· ').pop();
    const lines = [];

    if (md) {
      lines.push(`# i3 Teaching Brief — Month ${monthNum}: ${mLabel}${weekNum ? ' · Week ' + weekNum : ''}`);
      if (mRow.Focus) lines.push(`- **Sequence Focus:** ${mRow.Focus}`);
      if (mRow['Calendar label']) lines.push(`- **Calendar Theme:** ${mRow['Calendar label']}`);
      if (mRow['North star']) lines.push(`- **North Star:** ${mRow['North star']}`);
      lines.push('');
    } else {
      lines.push('i3 CURRICULUM TEACHING BRIEF');
      lines.push('========================================');
      lines.push('Month ' + monthNum + ': ' + mLabel);
      if (mRow.Focus) lines.push('Sequence Focus: ' + mRow.Focus);
      if (mRow['Calendar label']) lines.push('Calendar Theme: ' + mRow['Calendar label']);
      if (mRow['North star']) lines.push('North Star: ' + mRow['North star']);
      lines.push('');
    }

    if (weekNum) {
      const wRow = state.rows['m' + monthNum + '-w' + weekNum] || {};
      lines.push(md ? `## Week ${weekNum}` : `--- WEEK ${weekNum} ---`);
      if (Seed.WEEKJOB[weekNum - 1]) {
        lines.push((md ? '- **Weekly Job:** ' : 'Weekly Job: ') + Seed.WEEKJOB[weekNum - 1]);
      }
      if (wRow.Cue) lines.push((md ? '- **Weekly Cue:** ' : 'Weekly Cue: ') + wRow.Cue);
      Seed.QUESTIONS.forEach((q) => {
        lines.push((md ? `- **${q[0]}:** ` : `${q[0]}: `) + (wRow[q[0]] || '(empty)'));
      });
      lines.push((md ? '- **Sweet spot:** ' : 'Sweet spot: ') + (wRow['Sweet spot'] || '(empty)'));
      lines.push('');
    } else {
      lines.push(md ? '## Month Overview' : '--- MONTH OVERVIEW ---');
      Seed.QUESTIONS.forEach((q) => {
        lines.push((md ? `- **${q[0]}:** ` : `${q[0]}: `) + (mRow[q[0]] || '(empty)'));
      });
      lines.push('');
      for (let w = 1; w <= 4; w++) {
        const wr = state.rows['m' + monthNum + '-w' + w] || {};
        lines.push(
          md
            ? `### Week ${w}${wr.Cue ? ' — ' + wr.Cue : ''}`
            : `--- Week ${w}${wr.Cue ? ' · Cue: ' + wr.Cue : ''} ---`,
        );
        Seed.QUESTIONS.forEach((q) => {
          lines.push((md ? `- **${q[0]}:** ` : `${q[0]}: `) + (wr[q[0]] || '(empty)'));
        });
        if (wr['Sweet spot']) lines.push((md ? '- **Sweet spot:** ' : 'Sweet spot: ') + wr['Sweet spot']);
        lines.push('');
      }
    }

    const principles = byKind('Principle');
    if (principles.length) {
      lines.push(md ? '## Standing Principles' : '--- STANDING PRINCIPLES ---');
      principles.forEach((p, i) => lines.push(`${i + 1}. ${p.Text || ''}`));
      lines.push('');
    }

    if (includeSeq) {
      const seq = state.sequences['m' + monthNum];
      if (seq && Array.isArray(seq.blocks) && seq.blocks.length) {
        lines.push(md ? `## Notion Sequence Notes (${seq.title || mLabel})` : '--- NOTION SEQUENCE NOTES ---');
        lines.push(...flattenSequenceBlocks(seq.blocks, 0));
      } else {
        lines.push(md ? '_No Notion sequence notes synced yet._' : '(No Notion sequence notes synced yet.)');
      }
    }

    return lines.join('\n').trim();
  }

  function renderBriefModal() {
    const mRow = state.rows['m' + briefCtx.month] || {};
    const mLabel = (mRow.Name || 'Month ' + briefCtx.month).split('· ').pop();
    briefTitle.textContent = briefCtx.week
      ? `Teaching Brief · Month ${briefCtx.month} (${mLabel}) · Week ${briefCtx.week}`
      : `Teaching Brief · Month ${briefCtx.month} (${mLabel})`;
    briefFmtText.setAttribute('aria-pressed', briefCtx.format === 'text' ? 'true' : 'false');
    briefFmtMd.setAttribute('aria-pressed', briefCtx.format === 'md' ? 'true' : 'false');
    briefIncludeSeq.checked = briefCtx.includeSeq;
    briefContent.textContent = buildBriefText(briefCtx.month, briefCtx.week, briefCtx.format, briefCtx.includeSeq);
    briefCopyStatus.textContent = 'Ready to copy';
    briefCopyStatus.className = 'status';
  }

  function openBrief(monthNum, weekNum) {
    lastFocusedEl = document.activeElement;
    briefCtx.month = monthNum;
    briefCtx.week = weekNum || null;
    renderBriefModal();
    briefModal.hidden = false;
    if (copyBriefBtn) copyBriefBtn.focus();
  }

  function closeBrief() {
    briefModal.hidden = true;
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      try {
        lastFocusedEl.focus();
      } catch {
        /* ignore */
      }
    }
  }

  function copyText(text, onOk, onErr) {
    if (!text) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        () => onOk && onOk(),
        () => fallbackCopy(text, onOk, onErr),
      );
    } else {
      fallbackCopy(text, onOk, onErr);
    }
  }

  function fallbackCopy(text, onOk, onErr) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) onOk && onOk();
      else onErr && onErr();
    } catch {
      onErr && onErr();
    }
  }

  // ---------- Wording History & Archived Modal ----------
  function renderHistoryModal() {
    if (!historyBody) return;
    historyBody.textContent = '';

    const archived = Object.values(state.meta.archivedRows || {});
    const hist = state.meta.history || [];

    if (!archived.length && !hist.length) {
      historyBody.appendChild(
        el(
          'p',
          'seq-empty',
          'No replaced wording or archived items yet. Whenever you edit text or archive an objective, principle, or open question, the previous version is safely kept here.',
        ),
      );
      return;
    }

    if (archived.length) {
      const sec = el('div', 'hist-section');
      sec.appendChild(el('h4', null, `Archived items (${archived.length})`));
      archived.forEach((r) => {
        const cardEl = el('div', 'hist-item');
        const top = el('div', 'hist-item-top');
        top.appendChild(el('span', 'hist-item-lbl', `${r.Kind || 'Item'} · ${r.Name || r.Key}`));
        const right = el('div', null);
        right.appendChild(el('span', 'hist-item-time', formatShortTime(r.archivedAt) + ' '));
        const btn = el('button', 'subtle', 'Restore');
        btn.type = 'button';
        btn.addEventListener('click', () => handleRestoreRow(r.Key));
        right.appendChild(btn);
        top.appendChild(right);
        cardEl.appendChild(top);
        cardEl.appendChild(el('div', 'hist-diff', r.Text || '(no text)'));
        sec.appendChild(cardEl);
      });
      historyBody.appendChild(sec);
    }

    if (hist.length) {
      const sec = el('div', 'hist-section');
      sec.appendChild(el('h4', null, `Previous wording log (${hist.length})`));
      hist.forEach((h) => {
        const cardEl = el('div', 'hist-item');
        const top = el('div', 'hist-item-top');
        top.appendChild(el('span', 'hist-item-lbl', h.label || h.key));
        const right = el('div');
        right.appendChild(el('span', 'hist-item-time', formatShortTime(h.at) + ' '));
        const restoreBtn = el('button', 'subtle', 'Restore previous');
        restoreBtn.type = 'button';
        restoreBtn.addEventListener('click', () => {
          const val = h.prop === 'Values' ? Sync.parseValues(h.before) : h.before;
          commitField(h.key, h.prop, val);
          buildAll();
          renderHistoryModal();
          setStatus('Restored previous wording for ' + h.label + '.', 'ok');
        });
        right.appendChild(restoreBtn);
        top.appendChild(right);
        cardEl.appendChild(top);

        const bef = el('div', 'hist-diff');
        bef.appendChild(el('b', null, 'Before: '));
        bef.appendChild(document.createTextNode(h.before));
        cardEl.appendChild(bef);

        const aft = el('div', 'hist-diff');
        aft.appendChild(el('b', null, 'After: '));
        aft.appendChild(document.createTextNode(h.after));
        cardEl.appendChild(aft);
        sec.appendChild(cardEl);
      });
      historyBody.appendChild(sec);
    }
  }

  function openHistoryModal() {
    lastFocusedEl = document.activeElement;
    renderHistoryModal();
    historyModal.hidden = false;
    if (historyBtn) historyBtn.setAttribute('aria-expanded', 'true');
  }

  function closeHistoryModal() {
    historyModal.hidden = true;
    if (historyBtn) historyBtn.setAttribute('aria-expanded', 'false');
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      try {
        lastFocusedEl.focus();
      } catch {
        /* ignore */
      }
    }
  }

  // ---------- Sync Settings Drawer ----------
  function toggleSyncDrawer(forceOpen) {
    const open = typeof forceOpen === 'boolean' ? forceOpen : syncDrawer.hidden;
    syncDrawer.hidden = !open;
    if (syncDrawerBtn) syncDrawerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) renderSyncDrawer();
  }

  function renderSyncDrawer() {
    if (!gistTokenArea || !actionsTokenArea) return;
    const s = Sync.settings();
    const actTok = Sync.readActionsToken();

    // Gist token area
    gistTokenArea.textContent = '';
    if (s.token) {
      gistTokenArea.appendChild(el('span', 'status ok', 'Connected' + (s.gistId ? ' · Gist ready' : '')));
      const discBtn = el('button', 'subtle', 'Disconnect Gist');
      discBtn.type = 'button';
      discBtn.addEventListener('click', () => {
        Sync.saveSettings({});
        renderSyncDrawer();
        setStatus('Gist disconnected on this device.');
      });
      gistTokenArea.appendChild(discBtn);
    } else {
      const inp = el('input', 'sync-input');
      inp.type = 'password';
      inp.placeholder = 'GitHub token (gist scope)';
      inp.autocomplete = 'off';
      const saveBtn = el('button', 'primary', 'Save');
      saveBtn.type = 'button';
      const doSave = (tok) => {
        const t = String(tok || '').trim();
        if (!t) return;
        Sync.saveSettings({ token: t });
        renderSyncDrawer();
        Sync.syncGistNow();
      };
      saveBtn.addEventListener('click', () => doSave(inp.value));
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') doSave(inp.value);
      });
      gistTokenArea.appendChild(inp);
      gistTokenArea.appendChild(saveBtn);

      Sync.savedGistToken().then((found) => {
        if (!found || Sync.settings().token) return;
        const reuseBtn = el('button', 'subtle', 'Use saved ey3three.github.io token');
        reuseBtn.type = 'button';
        reuseBtn.addEventListener('click', () => doSave(found));
        gistTokenArea.appendChild(reuseBtn);
      });
    }

    // Actions token area
    actionsTokenArea.textContent = '';
    if (actTok) {
      actionsTokenArea.appendChild(el('span', 'status ok', 'Actions token saved'));
      const clearBtn = el('button', 'subtle', 'Clear');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', () => {
        Sync.saveActionsToken('');
        renderSyncDrawer();
      });
      actionsTokenArea.appendChild(clearBtn);
    } else {
      const inp = el('input', 'sync-input');
      inp.type = 'password';
      inp.placeholder = 'Fine-grained token (Actions: Read & write)';
      inp.autocomplete = 'off';
      const saveBtn = el('button', null, 'Save');
      saveBtn.type = 'button';
      const doSave = () => {
        const t = String(inp.value || '').trim();
        if (!t) return;
        Sync.saveActionsToken(t);
        renderSyncDrawer();
      };
      saveBtn.addEventListener('click', doSave);
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') doSave();
      });
      actionsTokenArea.appendChild(inp);
      actionsTokenArea.appendChild(saveBtn);
    }

    if (syncMetaInfo) {
      const parts = [];
      if (s.lastSync) parts.push('Gist: ' + formatShortTime(s.lastSync));
      if (state.meta.notionSyncedAt) parts.push('Notion: ' + formatShortTime(state.meta.notionSyncedAt));
      if (state.meta.sequencesStamp) parts.push('Sequences: ' + formatShortTime(state.meta.sequencesStamp));
      syncMetaInfo.textContent = parts.length ? parts.join(' · ') : 'Not synced with Notion yet.';
    }
  }

  async function triggerNotionSync() {
    if (syncNotionBtn) syncNotionBtn.disabled = true;
    if (syncNotionDrawerBtn) syncNotionDrawerBtn.disabled = true;
    try {
      const res = await Sync.syncWithNotion();
      if (res.reason === 'need-actions-token' || res.reason === 'bad-actions-token') {
        toggleSyncDrawer(true);
        setStatus(
          res.reason === 'bad-actions-token'
            ? 'Actions token needs Ey3Three/curriculum permission.'
            : 'Add your GitHub Actions token below for instant Notion sync (or wait for hourly sync).',
          'err',
        );
      }
      renderSyncDrawer();
    } finally {
      if (syncNotionBtn) syncNotionBtn.disabled = false;
      if (syncNotionDrawerBtn) syncNotionDrawerBtn.disabled = false;
    }
  }

  // ---------- Export / Import / Reset ----------
  function exportJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      rows: Object.values(state.rows),
      valueText: state.valueText,
      sequences: state.sequences,
      meta: state.meta,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'i3-curriculum-map-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Exported curriculum JSON.', 'ok');
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const list = Array.isArray(parsed)
          ? parsed
          : parsed && Array.isArray(parsed.rows)
            ? parsed.rows
            : parsed && parsed.rows && typeof parsed.rows === 'object'
              ? Object.values(parsed.rows)
              : null;
        if (!list || !list.length) {
          setStatus('Import failed: JSON must contain curriculum rows.', 'err');
          return;
        }
        const stamp = new Date().toISOString();
        let updated = 0;
        list.forEach((r) => {
          if (!r || !r.Key) return;
          if (!state.rows[r.Key]) {
            Sync.addRow(state, r, stamp);
            updated++;
          } else {
            Sync.CONTENT_PROPS.forEach((prop) => {
              if (prop in r && Sync.setField(state, r.Key, prop, r[prop], stamp)) {
                updated++;
              }
            });
          }
        });
        if (parsed && parsed.valueText && typeof parsed.valueText === 'object') {
          Seed.VALUES.forEach((v) => {
            if (typeof parsed.valueText[v] === 'string') state.valueText[v] = parsed.valueText[v];
          });
        }
        saveLocal();
        buildAll();
        Sync.changed();
        setStatus(`Imported ${list.length} items (${updated} updates queued for sync).`, 'ok');
      } catch {
        setStatus('Import failed: invalid JSON file.', 'err');
      }
    };
    reader.readAsText(file);
  }

  function resetToSnapshot() {
    if (!resetArmed) {
      resetBtn.textContent = 'Click again to reset';
      resetArmed = setTimeout(() => {
        resetArmed = null;
        resetBtn.textContent = 'Reset Edits';
      }, 4000);
      setStatus('Reset restores the built-in snapshot locally. Click again to confirm.');
      return;
    }
    clearTimeout(resetArmed);
    resetArmed = null;
    resetBtn.textContent = 'Reset Edits';
    try {
      localStorage.removeItem(LOCAL_DATA_KEY);
    } catch {
      /* ignore */
    }
    state = Sync.createSeedState(Seed);
    buildAll();
    setStatus('Reset to saved snapshot. Click Sync Gist to pull remote copy.', 'ok');
  }

  // ---------- event wiring ----------
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!editable || !t || !t.hasAttribute || !t.hasAttribute('data-row')) return;
    scheduleField(t);
  });

  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (!editable || !t || !t.hasAttribute || !t.hasAttribute('data-row')) return;
    flushField(t);
  });

  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (!t || !t.hasAttribute || !t.hasAttribute('data-row') || t.tagName === 'INPUT') return;
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text');
    document.execCommand('insertText', false, text);
  });

  if (editBtn) {
    editBtn.addEventListener('click', () => {
      setEditable(!editable);
      setStatus(
        editable ? 'Edit mode on · edits auto-save and sync to Gist.' : 'Edit mode off · read-only view.',
        editable ? 'ok' : '',
      );
    });
  }

  if (syncNotionBtn) syncNotionBtn.addEventListener('click', triggerNotionSync);
  if (syncNotionDrawerBtn) syncNotionDrawerBtn.addEventListener('click', triggerNotionSync);
  if (syncGistOnlyBtn) {
    syncGistOnlyBtn.addEventListener('click', async () => {
      await Sync.syncGistNow();
      renderSyncDrawer();
    });
  }
  if (syncDrawerBtn) syncDrawerBtn.addEventListener('click', () => toggleSyncDrawer());
  if (closeSyncDrawerBtn) closeSyncDrawerBtn.addEventListener('click', () => toggleSyncDrawer(false));

  if (briefBtn) briefBtn.addEventListener('click', () => openBrief(currentMonth, null));
  document.querySelectorAll('.compass-wk-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wk = parseInt(btn.getAttribute('data-wk'), 10);
      openBrief(currentMonth, wk || 1);
    });
  });
  if (closeBriefBtn) closeBriefBtn.addEventListener('click', closeBrief);
  if (doneBriefBtn) doneBriefBtn.addEventListener('click', closeBrief);
  if (briefFmtText) {
    briefFmtText.addEventListener('click', () => {
      briefCtx.format = 'text';
      renderBriefModal();
    });
  }
  if (briefFmtMd) {
    briefFmtMd.addEventListener('click', () => {
      briefCtx.format = 'md';
      renderBriefModal();
    });
  }
  if (briefIncludeSeq) {
    briefIncludeSeq.addEventListener('change', () => {
      briefCtx.includeSeq = briefIncludeSeq.checked;
      renderBriefModal();
    });
  }
  if (copyBriefBtn) {
    copyBriefBtn.addEventListener('click', () => {
      copyText(
        briefContent.textContent,
        () => {
          briefCopyStatus.textContent = 'Copied to clipboard';
          briefCopyStatus.className = 'status ok';
        },
        () => {
          briefCopyStatus.textContent = 'Select and copy manually';
          briefCopyStatus.className = 'status err';
        },
      );
    });
  }
  if (briefModal) {
    briefModal.addEventListener('click', (e) => {
      if (e.target === briefModal) closeBrief();
    });
  }

  if (historyBtn) historyBtn.addEventListener('click', openHistoryModal);
  if (closeHistoryBtn) closeHistoryBtn.addEventListener('click', closeHistoryModal);
  if (doneHistoryBtn) doneHistoryBtn.addEventListener('click', closeHistoryModal);
  if (historyModal) {
    historyModal.addEventListener('click', (e) => {
      if (e.target === historyModal) closeHistoryModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (briefModal && !briefModal.hidden) closeBrief();
      if (historyModal && !historyModal.hidden) closeHistoryModal();
    }
  });

  if (gapsBtn) gapsBtn.addEventListener('click', () => applyShowGaps(!showGaps));
  if (compactBtn) compactBtn.addEventListener('click', () => applyCompact(!compactMode));
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const seq = ['auto', 'light', 'dark'];
      applyTheme(seq[(seq.indexOf(themeMode) + 1) % seq.length]);
    });
  }
  if (exportBtn) exportBtn.addEventListener('click', exportJson);
  if (importBtn && importFile) {
    importBtn.addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', () => {
      if (importFile.files && importFile.files[0]) handleImportFile(importFile.files[0]);
      importFile.value = '';
    });
  }
  if (resetBtn) resetBtn.addEventListener('click', resetToSnapshot);
  if (addPrincipleBtn) addPrincipleBtn.addEventListener('click', addPrinciple);
  if (addOpenBtn) addOpenBtn.addEventListener('click', addOpenQuestion);

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchTerm = searchInput.value || '';
      applyFiltersAndSearch();
    });
  }
  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', () => {
      searchTerm = '';
      if (searchInput) searchInput.value = '';
      activeValue = 'ALL';
      syncFilterChips();
      applyFiltersAndSearch();
    });
  }

  document.querySelectorAll('.collapse-btn[data-collapse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-collapse');
      collapsedSections[id] = !collapsedSections[id];
      applyCollapseState();
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsedSections));
      } catch {
        /* ignore */
      }
    });
  });

  // ---------- initial boot ----------
  const params = new URLSearchParams(window.location.search);
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  if (inIframe || params.get('embed') === '1') {
    document.body.classList.add('is-embed');
  }

  const paramTheme = params.get('theme');
  let savedTheme = 'auto';
  try {
    savedTheme = localStorage.getItem(THEME_KEY) || 'auto';
  } catch {
    /* ignore */
  }
  applyTheme(['light', 'dark', 'auto'].includes(paramTheme) ? paramTheme : savedTheme);

  let savedCompact = false;
  try {
    savedCompact = localStorage.getItem(COMPACT_KEY) === '1';
  } catch {
    /* ignore */
  }
  applyCompact(params.get('compact') === '1' ? true : params.get('compact') === '0' ? false : savedCompact);

  try {
    applyShowGaps(localStorage.getItem(GAPS_KEY) === '1');
  } catch {
    applyShowGaps(false);
  }

  try {
    collapsedSections = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '{}') || {};
  } catch {
    collapsedSections = {};
  }
  applyCollapseState();

  const paramMonth = parseInt(params.get('month') || '', 10);
  if (paramMonth >= 1 && paramMonth <= 6) {
    currentMonth = paramMonth;
  } else {
    try {
      const savedTab = parseInt(localStorage.getItem(TAB_KEY) || '', 10);
      if (savedTab >= 1 && savedTab <= 6) currentMonth = savedTab;
    } catch {
      /* ignore */
    }
  }

  if (params.get('edit') === '1') editable = true;

  state = loadLocal();
  buildAll();
  setStatus('Loaded · checking Gist sync…');

  Sync.start({
    getData: () => state,
    applyData: (merged) => {
      state = Sync.ensure(merged);
      saveLocal();
      const active = document.activeElement;
      const editingNow = active && active.hasAttribute && active.hasAttribute('data-row');
      if (!editingNow) {
        buildAll();
      } else {
        refreshServes();
        paintAngles();
        refreshCompletenessBadges();
        refreshHistoryBadge();
        renderSyncDrawer();
      }
    },
    onStatus: (text, tone) => {
      setStatus(text, tone);
      renderSyncDrawer();
    },
  });
})();
