// Rebuild docs/data/combos/index.json from the day files on disk (no network). Used by combo.yml to settle a git
// conflict with the grader: index.json is derived, so it is regenerated instead of merged.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIndex } from './combo-daily.mjs';
import { isLive } from '../docs/js/combo-lib.js';

export async function rebuildIndex(dir, now = Date.now()) {
  const names = (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && isLive(f.slice(0, 10))).sort();
  const days = await Promise.all(names.map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))));
  return writeIndex(dir, days, now);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--dir');
  const idx = await rebuildIndex(i > 0 ? process.argv[i + 1] : fileURLToPath(new URL('../docs/data/combos', import.meta.url)));
  console.log(`index: ${idx.days.length} day(s)`);
}
