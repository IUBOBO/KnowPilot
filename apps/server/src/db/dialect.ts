import type { Db } from './index.ts';
import { PgDatabase } from './pg-database.ts';

/** A persisted migration cursor preserves ordering/bookmarks; it is not a PostgreSQL physical row address. */
export function cursorColumn(db: Db, alias?: string): string {
  if (alias && !/^[a-zA-Z_]\w*$/.test(alias)) throw new Error('Invalid internal SQL alias');
  return (alias ? alias+'.' : '') + (db instanceof PgDatabase ? 'legacy_cursor' : 'rowid');
}
export const scalarMax = (db:Db): 'GREATEST'|'MAX' => db instanceof PgDatabase ? 'GREATEST' : 'MAX';
export function actorPredicate(db:Db,column:string):string{
  if(!/^[a-z_]+(?:\.[a-z_]+)?$/.test(column))throw new Error('Invalid internal actor column');
  return db instanceof PgDatabase?`${column}=knowpilot.current_user_id()`:'1=1';
}
