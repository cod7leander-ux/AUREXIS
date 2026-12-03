/**
 * Content validation CLI.
 * Usage: npm run validate
 * Exit code 1 when errors exist.
 */
import { loadAndValidate } from '../src/data/validate';

const report = loadAndValidate();

console.log('AUREXIS content validation\n');
console.log('Content stats:');
for (const [key, value] of Object.entries(report.stats)) {
  console.log(`  ${key.padEnd(14)} ${value}`);
}

if (report.warnings.length) {
  console.log(`\nWarnings (${report.warnings.length}):`);
  for (const w of report.warnings) console.log(`  ! ${w}`);
}

if (report.errors.length) {
  console.log(`\nErrors (${report.errors.length}):`);
  for (const e of report.errors) console.log(`  x ${e}`);
  process.exit(1);
}

console.log('\nNo errors.');
