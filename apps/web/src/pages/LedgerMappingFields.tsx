import { LEDGER_IMPORT_TARGETS, LEDGER_TARGET_LABELS, type LedgerImportTarget,
  type LedgerWorkbookPreview, type LedgerSheetPreview } from '@knowpilot/shared';

export function MappingFields({preview, onChange}: {preview: LedgerWorkbookPreview; onChange: (next: LedgerWorkbookPreview) => void}) {
  function change(index: number, patch: Partial<LedgerSheetPreview>) {
    onChange({...preview, sheets: preview.sheets.map((sheet,i) => i === index ? {...sheet,...patch} : sheet)});
  }
  return <section style={{flexBasis:'100%', minWidth:0}} aria-label="工作表预检">
    {preview.sheets.map((s,i) => {
      const header = s.headerCandidates[s.headerRow - 1] ?? [];
      return <details key={s.sheetName} open={s.target !== null || undefined}>
        <summary>{s.sheetName} · {s.target ? LEDGER_TARGET_LABELS[s.target] : '跳过工作表'}</summary>
        <div className="form-row"><label className="field"><span>导入类型</span>
          <select value={s.target ?? ''} onChange={e => change(i,{target: (e.target.value || null) as LedgerImportTarget | null, fields:{}})}>
            <option value="">跳过工作表</option>{LEDGER_IMPORT_TARGETS.map(t => <option key={t} value={t}>{LEDGER_TARGET_LABELS[t]}</option>)}
          </select></label>
          {s.target && <label className="field"><span>表头所在行</span><select value={s.headerRow} onChange={e => change(i,{headerRow:Number(e.target.value),fields:{}})}>
            {s.headerCandidates.map((h,r) => <option key={r} value={r+1}>第 {r+1} 行 · {h.filter(Boolean).slice(0,3).join('、').slice(0,70)}</option>)}
          </select></label>}</div>
        {s.target && <div className="form-row">{preview.fields[s.target].map(f => <label className="field" key={f.key}><span>{f.label}{f.required && '（必填）'}</span>
          <select required={f.required} value={s.fields[f.key] ?? ''} onChange={e => {
            const fields = {...s.fields}; if (e.target.value) fields[f.key] = Number(e.target.value); else delete fields[f.key];
            change(i,{fields});
          }}><option value="">{f.required ? '请选择列' : '不导入'}</option>{header.map((text,k) =>
            <option key={k} value={k+1}>第 {k+1} 列 · {text.slice(0,60) || '未命名'}</option>)}</select></label>)}</div>}
      </details>;
    })}
  </section>;
}
