import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findChartNotes, validChartNotes } from '../shared/chart-note-context.js';

const northstarOctober = JSON.stringify(['customer-day', 'revenue', 'all', null, '', '', '', '2026-10-24:Northstar Labs']);
const northstarNovember = JSON.stringify(['customer-day', 'revenue', 'all', null, '', '', '', '2026-11-09:Northstar Labs']);
const anotherClient = JSON.stringify(['customer-day', 'revenue', 'all', null, '', '', '', '2026-10-24:Harbor Logistics']);
const west = JSON.stringify(['region', 'count', '12', null, '', '', '', 'West']);
const stackWest = JSON.stringify(['customer', 'count', '12', null, '', '', '', 'Stack West']);
const annotated = {
  [northstarOctober]: 'Renewal timing changed.',
  [northstarNovember]: 'New seats purchased.',
  [anotherClient]: 'Added onboarding.',
  [west]: 'Territory reassignment.',
};
const notes = reply => reply.excerpts.map(note => note.text);

test('agent evaluation: chart notes follow exact dragged marks, named features, and dates', () => {
  assert.deepEqual(notes(findChartNotes(annotated, 'What happened here?', [northstarOctober])), ['Renewal timing changed.']);
  assert.deepEqual(notes(findChartNotes(annotated, 'What chart notes are there for Northstar Labs on October 24?')), ['Renewal timing changed.']);
  assert.deepEqual(notes(findChartNotes(annotated, 'Revenue for Northstar Labs from 2026-10-01 to 2026-11-10')), ['New seats purchased.', 'Renewal timing changed.']);
  assert.deepEqual(notes(findChartNotes(annotated, 'How many deals did West close?')), ['Territory reassignment.']);
  assert.deepEqual(notes(findChartNotes({ ...annotated, [stackWest]: 'Account ownership changed.' }, 'Notes for Stack West?')), ['Account ownership changed.']);
  assert.deepEqual(notes(findChartNotes(annotated, 'What notes about an unknown client?')), []);
  assert.deepEqual(notes(findChartNotes(annotated, 'What notes does an unknown client have?')), []);
  assert.deepEqual(notes(findChartNotes(annotated, 'What notes are there?')), Object.values(annotated).reverse());
  assert.equal(findChartNotes(annotated, 'How do I add a chart note?'), undefined);
  assert.equal(findChartNotes(annotated, 'Hi'), undefined);
  assert.equal(findChartNotes(annotated, 'What happened here?', ['another mark']), undefined);
  assert.equal(validChartNotes(findChartNotes(annotated, 'List all chart notes')), true);
  assert.equal(validChartNotes({ excerpts: [{ label: 'West', details: '', text: 'a'.repeat(241) }], total: 1, notesOnly: true }), false);
});
