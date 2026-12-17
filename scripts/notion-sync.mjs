// Two-way sync between the private GitHub Gist (i3-curriculum-map.json) and Notion:
//   1. i3 Curriculum Map database (read + write edits, create added rows, trash archived rows)
//   2. Brand Doctrine page (reads Core values section)
//   3. All 6 Notion Sequence pages (pulls structured headings, callouts, toggles, lists, tables)
//
// Run by .github/workflows/notion-sync.yml.
// Locally: NOTION_TOKEN=… GIST_TOKEN=… node scripts/notion-sync.mjs [--dry-run]

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

if (!globalThis.CurriculumSeed || !globalThis.CurriculumSync) {
  globalThis.window = globalThis;
  globalThis.document = globalThis.document || { addEventListener() {}, getElementById() { return null; } };
  if (!globalThis.CurriculumSeed) {
    vm.runInThisContext(readFileSync(new URL('../public/snapshot.js', import.meta.url), 'utf8'));
  }
  if (!globalThis.CurriculumSync) {
    vm.runInThisContext(readFileSync(new URL('../public/sync.js', import.meta.url), 'utf8'));
  }
}

const Seed = globalThis.CurriculumSeed;
const Sync = globalThis.CurriculumSync;

const CURRICULUM_DS = process.env.NOTION_CURRICULUM_DS || Seed.CURRICULUM_DS_ID;
const DOCTRINE_ID = process.env.NOTION_DOCTRINE_ID || Seed.DOCTRINE_ID;
const NOTION_VERSION = '2025-09-03';
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';
const DRY = process.argv.includes('--dry-run');

const plain = (id) => String(id || '').replace(/-/g, '').toLowerCase();
const later = (a, b) => String(a || '') > String(b || '');
const richTextPlain = (arr) => (Array.isArray(arr) ? arr.map((t) => t?.plain_text || '').join('') : '');

export function toRichTextChunks(str, maxChunk = 1900) {
  const s = String(str ?? '');
  if (!s) return [];
  const out = [];
  for (let i = 0; i < s.length; i += maxChunk) {
    out.push({ type: 'text', text: { content: s.slice(i, i + maxChunk) } });
  }
  return out;
}

export function readNotionProp(prop) {
  if (!prop || !prop.type) return undefined;
  switch (prop.type) {
    case 'title':
      return richTextPlain(prop.title);
    case 'rich_text':
      return richTextPlain(prop.rich_text);
    case 'select':
      return prop.select?.name || '';
    case 'status':
      return prop.status?.name || '';
    case 'multi_select':
      return (prop.multi_select || []).map((x) => x.name).filter(Boolean);
    case 'number':
      return prop.number == null ? '' : prop.number;
    case 'url':
      return prop.url || '';
    case 'checkbox':
      return Boolean(prop.checkbox);
    default:
      return undefined;
  }
}

export function serializeNotionProp(type, value) {
  switch (type) {
    case 'title':
      return { title: toRichTextChunks(value == null ? '' : String(value)) };
    case 'rich_text':
      return { rich_text: toRichTextChunks(value == null ? '' : String(value)) };
    case 'select':
      return { select: value ? { name: String(value) } : null };
    case 'status':
      return { status: value ? { name: String(value) } : null };
    case 'multi_select': {
      const list = Sync.parseValues(value);
      return { multi_select: list.map((name) => ({ name })) };
    }
    case 'number': {
      const n = value === '' || value == null ? null : Number(value);
      return { number: Number.isFinite(n) ? n : null };
    }
    case 'url':
      return { url: value ? String(value) : null };
    default:
      return undefined;
  }
}

export function extractDoctrineValues(blocks, valueNames = Seed.VALUES) {
  const out = {};
  if (!Array.isArray(blocks) || !blocks.length) return out;

  // Flatten all block text in document order
  const lines = [];
  function walk(list) {
    for (const b of list || []) {
      if (!b) continue;
      const t = String(b.text || '').trim();
      if (t) lines.push({ type: b.type, text: t });
      if (Array.isArray(b.children) && b.children.length) walk(b.children);
    }
  }
  walk(blocks);

  // Locate "Core values" section if present
  let start = 0;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^heading_/.test(lines[i].type) && /core\s+values/i.test(lines[i].text)) {
      start = i + 1;
      for (let j = start; j < lines.length; j++) {
        if (lines[j].type === 'heading_1' || lines[j].type === 'heading_2') {
          end = j;
          break;
        }
      }
      break;
    }
  }

  const section = lines.slice(start, end);
  for (const name of valueNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^(?:\\d+\\.\\s*)?${escaped}\\s*[.:\\-—–]?\\s*(.*)$`, 'i');
    for (let i = 0; i < section.length; i++) {
      const m = section[i].text.match(re);
      if (m) {
        let body = (m[1] || '').trim();
        if (!body && section[i + 1] && !/^heading_/.test(section[i + 1].type)) {
          body = section[i + 1].text.trim();
        }
        if (body) {
          out[name] = body;
          break;
        }
      }
    }
  }
  return out;
}

export function normalizeNotionBlock(b, children = []) {
  if (!b || !b.type) return null;
  const t = b.type;
  const data = b[t];
  if (t === 'divider') return { type: 'divider' };
  if (t === 'table') {
    const rows = (children || [])
      .filter((c) => c && c.type === 'table_row' && Array.isArray(c.cells))
      .map((c) => c.cells);
    return rows.length ? { type: 'table', rows } : null;
  }
  if (t === 'table_row') {
    const cells = (data?.cells || []).map((cell) => richTextPlain(cell));
    return { type: 'table_row', cells };
  }
  const textTypes = new Set([
    'heading_1',
    'heading_2',
    'heading_3',
    'paragraph',
    'bulleted_list_item',
    'numbered_list_item',
    'callout',
    'toggle',
    'to_do',
    'quote',
  ]);
  if (!textTypes.has(t)) return null;
  const text = richTextPlain(data?.rich_text).trim();
  const cleanChildren = (children || []).filter(Boolean);
  if (!text && !cleanChildren.length) return null;
  const node = { type: t, text };
  if (t === 'callout' && data?.icon?.type === 'emoji' && data.icon.emoji) {
    node.icon = data.icon.emoji;
  }
  if (t === 'to_do') {
    node.checked = Boolean(data?.checked);
  }
  if (cleanChildren.length) {
    node.children = cleanChildren;
  }
  return node;
}

export function pageTitle(page) {
  const props = page?.properties || {};
  for (const prop of Object.values(props)) {
    if (prop && prop.type === 'title') {
      const txt = richTextPlain(prop.title).trim();
      if (txt) return txt;
    }
  }
  return '';
}

// ---------- Notion REST ----------
async function notion(apiPath, method = 'GET', body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let res;
    try {
      res = await fetch(`https://api.notion.com/v1${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${NOTION_TOKEN}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (attempt < 4) {
        await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
        continue;
      }
      throw new Error(`Notion ${method} ${apiPath} network error: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 429 || res.status >= 500) {
      const wait = Number(res.headers.get('retry-after')) || 2 ** attempt;
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`Notion ${method} ${apiPath} failed (${res.status}): ${json.message || res.statusText}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }
  throw new Error(`Notion ${method} ${apiPath} kept failing after retries.`);
}

async function queryAllRows(dsId) {
  const out = [];
  let cursor;
  do {
    const res = await notion(`/data_sources/${dsId}/query`, 'POST', {
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const p of res.results || []) {
      if (!p.in_trash && !p.archived) out.push(p);
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function fetchSchema(dsId) {
  const res = await notion(`/data_sources/${dsId}`);
  const map = {};
  for (const [k, v] of Object.entries(res.properties || {})) {
    if (v && v.type) map[k] = v.type;
  }
  return map;
}

async function fetchBlockChildren(blockId, depth = 0, budget = { count: 0, max: 260 }) {
  if (depth > 3 || budget.count >= budget.max) return [];
  const raw = [];
  let cursor;
  do {
    const qs = cursor ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}` : '?page_size=100';
    const res = await notion(`/blocks/${blockId}/children${qs}`);
    for (const b of res.results || []) {
      if (b.in_trash || b.archived) continue;
      raw.push(b);
      budget.count++;
      if (budget.count >= budget.max) break;
    }
    cursor = res.has_more && budget.count < budget.max ? res.next_cursor : undefined;
  } while (cursor);

  const normalized = [];
  for (const b of raw) {
    let children = [];
    if (b.has_children && depth < 3 && budget.count < budget.max) {
      children = await fetchBlockChildren(b.id, depth + 1, budget);
    }
    const node = normalizeNotionBlock(b, children);
    if (node) normalized.push(node);
  }
  return normalized;
}

export function extractRowFromNotionPage(page) {
  const props = page.properties || {};
  const row = {
    url: String(page.url || '').split('?')[0],
    notionId: plain(page.id),
  };
  for (const propName of Seed.SYNC_PROPS) {
    if (propName in props) {
      const val = readNotionProp(props[propName]);
      if (val !== undefined) row[propName] = val;
    }
  }
  if (!row.Key && props.Key) row.Key = readNotionProp(props.Key);
  if (!Array.isArray(row.Values)) row.Values = Sync.parseValues(row.Values);
  return row;
}

export function buildNotionPropertiesForRow(row, schema, propList) {
  const props = {};
  const keys = propList || Seed.SYNC_PROPS;
  for (const propName of keys) {
    if (!(propName in schema)) continue;
    if (!(propName in row)) continue;
    const serialized = serializeNotionProp(schema[propName], row[propName]);
    if (serialized !== undefined) props[propName] = serialized;
  }
  return props;
}

// ---------- main sync ----------
async function syncDatabase(data, nowIso, stats) {
  const schema = await fetchSchema(CURRICULUM_DS);
  const pages = await queryAllRows(CURRICULUM_DS);
  const activeByKey = new Map();
  const activePageIds = new Set();

  for (const page of pages) {
    const pid = plain(page.id);
    activePageIds.add(pid);
    const nRow = extractRowFromNotionPage(page);
    let key = String(nRow.Key || '').trim();
    if (!key) {
      // Fallback: find key mapped to this page ID
      for (const [k, mappedPid] of Object.entries(data.meta.notionPages || {})) {
        if (plain(mappedPid) === pid) {
          key = k;
          break;
        }
      }
    }
    if (!key) continue;
    nRow.Key = key;
    activeByKey.set(key, { page, row: nRow, pid });
    data.meta.notionPages[key] = pid;
  }

  // 1. Reconcile rows present in Notion
  for (const [key, { page, row: nRow, pid }] of activeByKey.entries()) {
    const nEdited = page.last_edited_time || '';
    const delTs = data.meta.deleted[key] || '';

    // Archived in the embed after Notion's last edit -> trash in Notion
    if (delTs && later(delTs, nEdited) && !data.rows[key]) {
      if (!DRY) {
        await notion(`/pages/${page.id}`, 'PATCH', { in_trash: true });
      }
      stats.trashedInNotion++;
      continue;
    }

    // Restored or edited in Notion after local deletion -> pull back into app
    if (delTs && !later(delTs, nEdited)) {
      delete data.meta.deleted[key];
      delete data.meta.archivedRows[key];
    }

    const gRow = data.rows[key];
    if (!gRow) {
      // New row created in Notion -> pull into Gist
      data.rows[key] = { ...nRow };
      data.meta.rowStamp[key] = nEdited || nowIso;
      for (const prop of Sync.CONTENT_PROPS) {
        if (nRow[prop] !== undefined) data.meta.fieldStamp[key + '|' + prop] = nEdited || nowIso;
      }
      stats.pulledNew++;
      continue;
    }

    // Keep Notion URL / structural metadata fresh
    gRow.url = nRow.url || gRow.url;
    gRow.notionId = pid;
    for (const mp of ['Name', 'Kind', 'Order', 'Column', 'Month', 'Week', 'Focus', 'Sequence page']) {
      if (nRow[mp] !== undefined && nRow[mp] !== '' && (gRow[mp] === undefined || gRow[mp] === '')) {
        gRow[mp] = nRow[mp];
      }
    }

    // Field-by-field reconciliation
    const toPush = [];
    for (const prop of Sync.CONTENT_PROPS) {
      if (!(prop in schema)) continue;
      const fk = key + '|' + prop;
      const gStamp = data.meta.fieldStamp[fk] || '';
      const gVal = prop === 'Values' ? Sync.parseValues(gRow[prop]) : gRow[prop] == null ? '' : String(gRow[prop]);
      const nVal = prop === 'Values' ? Sync.parseValues(nRow[prop]) : nRow[prop] == null ? '' : String(nRow[prop]);
      if (Sync.canonical(gVal) === Sync.canonical(nVal)) continue;

      if (gStamp && later(gStamp, nEdited)) {
        toPush.push(prop);
      } else {
        // Notion is newer (or app never edited this field) -> pull from Notion
        Sync.setField(data, key, prop, nVal, nEdited || nowIso);
        stats.pulledFields++;
      }
    }

    if (toPush.length) {
      const propsPayload = buildNotionPropertiesForRow(gRow, schema, toPush);
      if (Object.keys(propsPayload).length) {
        if (!DRY) {
          const updated = await notion(`/pages/${page.id}`, 'PATCH', { properties: propsPayload });
          const newEdit = updated.last_edited_time || nowIso;
          for (const prop of toPush) data.meta.fieldStamp[key + '|' + prop] = newEdit;
        }
        stats.pushedUpdates++;
      }
    }
  }

  // 2. Reconcile rows present in Gist but missing from Notion
  for (const [key, gRow] of Object.entries({ ...data.rows })) {
    if (activeByKey.has(key)) continue;
    const mappedPid = data.meta.notionPages[key] || Sync.pageIdFromUrl(gRow.url);
    const syncedAt = data.meta.notionSyncedAt || '';
    const rowActivity = Object.entries(data.meta.fieldStamp || {})
      .filter(([fk]) => fk.startsWith(key + '|'))
      .reduce((best, [, ts]) => (later(ts, best) ? ts : best), data.meta.rowStamp[key] || '');

    if (mappedPid && !activePageIds.has(plain(mappedPid)) && syncedAt && !later(rowActivity, syncedAt)) {
      // Previously existed in Notion, now trashed in Notion, not edited in app since -> archive locally
      Sync.archiveRow(data, key, nowIso);
      delete data.meta.notionPages[key];
      stats.archivedFromNotion++;
      continue;
    }

    // Newly added in the embed (Objective, Principle, Open Question) -> create in Notion
    const propsPayload = buildNotionPropertiesForRow(gRow, schema, Seed.SYNC_PROPS);
    if (Object.keys(propsPayload).length) {
      if (!DRY) {
        const created = await notion('/pages', 'POST', {
          parent: { data_source_id: CURRICULUM_DS },
          properties: propsPayload,
        });
        gRow.url = String(created.url || '').split('?')[0];
        gRow.notionId = plain(created.id);
        data.meta.notionPages[key] = gRow.notionId;
        data.meta.rowStamp[key] = created.last_edited_time || nowIso;
      }
      stats.createdInNotion++;
    }
  }
}

async function syncDoctrine(data, nowIso, stats) {
  try {
    const blocks = await fetchBlockChildren(DOCTRINE_ID, 0, { count: 0, max: 200 });
    const extracted = extractDoctrineValues(blocks, Seed.VALUES);
    let updated = 0;
    for (const v of Seed.VALUES) {
      if (extracted[v]) {
        data.valueText[v] = extracted[v];
        updated++;
      }
    }
    if (updated > 0) {
      data.meta.valueStamp = nowIso;
      stats.doctrineValues = updated;
    }
  } catch (err) {
    console.warn(`Warning: Could not pull Brand Doctrine (${DOCTRINE_ID}): ${err.message}`);
  }
}

async function syncSequences(data, nowIso, stats) {
  for (const sp of Seed.SEQUENCE_PAGES) {
    try {
      const page = await notion(`/pages/${sp.id}`);
      const blocks = await fetchBlockChildren(sp.id, 0, { count: 0, max: 260 });
      data.sequences[sp.key] = {
        month: sp.month,
        key: sp.key,
        id: sp.id,
        title: pageTitle(page) || sp.title,
        url: String(page.url || sp.url).split('?')[0],
        lastEditedTime: page.last_edited_time || '',
        fetchedAt: nowIso,
        blocks,
      };
      stats.sequencesSynced++;
    } catch (err) {
      console.warn(`Warning: Could not pull sequence ${sp.key} (${sp.id}): ${err.message}`);
      const existing = data.sequences[sp.key] || {
        month: sp.month,
        key: sp.key,
        id: sp.id,
        title: sp.title,
        url: sp.url,
        blocks: [],
      };
      data.sequences[sp.key] = {
        ...existing,
        error:
          err.status === 404 || err.status === 403
            ? 'Not shared with Notion sync integration yet.'
            : err.message,
      };
    }
  }
  if (stats.sequencesSynced > 0) data.meta.sequencesStamp = nowIso;
}

export async function main() {
  if (!NOTION_TOKEN) throw new Error('Missing NOTION_TOKEN environment variable.');
  if (!GIST_TOKEN) throw new Error('Missing GIST_TOKEN environment variable.');

  const nowIso = new Date().toISOString();
  const stats = {
    pulledNew: 0,
    pulledFields: 0,
    pushedUpdates: 0,
    createdInNotion: 0,
    trashedInNotion: 0,
    archivedFromNotion: 0,
    doctrineValues: 0,
    sequencesSynced: 0,
  };

  let gistId = await Sync.findGist(GIST_TOKEN);
  const remoteGist = gistId ? await Sync.readGist(GIST_TOKEN, gistId) : null;
  const seed = Sync.createSeedState(Seed);
  const data = remoteGist ? Sync.merge(seed, remoteGist) : seed;

  await syncDatabase(data, nowIso, stats);
  await syncDoctrine(data, nowIso, stats);
  await syncSequences(data, nowIso, stats);

  data.meta.notionSyncedAt = nowIso;

  if (!DRY) {
    // Re-read Gist before writing so browser edits made during the Action are kept
    const latestRemote = gistId ? await Sync.readGist(GIST_TOKEN, gistId) : null;
    const finalData = latestRemote ? Sync.merge(latestRemote, data) : data;
    finalData.meta.notionSyncedAt = nowIso;
    gistId = await Sync.writeGist(GIST_TOKEN, gistId, finalData);
  }

  console.log(
    `${DRY ? '[DRY RUN] ' : ''}Sync complete (gist ${gistId || 'new'}):`,
    JSON.stringify(stats),
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
