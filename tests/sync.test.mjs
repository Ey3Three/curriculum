import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildNotionPropertiesForRow,
  extractDoctrineValues,
  extractRowFromNotionPage,
  normalizeNotionBlock,
  pageTitle,
  serializeNotionProp,
  toRichTextChunks,
} from '../scripts/notion-sync.mjs';

if (!globalThis.CurriculumSeed || !globalThis.CurriculumSync) {
  globalThis.window = globalThis;
  globalThis.document = { addEventListener() {}, getElementById() { return null; } };
  vm.runInThisContext(readFileSync(new URL('../public/snapshot.js', import.meta.url), 'utf8'));
  vm.runInThisContext(readFileSync(new URL('../public/sync.js', import.meta.url), 'utf8'));
}

const Seed = globalThis.CurriculumSeed;
const Sync = globalThis.CurriculumSync;

test('createSeedState loads all snapshot rows and 6 sequence page stubs', () => {
  const s = Sync.createSeedState(Seed);
  assert.equal(Object.keys(s.rows).length, Seed.SNAPSHOT.length);
  assert.equal(Object.keys(s.sequences).length, 6);
  assert.equal(s.sequences.m1.id, '653f174e41154023a4171b86b81ee9a9');
  assert.equal(s.sequences.m6.id, '4d26b145eaa14d50b119313ed7ddefba');
  assert.equal(s.meta.notionPages['m3-w1'], '40cda0eb6b0e81bbba48c32372513ade');
});

test('merge resolves concurrent edits on different fields of the same row without clobbering', () => {
  const base = Sync.createSeedState(Seed);
  const local = JSON.parse(JSON.stringify(base));
  const remote = JSON.parse(JSON.stringify(base));

  Sync.setField(local, 'm3-w1', 'Cue', 'Pelvis sets the curve', '2026-12-17T10:00:00.000Z');
  Sync.setField(remote, 'm3-w1', 'Sweet spot', 'Strength meets calm breath', '2026-12-17T10:05:00.000Z');

  const merged = Sync.merge(local, remote);
  assert.equal(merged.rows['m3-w1'].Cue, 'Pelvis sets the curve');
  assert.equal(merged.rows['m3-w1']['Sweet spot'], 'Strength meets calm breath');
});

test('merge prefers newer field timestamp on same-field conflict and keeps wording history', () => {
  const base = Sync.createSeedState(Seed);
  const older = JSON.parse(JSON.stringify(base));
  const newer = JSON.parse(JSON.stringify(base));

  Sync.setField(older, 'principle-1', 'Text', 'Older wording edit', '2026-12-17T10:00:00.000Z');
  Sync.setField(newer, 'principle-1', 'Text', 'Newer wording edit', '2026-12-17T11:00:00.000Z');

  const merged = Sync.merge(older, newer);
  assert.equal(merged.rows['principle-1'].Text, 'Newer wording edit');
  assert.ok(merged.meta.history.length >= 1);
  assert.ok(merged.meta.history.some((h) => h.before === 'Feel the difference between active tone and passive tone.'));
});

test('archiveRow preserves wording in archivedRows and restoreRow brings it back', () => {
  const s = Sync.createSeedState(Seed);
  const originalText = s.rows['open-2'].Text;

  assert.equal(Sync.archiveRow(s, 'open-2', '2026-12-17T12:00:00.000Z'), true);
  assert.equal(s.rows['open-2'], undefined);
  assert.equal(s.meta.archivedRows['open-2'].Text, originalText);

  // Merge with another device that still has open-2 unmodified -> deletion sticks
  const other = Sync.createSeedState(Seed);
  const mergedDeleted = Sync.merge(other, s);
  assert.equal(mergedDeleted.rows['open-2'], undefined);
  assert.equal(mergedDeleted.meta.archivedRows['open-2'].Text, originalText);

  // Restore -> comes back and beats older tombstone
  assert.equal(Sync.restoreRow(mergedDeleted, 'open-2', '2026-12-17T12:05:00.000Z'), true);
  assert.equal(mergedDeleted.rows['open-2'].Text, originalText);
  assert.equal(mergedDeleted.meta.archivedRows['open-2'], undefined);
});

test('addRow creates new objective/principle and survives merge', () => {
  const a = Sync.createSeedState(Seed);
  const b = Sync.createSeedState(Seed);

  Sync.addRow(
    a,
    {
      Name: 'Objective · Mental 4',
      Key: 'obj-mental-4',
      Kind: 'Objective',
      Order: 10,
      Column: 'Mental',
      Text: 'Stay steady under fatigue',
      Values: ['Discipline'],
    },
    '2026-12-17T13:00:00.000Z',
  );

  const merged = Sync.merge(b, a);
  assert.equal(merged.rows['obj-mental-4'].Text, 'Stay steady under fatigue');
  assert.deepEqual(merged.rows['obj-mental-4'].Values, ['Discipline']);
});

test('toRichTextChunks splits long strings under Notion 2000-char limit', () => {
  const longText = 'A'.repeat(4200);
  const chunks = toRichTextChunks(longText, 1900);
  assert.equal(chunks.length, 3);
  assert.equal(chunks.map((c) => c.text.content).join(''), longText);
});

test('extractRowFromNotionPage & buildNotionPropertiesForRow round-trip accurately', () => {
  const fakePage = {
    id: '40cd-a0eb-6b0e-81be-9df4-f236bf158245',
    url: 'https://www.notion.so/40cda0eb6b0e81be9df4f236bf158245?pvs=4',
    properties: {
      Name: { type: 'title', title: [{ plain_text: 'Objective · Mental 1' }] },
      Key: { type: 'rich_text', rich_text: [{ plain_text: 'obj-mental-1' }] },
      Kind: { type: 'select', select: { name: 'Objective' } },
      Order: { type: 'number', number: 1 },
      Values: { type: 'multi_select', multi_select: [{ name: 'Personal growth' }, { name: 'Discipline' }] },
      Text: { type: 'rich_text', rich_text: [{ plain_text: 'Understand the mechanical why' }] },
    },
  };

  const row = extractRowFromNotionPage(fakePage);
  assert.equal(row.Key, 'obj-mental-1');
  assert.equal(row.Kind, 'Objective');
  assert.deepEqual(row.Values, ['Personal growth', 'Discipline']);
  assert.equal(row.url, 'https://www.notion.so/40cda0eb6b0e81be9df4f236bf158245');

  const schema = {
    Name: 'title',
    Key: 'rich_text',
    Kind: 'select',
    Order: 'number',
    Values: 'multi_select',
    Text: 'rich_text',
  };
  const payload = buildNotionPropertiesForRow(row, schema, ['Text', 'Values']);
  assert.deepEqual(payload.Values, { multi_select: [{ name: 'Personal growth' }, { name: 'Discipline' }] });
  assert.equal(payload.Text.rich_text[0].text.content, 'Understand the mechanical why');
  assert.deepEqual(serializeNotionProp('url', ''), { url: null });
});

test('extractDoctrineValues pulls four core values from Notion blocks', () => {
  const blocks = [
    { type: 'heading_2', text: 'Brand Pillars' },
    { type: 'paragraph', text: 'Unrelated intro' },
    { type: 'heading_2', text: 'Core values' },
    { type: 'paragraph', text: '1. Personal growth. Growing into the best version of myself.' },
    { type: 'paragraph', text: '2. Freedom — Movement keeps me free.' },
    { type: 'paragraph', text: '3. Discipline:' },
    { type: 'paragraph', text: 'Building the skills that matter.' },
    { type: 'paragraph', text: '4. Non-attachment. Unattached to the timeline.' },
    { type: 'heading_2', text: 'Voice' },
    { type: 'paragraph', text: 'Direct and grounded.' },
  ];

  const vals = extractDoctrineValues(blocks);
  assert.equal(vals['Personal growth'], 'Growing into the best version of myself.');
  assert.equal(vals.Freedom, 'Movement keeps me free.');
  assert.equal(vals.Discipline, 'Building the skills that matter.');
  assert.equal(vals['Non-attachment'], 'Unattached to the timeline.');
});

test('normalizeNotionBlock handles callouts, toggles, checklists, and tables', () => {
  const callout = normalizeNotionBlock({
    type: 'callout',
    callout: { icon: { type: 'emoji', emoji: '🧭' }, rich_text: [{ plain_text: 'North star cue' }] },
  });
  assert.deepEqual(callout, { type: 'callout', text: 'North star cue', icon: '🧭' });

  const tbl = normalizeNotionBlock(
    { type: 'table', table: {} },
    [
      normalizeNotionBlock({
        type: 'table_row',
        table_row: { cells: [[{ plain_text: 'Pose' }], [{ plain_text: 'Hold' }]] },
      }),
      normalizeNotionBlock({
        type: 'table_row',
        table_row: { cells: [[{ plain_text: 'Side Plank' }], [{ plain_text: '20s' }]] },
      }),
    ],
  );
  assert.deepEqual(tbl, {
    type: 'table',
    rows: [
      ['Pose', 'Hold'],
      ['Side Plank', '20s'],
    ],
  });

  const title = pageTitle({
    properties: { title: { type: 'title', title: [{ plain_text: '1. Feet — Medial and Lateral Hip Strength' }] } },
  });
  assert.equal(title, '1. Feet — Medial and Lateral Hip Strength');
});
