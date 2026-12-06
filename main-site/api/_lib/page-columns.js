// Reading a page row when some of its columns come from migrations that may
// not have been run yet. The read asks for every column; if Postgres says one
// is missing, it is tried again without the newest group, then the next, so
// a deploy that comes before its migration still loads every page.

import { missingSchema } from './link-cap.js';

// Page columns added by later migrations, oldest first.
const LATER_COLUMNS = [
  // 019: the cons a page picked, and whether ended ones show.
  'attending_furcons, show_attended',
  // 020: each row of cons as flags only.
  'cons_minimal_coming, cons_minimal_attended',
];

// run(columns) makes the query and returns its { data, error }.
export async function readPageColumns(baseColumns, run) {
  let count = LATER_COLUMNS.length;
  while (count > 0) {
    const result = await run([baseColumns, ...LATER_COLUMNS.slice(0, count)].join(', '));
    if (!missingSchema(result.error)) {
      return result;
    }
    count -= 1;
  }
  return run(baseColumns);
}
