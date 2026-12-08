import { types, type PoolConfig } from 'pg';
import { Postgres } from './postgres.ts';

// Legacy domain IDs/timestamps use numbers. Refuse precision loss instead of silently rounding bigint.
types.setTypeParser(20, value => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError('PostgreSQL bigint exceeds safe JavaScript integer range');
  return number;
});
types.setTypeParser(1184, value => new Date(value).toISOString());

/** Convert positional placeholders only; SQL dialect changes belong in the owning repository. */
function compileStatement(sql: string): {query:string;names:string[]} {
  let out='', index=0, position=0;
  const names:string[]=[];
  while (position < sql.length) {
    const c=sql[position]!;
    if (c==="'" || c==='"') {
      const quote=c; out+=c; position++;
      while(position<sql.length) {
        const next=sql[position++]!; out+=next;
        if(next===quote) { if(sql[position]===quote) {out+=sql[position++];} else break; }
      }
    } else if (sql.startsWith('--',position)) {
      const end=sql.indexOf('\n',position); const until=end<0?sql.length:end;
      out+=sql.slice(position,until); position=until;
    } else if (sql.startsWith('/*',position)) {
      const end=sql.indexOf('*/',position+2); if(end<0) throw new Error('Unclosed SQL comment');
      out+=sql.slice(position,end+2); position=end+2;
    } else if(c==='?') { if(names.length)throw new Error('Mixed parameter styles'); out+=`$${++index}`; position++; }
    else if(c==='$'&&/[a-zA-Z_]/.test(sql[position+1]??'')) {
      const name=sql.slice(position).match(/^\$[a-zA-Z_]\w*/)![0];
      if(index&&!names.length)throw new Error('Mixed parameter styles');
      let existing=names.indexOf(name);
      if(existing<0){names.push(name);existing=names.length-1;index++;}
      out+=`$${existing+1}`;position+=name.length;
    }
    else {out+=c; position++;}
  }
  return {query:out,names};
}
export function postgresParameters(sql:string):string { return compileStatement(sql).query; }

export class PgDatabase {
  readonly dialect = 'postgres' as const;
  readonly postgres: Postgres;
  constructor(config: PoolConfig) { this.postgres=new Postgres(config); }
  get isTransaction(): boolean { return this.postgres.inTransaction(); }
  prepare(sql: string) {
    const {query,names}=compileStatement(sql);
    const bind=(params:unknown[])=>{
      if(!names.length)return params;
      const values=params[0];
      if(params.length!==1||!values||typeof values!=='object'||Array.isArray(values))throw new Error('Named SQL parameters require one binding object');
      return names.map(name=>{
        if(!Object.hasOwn(values,name))throw new Error('Missing named SQL parameter');
        return (values as Record<string,unknown>)[name];
      });
    };
    return {
      all: async (...params: unknown[]) => this.postgres.query(query,bind(params)),
      get: async (...params: unknown[]) => (await this.postgres.query(query,bind(params)))[0],
      run: async (...params: unknown[]) => this.postgres.transaction(async client => {
        const result=await client.query(query,bind(params));
        return { changes:result.rowCount??0, lastInsertRowid:0 };
      }),
    };
  }
  async exec(sql: string): Promise<void> {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) throw new Error('Use withWriteTransaction: pool transactions require a checked-out connection');
    await this.postgres.query(sql);
  }
  transaction<T>(operation: () => Promise<T>): Promise<T> { return this.postgres.transaction(operation, 'serializable'); }
  close(): Promise<void> { return this.postgres.close(); }
}
