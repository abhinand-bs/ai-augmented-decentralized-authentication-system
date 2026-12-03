// System Usability Scale scoring and the paired analysis for the BlockAuth vs password-login study.
//   node bench/sus.mjs analyse [csv]   (default bench/usability_responses.csv) -> raw_usability_status.json
// SUS (Brooke 1996): odd items contribute (answer - 1), even items (5 - answer); sum x 2.5 gives 0..100.
// A SUS score is not a percentage of satisfied users.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_DIR, writeJson } from './lib.mjs';

export const SUS_ITEMS = [
  'I think that I would like to use this system frequently.',
  'I found the system unnecessarily complex.',
  'I thought the system was easy to use.',
  'I think that I would need the support of a technical person to be able to use this system.',
  'I found the various functions in this system were well integrated.',
  'I thought there was too much inconsistency in this system.',
  'I would imagine that most people would learn to use this system very quickly.',
  'I found the system very cumbersome to use.',
  'I felt very confident using the system.',
  'I needed to learn a lot of things before I could get going with this system.',
];

export function susScore(answers) {
  if (!Array.isArray(answers) || answers.length !== 10) throw new Error('SUS needs exactly 10 answers');
  let sum = 0;
  answers.forEach((a, i) => {
    if (!Number.isInteger(a) || a < 1 || a > 5) throw new Error(`item ${i + 1}: answer must be an integer 1-5, got ${a}`);
    sum += i % 2 === 0 ? a - 1 : 5 - a;
  });
  return sum * 2.5;
}

// Two-sided 97.5 % quantiles of Student's t, df 1..30 (standard tables).
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];

export function describe(xs) {
  const n = xs.length;
  if (n === 0) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  if (n < 2) return { n, mean, median, sd: null, ci95: null, min: s[0], max: s[n - 1] };
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
  const half = (n - 1 <= 30 ? T975[n - 2] : 1.96) * sd / Math.sqrt(n);
  return { n, mean, median, sd, ci95: [mean - half, mean + half], min: s[0], max: s[n - 1] };
}

/**
 * Exact two-sided Wilcoxon signed-rank test for paired samples a, b (a - b). Zero differences are dropped;
 * tied |differences| get average ranks; the p-value enumerates all 2^n sign assignments of those ranks.
 */
export function wilcoxonSignedRank(a, b) {
  if (a.length !== b.length) throw new Error('paired samples must have the same length');
  const d = a.map((x, i) => x - b[i]).filter((x) => x !== 0);
  const n = d.length;
  if (n === 0) return { n: 0, wPlus: 0, wMinus: 0, p: 1 };
  if (n > 20) throw new Error('exact enumeration is limited to 20 non-zero pairs');
  const order = d.map((x, i) => [Math.abs(x), i]).sort((p, q) => p[0] - q[0]);
  const ranks = new Array(n);
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) ranks[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const wPlus = d.reduce((s, x, i) => s + (x > 0 ? ranks[i] : 0), 0);
  const total = (n * (n + 1)) / 2;
  const wMinus = total - wPlus;
  const observed = Math.min(wPlus, wMinus);
  let extreme = 0;
  for (let mask = 0; mask < 2 ** n; mask++) {
    let w = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) w += ranks[i];
    if (Math.min(w, total - w) <= observed + 1e-9) extreme++;
  }
  return { n, wPlus, wMinus, p: Math.min(1, extreme / 2 ** n) };
}

// ------------------------------------------------------------------ study data
export const CONDITIONS = { ba: 'BlockAuth (wallet)', pw: 'Password login' };
export const TASKS = ['register', 'signin', 'signout', 'revoke'];
export const CSV_COLUMNS = ['participant_id', 'order', 'session_date',
  ...['ba', 'pw'].flatMap((c) => [...TASKS.flatMap((t) => [`${c}_${t}_done`, `${c}_${t}_seconds`]), `${c}_errors`, `${c}_assists`,
    ...Array.from({ length: 10 }, (_, i) => `${c}_sus${i + 1}`)])];

export function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = lines[0].split(',').map((h) => h.trim());
  if (header.join(',') !== CSV_COLUMNS.join(',')) throw new Error('CSV header does not match the template');
  return lines.slice(1).map((l, i) => {
    const cells = l.split(',').map((c) => c.trim());
    if (cells.length !== header.length) throw new Error(`row ${i + 2}: ${cells.length} cells, expected ${header.length}`);
    return Object.fromEntries(header.map((h, k) => [h, cells[k]]));
  });
}

/** Returns the problems of one row; an empty list means the row is complete and valid. */
export function validateRow(r) {
  const problems = [];
  if (!/^P\d{2}$/.test(r.participant_id)) problems.push('participant_id must look like P01 (no names)');
  if (!['BA-PW', 'PW-BA'].includes(r.order)) problems.push('order must be BA-PW or PW-BA');
  for (const c of ['ba', 'pw']) {
    for (const t of TASKS) {
      if (!['0', '1'].includes(r[`${c}_${t}_done`])) problems.push(`${c}_${t}_done must be 0 or 1`);
      if (!(Number(r[`${c}_${t}_seconds`]) >= 0) || r[`${c}_${t}_seconds`] === '') problems.push(`${c}_${t}_seconds must be a number >= 0`);
    }
    for (const k of ['errors', 'assists']) if (!/^\d+$/.test(r[`${c}_${k}`] ?? '')) problems.push(`${c}_${k} must be a whole number`);
    for (let i = 1; i <= 10; i++) if (!/^[1-5]$/.test(r[`${c}_sus${i}`] ?? '')) problems.push(`${c}_sus${i} must be 1-5`);
  }
  return problems;
}

export function analyse(rows) {
  const ids = new Set();
  const checked = rows.map((r) => {
    const problems = validateRow(r);
    if (ids.has(r.participant_id)) problems.push('duplicate participant_id');
    ids.add(r.participant_id);
    return { id: r.participant_id, problems };
  });
  const valid = rows.filter((_, i) => checked[i].problems.length === 0);
  const out = { rowsInFile: rows.length, validParticipants: valid.length, invalidRows: checked.filter((c) => c.problems.length), minimumForResults: 10 };
  if (valid.length < 10) return { ...out, status: `PENDING HUMAN DATA: ${valid.length} of at least 10 participants`, results: null };
  const sus = (r, c) => susScore(Array.from({ length: 10 }, (_, i) => Number(r[`${c}_sus${i + 1}`])));
  const ba = valid.map((r) => sus(r, 'ba'));
  const pw = valid.map((r) => sus(r, 'pw'));
  const tasks = Object.fromEntries(['ba', 'pw'].map((c) => [c, Object.fromEntries(TASKS.map((t) => [t, {
    completion: valid.filter((r) => r[`${c}_${t}_done`] === '1').length / valid.length,
    seconds: describe(valid.map((r) => Number(r[`${c}_${t}_seconds`]))),
  }]))]));
  return {
    ...out, status: 'COMPLETE',
    order: { 'BA-PW': valid.filter((r) => r.order === 'BA-PW').length, 'PW-BA': valid.filter((r) => r.order === 'PW-BA').length },
    results: {
      individual: valid.map((r, i) => ({ id: r.participant_id, order: r.order, ba: ba[i], pw: pw[i] })),
      ba: describe(ba), pw: describe(pw), difference: describe(ba.map((x, i) => x - pw[i])),
      wilcoxon: wilcoxonSignedRank(ba, pw), tasks,
      errors: { ba: describe(valid.map((r) => Number(r.ba_errors))), pw: describe(valid.map((r) => Number(r.pw_errors))) },
      assists: { ba: describe(valid.map((r) => Number(r.ba_assists))), pw: describe(valid.map((r) => Number(r.pw_assists))) },
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'analyse') {
  const csv = process.argv[3] || path.join(BENCH_DIR, 'usability_responses.csv');
  const result = { analysedAt: new Date().toISOString(), source: path.relative(BENCH_DIR, csv), ...analyse(parseCsv(fs.readFileSync(csv, 'utf8'))) };
  console.log(writeJson('raw_usability_status.json', result));
  console.log(result.status);
}
