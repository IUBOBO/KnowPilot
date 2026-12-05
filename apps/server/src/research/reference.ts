import type { MemoryRow } from "./memory.ts";
/** Resolve only explicit labels or a unique topic object. Never pick an arbitrary paper for a pronoun. */
export function resolveResearchReference(
  question: string,
  memories: readonly MemoryRow[],
): { objectId: string | null; clarification: string | null } {
  const entries = memories.flatMap((memory) => {
    const body = JSON.parse(memory.body_json) as {
      text: string;
      aliases?: string[];
    };
    return memory.kind === "summary"
      ? (JSON.parse(body.text) as {
          id: string;
          kind: string;
          body: { text: string; aliases?: string[] };
        }[])
      : [{ id: memory.id, kind: memory.kind, body }];
  });
  const objects = [
    ...new Map(
      entries
        .filter((entry) => entry.kind === "object")
        .map((entry) => [entry.id, { id: entry.id, ...entry.body }]),
    ).values(),
  ];
  const matches = objects.filter((o) =>
    [o.text, ...(o.aliases ?? [])].some(
      (label) =>
        label.trim().length > 0 &&
        question.toLocaleLowerCase().includes(label.trim().toLocaleLowerCase()),
    ),
  );
  if (matches.length === 1)
    return { objectId: matches[0]!.id, clarification: null };
  const dependent =
    /(它(?:们)?|那篇|这篇|该论文|那个方法|前者|后者|the (?:paper|method)|that (?:paper|method))/iu.test(
      question,
    );
  if (
    matches.length > 1 &&
    /(比较|对比|分别|异同|versus|compare)/iu.test(question)
  )
    return { objectId: null, clarification: null };
  if (matches.length > 1 || (dependent && objects.length !== 1))
    return {
      objectId: null,
      clarification: objects.length
        ? "请明确要继续研究的对象：" +
          objects
            .map((o) => o.aliases?.[0] ?? o.text)
            .slice(0, 6)
            .join("；") +
          "。"
        : "当前主题还没有可靠的研究对象，请提供论文题目、资料或明确对象后继续。",
    };
  return { objectId: dependent ? objects[0]!.id : null, clarification: null };
}
