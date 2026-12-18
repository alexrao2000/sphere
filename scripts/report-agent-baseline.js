import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { compositionPrompts } from '../test-support/composition-cases.js';
import { followUpCases } from '../test-support/follow-up-cases.js';
import { followUpHoldouts } from '../test-support/follow-up-holdouts.js';

const [filename, revision, ...flags] = process.argv.slice(2);
assert.ok(filename && /^[a-f0-9]{7,40}$/.test(revision ?? ''), 'Usage: node scripts/report-agent-baseline.js <run.jsonl> <revision> [--write]');
const source = await readFile(filename, 'utf8');
const lines = source.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
const rows = lines.filter(line => Array.isArray(line.arms));
const run = lines.findLast(line => Number.isInteger(line.cases));
assert.ok(run && run.cases === rows.length && rows.length, 'The run is incomplete.');
assert.equal(new Set(rows.map(row => row.id)).size, rows.length, 'The report must contain one attempt per case.');
const composition = new Set(compositionPrompts.map(prompt => prompt.id));
const followups = new Set([...followUpCases, ...followUpHoldouts].map(check => check.name));
const categories = ['Live-suite cases', 'Multi-turn follow-ups', 'Additional comparison cases'];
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
    calls: arm.calls, inputTokens: arm.inputTokens, outputTokens: arm.outputTokens };
}
const cases = rows.map(row => {
  assert.deepEqual(row.arms.map(arm => arm.arm), ['Julie', 'Direct tools']);
  return { id: row.id, category: category(row), julie: metrics(row.arms[0]), direct: metrics(row.arms[1]) };
}).sort((a, b) => a.id.localeCompare(b.id));
const common = cases.filter(row => row.julie.passed && row.direct.passed);
const results = subset => ({ total: subset.length, juliePassed: subset.filter(row => row.julie.passed).length,
  directPassed: subset.filter(row => row.direct.passed).length });
function comparison(arm) {
  return {
    averageSuccessfulLatencyMs: common.length ? common.reduce((sum, row) => sum + row[arm].latencyMs, 0) / common.length : null,
    totalModelCalls: cases.reduce((sum, row) => sum + row[arm].calls, 0),
    totalCostMicros: cases.every(row => row[arm].costMicros !== null) ? cases.reduce((sum, row) => sum + row[arm].costMicros, 0) : null,
  };
}
const report = {
  architectureRevision: revision, model: run.model, effort: run.effort, parallelCasePairs: run.parallel,
  categories: categories.map(label => ({ label, ...results(cases.filter(row => row.category === label)) })),
  overall: results(cases), bothPassed: common.length, julie: comparison('julie'), direct: comparison('direct'), cases,
};
assert.equal(report.overall.juliePassed, run.Julie);
assert.equal(report.overall.directPassed, run.direct);

const seconds = value => value === null ? 'Unavailable' : `${(value / 1000).toFixed(2)} s`;
const dollars = value => value === null ? 'Unavailable' : `$${(value / 1_000_000).toFixed(4)}`;
const startMarker = '<!-- benchmark-report:start -->';
const endMarker = '<!-- benchmark-report:end -->';
const readmeSection = [
  startMarker,
  `Measured at revision \`${revision.slice(0, 7)}\` with ${run.model} at ${run.effort} effort and ${run.parallel} concurrent case pairs. [Case-level results](docs/benchmark-results.json)`,
  '',
  '| Cases | Total | Julie Passed | Direct Luna Passed |',
  '| --- | ---: | ---: | ---: |',
  ...report.categories.map(row => `| ${row.label} | ${row.total} | ${row.juliePassed} | ${row.directPassed} |`),
  `| **All cases** | ${report.overall.total} | ${report.overall.juliePassed} | ${report.overall.directPassed} |`,
  '',
  '### Latency and Estimated Model Cost',
  '',
  `![Average latency per case across ${common.length} cases both passed. Direct Luna took ${seconds(report.direct.averageSuccessfulLatencyMs)} and Julie took ${seconds(report.julie.averageSuccessfulLatencyMs)}.](docs/benchmark-average-latency.png)`,
  '',
  `![Total estimated model cost across ${cases.length} attempts per setup. Direct Luna cost ${dollars(report.direct.totalCostMicros)} and Julie cost ${dollars(report.julie.totalCostMicros)}.](docs/benchmark-total-cost.png)`,
  '',
  `Julie made ${report.julie.totalModelCalls} model calls and Direct Luna made ${report.direct.totalModelCalls} across all attempts. Latency is the sum of measured turn times per case, averaged over cases both setups passed. Estimated model cost includes every attempted case. These figures come from the same run, including failures.`,
  endMarker,
].join('\n');

if (flags.includes('--write')) {
  assert.ok(run.fullSuite === true || (run.fullSuite === undefined && cases.length === 78), 'Use a complete benchmark to update the published comparison.');
  assert.equal(report.categories[1].total, followups.size, 'The run is missing follow-up cases.');
  assert.ok(composition.size && [...composition].every(id => cases.some(row => row.id === id)), 'The run is missing composition cases.');
  const readmePath = new URL('../README.md', import.meta.url);
  const readme = await readFile(readmePath, 'utf8');
  assert.ok(readme.includes(startMarker) && readme.includes(endMarker), 'README is missing the benchmark markers.');
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ ...(process.env.SPHERE_BROWSER_CHANNEL && { channel: process.env.SPHERE_BROWSER_CHANNEL }) });
  let latencyChart, costChart;
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 336 }, deviceScaleFactor: 1 });
    async function chart(title, subtitle, values, format) {
      const max = Math.max(...values.filter(value => value !== null), 1);
      const bars = values.map((value, index) => `<div class="row"><div class="label">${index === 0 ? 'Direct Luna' : 'Julie'}</div><div class="bar" style="width:${value === null ? 0 : 710 * value / max}px;background:${index === 0 ? '#65728b' : '#4640c5'}"></div><div class="value">${format(value)}</div></div>`).join('');
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        *{box-sizing:border-box} body{margin:0;font-family:Arial,sans-serif;color:#172135}
        main{height:336px;width:1200px;border:2px solid #d8e0ed;border-radius:24px;background:#f5f7fc;padding:32px 42px}
        h1{margin:0;font-size:42px;line-height:1.12;letter-spacing:-1px} p{margin:12px 0 29px;color:#52617b;font-size:26px;line-height:1.1}
        .row{display:flex;align-items:center;gap:22px;height:50px;margin-bottom:32px;font-size:30px;font-weight:600;white-space:nowrap}
        .label{width:194px;flex-shrink:0}.bar{height:50px;border-radius:8px;flex-shrink:0}.value{font-weight:700}
        </style></head><body><main><h1>${title}</h1><p>${subtitle}</p>${bars}</main></body></html>`);
      return page.screenshot({ omitBackground: true });
    }
    latencyChart = await chart('Average Latency per Case', `${common.length} cases both passed`,
      [report.direct.averageSuccessfulLatencyMs, report.julie.averageSuccessfulLatencyMs], seconds);
    costChart = await chart('Total Estimated Model Cost', `${cases.length} attempts per setup`,
      [report.direct.totalCostMicros, report.julie.totalCostMicros], dollars);
  } finally { await browser.close(); }
  await Promise.all([
    writeFile(new URL('../docs/benchmark-average-latency.png', import.meta.url), latencyChart),
    writeFile(new URL('../docs/benchmark-total-cost.png', import.meta.url), costChart),
    writeFile(new URL('../docs/benchmark-results.json', import.meta.url), JSON.stringify(report, null, 2) + '\n'),
    writeFile(readmePath, readme.replace(new RegExp(`${startMarker}[\\s\\S]*?${endMarker}`), () => readmeSection)),
  ]);
}
console.log(readmeSection);
