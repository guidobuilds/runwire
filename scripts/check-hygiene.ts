import { trackedFiles } from './repo';

const files = trackedFiles('--ignored', '--cached', '--exclude-standard');

if (files.length > 0) {
  console.error('hygiene: tracked files match .gitignore; untrack them or stop ignoring them');
  for (const file of files) console.error(`  ${file}`);
  process.exit(1);
}
console.log('hygiene: no tracked file matches .gitignore');
