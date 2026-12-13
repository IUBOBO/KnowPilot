/** Verification details remain in the run trace. Readers only need actionable notices. */
export function AskWarningNotice({ warnings }: { warnings: readonly string[] }) {
  const citation = warnings.some((w) =>
    w.includes('没有提供可核对的摘录') ||
    w.includes('摘录与原文不符') ||
    w.includes('不存在的证据') ||
    w.includes('没有任何可核对的引用'),
  );
  const claims = warnings.some((w) =>
    w.includes('条结论') &&
    (w.includes('依据不足') || w.includes('待核对') || w.includes('矛盾')),
  );
  if (!citation && !claims) return null;
  return (
    <div className="notice warn ask-warning-summary">
      <p className="notice-body">{citation ? '部分引用未能核对，请查阅原文。' : '部分结论尚待核对，请结合来源阅读。'}</p>
    </div>
  );
}
