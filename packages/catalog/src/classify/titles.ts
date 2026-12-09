/**
 * #376: the title table in the repo, parsed once per process (a Lambda container, a test
 * file). About 89,000 titles in 2.8 MB of text; `data/titles/README.md` says where they come
 * from and under which licences.
 */
import { loadTitleTable, type TitleTable, type TitleTableData } from './table.js';
import data from './titles.generated.json' with { type: 'json' };

let table: TitleTable | undefined;

export function titleTable(): TitleTable {
  table ??= loadTitleTable(data as TitleTableData);
  return table;
}
