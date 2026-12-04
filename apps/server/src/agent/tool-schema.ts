/** Keep business tool schemas on the same TypeBox version as shared contracts. */
import { Type, type TLiteral, type TUnion } from 'typebox';
export { Type, type Static } from 'typebox';

export function StringEnum<const T extends readonly string[]>(values: T, options: Record<string, unknown> = {}): TUnion<[TLiteral<T[number]>, ...TLiteral<T[number]>[]]> {
  if (values.length === 0) throw new Error('A tool enum must have at least one value');
  return Type.Union([Type.Literal(values[0]!), ...values.slice(1).map(value => Type.Literal(value))], options);
}
