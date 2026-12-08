/** Predicates that read the database must be awaited; native Array predicates accept a Promise as truthy. */
export async function filterAsync<T>(values: readonly T[], predicate: (value:T,index:number,array:readonly T[]) => unknown): Promise<T[]> {
  const result:T[]=[];
  for(let i=0;i<values.length;i++) if(await predicate(values[i]!,i,values)) result.push(values[i]!);
  return result;
}
export async function someAsync<T>(values: readonly T[], predicate: (value:T,index:number,array:readonly T[]) => unknown): Promise<boolean> {
  for(let i=0;i<values.length;i++) if(await predicate(values[i]!,i,values)) return true;
  return false;
}
export async function everyAsync<T>(values: readonly T[], predicate: (value:T,index:number,array:readonly T[]) => unknown): Promise<boolean> {
  for(let i=0;i<values.length;i++) if(!await predicate(values[i]!,i,values)) return false;
  return true;
}
export async function findAsync<T>(values: readonly T[], predicate: (value:T,index:number,array:readonly T[]) => unknown): Promise<T|undefined> {
  for(let i=0;i<values.length;i++) if(await predicate(values[i]!,i,values)) return values[i];
  return undefined;
}
