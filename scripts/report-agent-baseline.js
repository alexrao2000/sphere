import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { compositionPrompts } from '../test-support/composition-cases.js';
import { followUpCases } from '../test-support/follow-up-cases.js';
import { followUpHoldouts } from '../test-support/follow-up-holdouts.js';
import { memoryHoldouts } from '../test-support/memory-holdouts.js';

const [filename, revision, ...flags] = process.argv.slice(2);
assert.ok(filename && /^[a-f0-9]{7,40}$/.test(revision ?? ''),
  'Usage: node scripts/report-agent-baseline.js <run.jsonl> <revision> [--write] [--basic <run.jsonl> --reasoning <run.jsonl>] [--memory-holdouts <run.jsonl> --memory-revision <revision> --memory-basic <run.jsonl> --memory-reasoning <run.jsonl> --memory-direct <run.jsonl>] [--julie-regression <run.jsonl> --julie-revision <revision>]');
const composition = new Set(compositionPrompts.map(prompt => prompt.id));
const followups = new Set([...followUpCases, ...followUpHoldouts].map(check => check.name));
const categories = ['Live-suite cases', 'Multi-turn follow-ups', 'Additional comparison cases'];
const historyPath = new URL('../docs/benchmark-history.json', import.meta.url);
const historicVersions = [
  { flag: '--basic', label: 'Julie (Basic)', revision: '2479cbc341d27faf10136fc47aec71784504b41c' },
  { flag: '--reasoning', label: 'Julie (Reasoning)', revision: 'bc6e3d3ba4b2a9cb87adfaf6f81b9e74e71a80eb' },
];

async function readRun(path, arms) {
  const source = await readFile(path, 'utf8');
  const lines = source.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  const rows = lines.filter(line => Array.isArray(line.arms));
  const run = lines.findLast(line => Number.isInteger(line.cases));
  assert.ok(run && run.cases === rows.length && rows.length, 'The run is incomplete.');
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length, 'The report must contain one attempt per case.');
  for (const row of rows) assert.deepEqual(row.arms.map(arm => arm.arm), arms);
  for (const [index, arm] of arms.entries()) assert.equal(rows.filter(row => row.arms[index].passed).length, arm === 'Julie' ? run.Julie : run.direct);
  return { run, rows };
}
function category(row) {
  if (row.group === 'live-agent' || composition.has(row.id)) return categories[0];
  if (followups.has(row.id)) return categories[1];
  return categories[2];
}
function metrics(arm) {
  assert.equal(typeof arm.passed, 'boolean');
  assert.ok(Number.isSafeInteger(arm.latencyMs) && arm.latencyMs >= 0);
  assert.ok(arm.costMicros === null || Number.isSafeInteger(arm.costMicros) && arm.costMicros >= 0);
  return { passed: arm.passed, latencyMs: arm.latencyMs, costMicros: arm.costMicros,
    calls: arm.calls, inputTokens: arm.inputTokens, outputTokens: arm.outputTokens, ...(arm.stageUsage && { stageUsage: arm.stageUsage }) };
}
function fullRun(run, cases) {
  assert.ok(run.fullSuite === true || (run.fullSuite === undefined && cases.length === 78), 'Use a complete benchmark to update the published comparison.');
  assert.equal(cases.filter(row => row.category === categories[1]).length, followups.size, 'The run is missing follow-up cases.');
  assert.ok(composition.size && [...composition].every(id => cases.some(row => row.id === id)), 'The run is missing composition cases.');
}
const { run, rows } = await readRun(filename, ['Julie', 'Direct tools']);
const cases = rows.map(row => ({ id: row.id, category: category(row), julie: metrics(row.arms[0]), direct: metrics(row.arms[1]) }))
  .sort((a, b) => a.id.localeCompare(b.id));
const pairCommon = cases.filter(row => row.julie.passed && row.direct.passed);
const pairResults = subset => ({ total: subset.length, juliePassed: subset.filter(row => row.julie.passed).length,
  directPassed: subset.filter(row => row.direct.passed).length });
function measurements(all, common) {
  return {
    averageSuccessfulLatencyMs: common.length ? common.reduce((sum, row) => sum + row.latencyMs, 0) / common.length : null,
    totalModelCalls: all.reduce((sum, row) => sum + row.calls, 0),
    totalCostMicros: all.every(row => row.costMicros !== null) ? all.reduce((sum, row) => sum + row.costMicros, 0) : null,
  };
}
const report = {
  architectureRevision: revision, model: run.model, effort: run.effort, parallelCasePairs: run.parallel,
  categories: categories.map(label => ({ label, ...pairResults(cases.filter(row => row.category === label)) })),
  overall: pairResults(cases), bothPassed: pairCommon.length,
  julie: measurements(cases.map(row => row.julie), pairCommon.map(row => row.julie)),
  direct: measurements(cases.map(row => row.direct), pairCommon.map(row => row.direct)), cases,
};

function measuredRevision(flag) {
  const index = flags.indexOf(flag);
  const value = index >= 0 ? flags[index + 1] : revision;
  assert.ok(/^[a-f0-9]{7,40}$/.test(value ?? ''), `Supply a valid revision for ${flag}.`);
  return value;
}

const julieIndex = flags.indexOf('--julie-regression');
let julieRegression;
if (julieIndex >= 0) {
  const path = flags[julieIndex + 1];
  assert.ok(path && !path.startsWith('--'), 'Supply the Julie-only regression log.');
  const { run: regression, rows: regressionRows } = await readRun(path, ['Julie']);
  assert.equal(regression.suite, 'julie-only');
  assert.equal(regression.model, run.model);
  assert.equal(regression.effort, run.effort);
  const outcomes = regressionRows.map(row => ({ id: row.id, category: category(row), ...metrics(row.arms[0]) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  fullRun(regression, outcomes);
  assert.deepEqual(outcomes.map(row => row.id), cases.map(row => row.id));
  julieRegression = { architectureRevision: measuredRevision('--julie-revision'), model: regression.model, effort: regression.effort,
    parallelCases: regression.parallel, total: outcomes.length, passed: regression.Julie,
    ...measurements(outcomes, outcomes.filter(row => row.passed)), cases: outcomes };
}

const memoryIndex = flags.indexOf('--memory-holdouts');
let memoryReport;
if (memoryIndex >= 0) {
  const path = flags[memoryIndex + 1];
  assert.ok(path && !path.startsWith('--'), 'Supply the memory workflow log.');
  const { run: memoryRun, rows: memoryRows } = await readRun(path, ['Julie']);
  assert.equal(memoryRun.suite, 'memory-holdouts');
  assert.equal(memoryRun.model, run.model);
  assert.equal(memoryRun.effort, run.effort);
  assert.deepEqual(memoryRows.map(row => row.id).sort(), memoryHoldouts.map(item => item.id).sort(), 'The memory workflow run is incomplete.');
  const outcomes = memoryRows.map(row => ({ id: row.id, group: row.group, ...metrics(row.arms[0]) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  memoryReport = { architectureRevision: measuredRevision('--memory-revision'), model: memoryRun.model, effort: memoryRun.effort,
    parallelCases: memoryRun.parallel, total: outcomes.length, passed: memoryRun.Julie,
    ...measurements(outcomes, outcomes.filter(row => row.passed)), cases: outcomes };
  const sharedMemoryCases = memoryHoldouts.filter(item => item.group === 'memory-holdout').map(item => item.id).sort();
  const archivedFlags = historicVersions.map(version => ({ ...version, flag: version.flag.replace('--', '--memory-') }));
  if (archivedFlags.some(version => flags.includes(version.flag))) {
    memoryReport.historical = await Promise.all(archivedFlags.map(async version => {
      const index = flags.indexOf(version.flag);
      assert.ok(index >= 0 && flags[index + 1] && !flags[index + 1].startsWith('--'), `Supply the ${version.label} memory workflow log.`);
      const { run: archivedRun, rows: archivedRows } = await readRun(flags[index + 1], ['Julie']);
      assert.equal(archivedRun.suite, 'memory-holdouts');
      assert.equal(archivedRun.model, memoryRun.model);
      assert.equal(archivedRun.effort, memoryRun.effort);
      assert.deepEqual(archivedRows.map(row => row.id).sort(), sharedMemoryCases);
      return { label: version.label, revision: version.revision, passed: archivedRun.Julie, total: archivedRows.length,
        cases: archivedRows.map(row => ({ id: row.id, ...metrics(row.arms[0]) })).sort((a, b) => a.id.localeCompare(b.id)) };
    }));
  }
  const directIndex = flags.indexOf('--memory-direct');
  if (directIndex >= 0) {
    const path = flags[directIndex + 1];
    assert.ok(path && !path.startsWith('--'), 'Supply the Direct Luna memory workflow log.');
    const { run: directRun, rows: directRows } = await readRun(path, ['Direct tools']);
    assert.equal(directRun.suite, 'memory-holdouts');
    assert.equal(directRun.model, memoryRun.model);
    assert.equal(directRun.effort, memoryRun.effort);
    assert.deepEqual(directRows.map(row => row.id).sort(), sharedMemoryCases);
    memoryReport.direct = { label: 'Direct Luna', revision: measuredRevision('--memory-revision'), passed: directRun.direct,
      total: directRows.length, cases: directRows.map(row => ({ id: row.id, ...metrics(row.arms[0]) })).sort((a, b) => a.id.localeCompare(b.id)) };
  }
}

const refreshHistory = historicVersions.some(version => flags.includes(version.flag));
let history = [];
if (refreshHistory) {
  history = await Promise.all(historicVersions.map(async version => {
    const index = flags.indexOf(version.flag);
    assert.ok(index >= 0 && flags[index + 1] && !flags[index + 1].startsWith('--'), `Supply the ${version.label} log.`);
    const { run: historical, rows: archived } = await readRun(flags[index + 1], ['Julie']);
    const results = archived.map(row => ({ id: row.id, category: category(row), ...metrics(row.arms[0]) })).sort((a, b) => a.id.localeCompare(b.id));
    fullRun(historical, results);
    return { label: version.label, revision: version.revision, model: historical.model, effort: historical.effort,
      parallelCases: historical.parallel, cases: results };
  }));
} else {
  try { history = JSON.parse(await readFile(historyPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

const full = run.fullSuite === true || (run.fullSuite === undefined && cases.length === 78);
if (!full && !flags.includes('--write')) history = []; // A filtered run can still be inspected independently.
for (const stage of history) {
  assert.equal(stage.model, run.model, 'Use the same model for all versions.');
  assert.equal(stage.effort, run.effort, 'Use the same reasoning effort for all versions.');
  assert.deepEqual(stage.cases.map(({ id, category }) => [id, category]), cases.map(({ id, category }) => [id, category]), 'All versions must use the same cases.');
}
const variants = [
  ...history.map(stage => ({ label: stage.label, revision: stage.revision, cases: stage.cases })),
  { label: 'Julie (Reasoning + Memory)', revision, cases: cases.map(row => ({ id: row.id, category: row.category, ...row.julie })) },
  { label: 'Direct Luna', revision, cases: cases.map(row => ({ id: row.id, category: row.category, ...row.direct })) },
];
const shared = cases.filter((_, index) => variants.every(stage => stage.cases[index].passed));
const sharedIds = new Set(shared.map(row => row.id));
const summaries = variants.map(stage => ({ ...stage,
  passed: stage.cases.filter(row => row.passed).length,
  ...measurements(stage.cases, stage.cases.filter(row => sharedIds.has(row.id))),
}));
const seconds = value => value === null ? 'Unavailable' : `${(value / 1000).toFixed(2)} s`;
const dollars = value => value === null ? 'Unavailable' : `$${(value / 1_000_000).toFixed(4)}`;
const startMarker = '<!-- benchmark-report:start -->';
const endMarker = '<!-- benchmark-report:end -->';
const readmeSection = [
  startMarker,
  `Each version uses ${run.model} at ${run.effort} effort on the same ${cases.length} cases. [Current paired results](docs/benchmark-results.json)${history.length ? ' and [historical version results](docs/benchmark-history.json)' : ''}.`,
  '',
  '| Architecture | Revision | Cases passed | Avg. latency | Estimated model cost | Model calls |',
  '| --- | --- | ---: | ---: | ---: | ---: |',
  ...summaries.map(stage => `| ${stage.label} | [${stage.revision.slice(0, 7)}](https://github.com/alexrao2000/sphere/commit/${stage.revision}) | ${stage.passed}/${cases.length} | ${seconds(stage.averageSuccessfulLatencyMs)} | ${dollars(stage.totalCostMicros)} | ${stage.totalModelCalls} |`),
  '',
  '### Pass Rates by Case Group',
  '',
  `| Cases | Total | ${variants.map(stage => stage.label).join(' | ')} |`,
  `| --- | ---: | ${variants.map(() => '---:').join(' | ')} |`,
  ...categories.map(label => `| ${label} | ${cases.filter(row => row.category === label).length} | ${variants.map(stage => stage.cases.filter(row => row.category === label && row.passed).length).join(' | ')} |`),
  '',
  '### Latency and Estimated Model Cost',
  '',
  `![Average latency per case across ${shared.length} cases all setups passed. ${summaries.map(stage => `${stage.label}: ${seconds(stage.averageSuccessfulLatencyMs)}`).join(', ')}.](docs/benchmark-average-latency.png)`,
  '',
  `![Total estimated model cost across ${cases.length} attempts per setup. ${summaries.map(stage => `${stage.label}: ${dollars(stage.totalCostMicros)}`).join(', ')}.](docs/benchmark-total-cost.png)`,
  '',
  `Latency averages the sum of measured turn times over the ${shared.length} cases all ${variants.length} setups passed. Estimated model cost and calls include every attempted case. Each row uses one complete run${history.length ? ` with Basic and Reasoning evaluated concurrently at ${history[0].parallelCases} cases per version and the latest Julie and Direct Luna evaluated at ${run.parallel} concurrent case pairs. Direct Luna uses the baseline from the current paired run, with the same direct tool implementation across these revisions` : ` with ${run.parallel} concurrent case pairs`}.`,
  endMarker,
].join('\n');

if (flags.includes('--write')) {
  fullRun(run, cases);
  const readmePath = new URL('../README.md', import.meta.url);
  const readme = await readFile(readmePath, 'utf8');
  assert.ok(readme.includes(startMarker) && readme.includes(endMarker), 'README is missing the benchmark markers.');
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ ...(process.env.SPHERE_BROWSER_CHANNEL && { channel: process.env.SPHERE_BROWSER_CHANNEL }) });
  let latencyChart, costChart;
  try {
    const height = Math.max(336, 180 + variants.length * 75);
    const page = await browser.newPage({ viewport: { width: 1200, height }, deviceScaleFactor: 1 });
    async function chart(title, subtitle, field, format) {
      const max = Math.max(...summaries.map(stage => stage[field]).filter(value => value !== null), 1);
      const colors = ['#8185c7', '#6962d2', '#4640c5'];
      const bars = summaries.map((stage, index) => `<div class="row"><div class="label">${stage.label}</div><div class="bar" style="width:${stage[field] === null ? 0 : 550 * stage[field] / max}px;background:${stage.label === 'Direct Luna' ? '#65728b' : colors[history.length ? index : 2]}"></div><div class="value">${format(stage[field])}</div></div>`).join('');
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        *{box-sizing:border-box} body{margin:0;font-family:Arial,sans-serif;color:#172135}
        main{height:${height}px;width:1200px;border:2px solid #d8e0ed;border-radius:24px;background:#f5f7fc;padding:32px 42px}
        h1{margin:0;font-size:42px;line-height:1.12;letter-spacing:-1px} p{margin:12px 0 29px;color:#52617b;font-size:26px;line-height:1.1}
        .row{display:flex;align-items:center;gap:20px;height:50px;margin-bottom:25px;font-size:27px;font-weight:600;white-space:nowrap}
        .label{width:365px;flex-shrink:0}.bar{height:50px;border-radius:8px;flex-shrink:0}.value{font-weight:700}
        </style></head><body><main><h1>${title}</h1><p>${subtitle}</p>${bars}</main></body></html>`);
      return page.screenshot({ omitBackground: true });
    }
    latencyChart = await chart('Average Latency per Case', `${shared.length} cases all setups passed`, 'averageSuccessfulLatencyMs', seconds);
    costChart = await chart('Total Estimated Model Cost', `${cases.length} attempts per setup`, 'totalCostMicros', dollars);
  } finally { await browser.close(); }
  await Promise.all([
    writeFile(new URL('../docs/benchmark-average-latency.png', import.meta.url), latencyChart),
    writeFile(new URL('../docs/benchmark-total-cost.png', import.meta.url), costChart),
    writeFile(new URL('../docs/benchmark-results.json', import.meta.url), JSON.stringify(report, null, 2) + '\n'),
    ...(refreshHistory ? [writeFile(historyPath, JSON.stringify(history, null, 2) + '\n')] : []),
    ...(memoryReport ? [writeFile(new URL('../docs/benchmark-memory-holdouts.json', import.meta.url), JSON.stringify(memoryReport, null, 2) + '\n')] : []),
    ...(julieRegression ? [writeFile(new URL('../docs/benchmark-julie-regression.json', import.meta.url), JSON.stringify(julieRegression, null, 2) + '\n')] : []),
    writeFile(readmePath, readme.replace(new RegExp(`${startMarker}[\\s\\S]*?${endMarker}`), () => readmeSection)),
  ]);
}
console.log(readmeSection);
