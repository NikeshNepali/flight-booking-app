// Prints a Markdown coverage table for the GitHub Actions job summary.
// Reads the json-summary reports written by `npm run test:coverage`; prints a note if none exist.
import { existsSync, readFileSync } from 'node:fs';

const apps = ['backend', 'frontend'];
const rows = [];
for (const app of apps) {
  const file = `${app}/coverage/coverage-summary.json`;
  if (!existsSync(file)) continue;
  const { total } = JSON.parse(readFileSync(file, 'utf8'));
  const pct = (metric) => `${total[metric].pct.toFixed(2)}%`;
  rows.push(`| ${app} | ${pct('statements')} | ${pct('branches')} | ${pct('functions')} | ${pct('lines')} |`);
}

console.log('## Coverage\n');
if (rows.length === 0) {
  console.log('No coverage reports found (the `test:coverage` script is not on this branch yet).');
} else {
  console.log('| App | Statements | Branches | Functions | Lines |');
  console.log('|---|---|---|---|---|');
  console.log(rows.join('\n'));
  console.log('\nFull HTML reports are attached to this run as the `coverage-reports` artifact.');
}
