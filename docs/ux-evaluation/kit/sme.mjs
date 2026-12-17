import { readFileSync, writeFileSync } from 'node:fs';

import { launchWeights, score } from './score.mjs';

const cols = [
  'total',
  'clarity',
  'privacy',
  'value',
  'trust',
  'motivation',
  'pay',
  'desktop',
  'mobile',
];
const labels = [
  'Experience',
  'Clarity',
  'Understanding',
  'First value',
  'Trust',
  'Register',
  'Buy or refer',
  'Desktop',
  'Mobile',
];
const pct = (n) => Number((n + 1e-9).toFixed(1)).toFixed(1);
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const runs = [];
const n = Number(process.argv[2] ?? 5);
if (!Number.isInteger(n) || n < 0 || n > 5) throw Error('Use a round from 0 to 5');
for (let i = 0; i <= n; i++) {
  const [meta, ...records] = read('../runs/sme-01/round-' + i + '.jsonl')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const people = records.filter((p) => p.id),
    design = records.filter((p) => p.lens);
  for (const p of people) {
    if (i) {
      const before = runs[0].rows.find((x) => p.id === x.id);
      for (const k of ['role', 'name', 'description', 'task'])
        if (before?.[k] !== p[k]) throw Error('Profile changed ' + p.id);
    }
    p.trail = p.trail.filter((_, j) => !meta.faults[p.id]?.includes(j));
  }
  const r = score({ people, design }, meta.audit, 'sme');
  const above = r.groups.filter(
    (g) => i && g.total > runs[0].groups.find((b) => g.code === b.code).max,
  );
  const floors = r.groups.filter((g) => Math.min(g.trust, g.motivation, g.pay) >= 65);
  runs.push({
    ...r,
    meta,
    above: above.map((g) => g.code),
    floors: floors.map((g) => g.code),
  });
}
const best = runs
  .map((_, i) => i)
  .filter((i) => !runs[i].meta.reject)
  .sort(
    (a, b) =>
      runs[b].above.length - runs[a].above.length ||
      runs[b].floors.length - runs[a].floors.length ||
      runs[b].launch.total - runs[a].launch.total,
  )[0];
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows]
    .map((row) => '| ' + row.join(' | ') + ' |')
    .join('\n');
const fmt = (r) => cols.map((k) => pct(r[k]));
const details = (r) => [r.answers.full || 0, r.rapid, r.exits];
const out = [
  '# SME launch scores',
  '',
  'Percentages are ratings. Counts are unweighted. The original column uses the original 35 in this run. Equal uses all 50. The other ratings in this table use launch weights. Clear lists profiles whose mean beat their baseline maximum. Floor counts groups meeting all three decision targets.',
  '',
  table(
    [
      'Round',
      ...labels,
      'Equal',
      'Original',
      'Full',
      'Rapid',
      'Stops',
      'Clear',
      'Floor',
    ],
    runs.map((r, i) => [
      i,
      ...fmt(r.launch),
      pct(r.all.total),
      pct(r.original.total),
      ...details(r.all),
      r.above.join(' ') || 'None',
      r.floors.length,
    ]),
  ),
  '',
  'Selected round ' + best + '.',
  '',
  '## Decision counts',
  '',
  table(
    [
      'Round',
      'Register yes',
      'Maybe',
      'No',
      'Buy yes',
      'Maybe',
      'No',
      'Refer',
      'Panel desktop',
      'Panel mobile',
    ],
    runs.map(({ all: a, design }, i) => [
      i,
      ...['yes', 'maybe', 'no'].map((k) => a.register[k] || 0),
      ...['yes', 'maybe', 'no', 'refer'].map((k) => a.buy[k] || 0),
      ...design.map(pct),
    ]),
  ),
];
for (const [code, weight] of Object.entries(launchWeights)) {
  const groups = runs.map((r) => r.groups.find((g) => g.code === code));
  out.push(
    '',
    '## ' + code + ' · ' + groups[0].role + ' (' + weight + '%)',
    '',
    table(
      ['Round', 'Min', 'Median', 'Max', ...labels, 'Full', 'Rapid', 'Stops', 'Clear'],
      groups.map((g, i) => [
        i,
        ...[g.min, g.median, g.max].map(pct),
        ...fmt(g),
        ...details(g),
        runs[i].above.includes(code) ? 'Yes' : 'No',
      ]),
    ),
  );
}
out.push(
  '',
  '## Individual outcomes',
  '',
  'Each cell shows experience, answer and any decision to stop. Rapid answers are complete.',
  '',
  table(
    ['ID', ...runs.map((_, i) => 'R' + i)],
    runs[0].rows.map((p) => [
      p.id,
      ...runs.map((r) => {
        const q = r.rows.find((x) => x.id === p.id);
        return (
          pct(q.total) +
          ' ' +
          (q.rapid ? 'rapid' : q.outcome) +
          (q.found.exit === 'continue' ? '' : ' (stop)')
        );
      }),
    ]),
  ),
);
console.log(out.join('\n'));

if (process.argv[3]) {
  const template = read('./iterations.html');
  const data = JSON.stringify({ runs, best, launchWeights }).replaceAll('<', '\\u003c');
  writeFileSync(
    process.argv[3],
    template.replace('/* DATA */', () => data),
  );
}
