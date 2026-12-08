import {ActionMenu,UiIcon} from '../../components/ui/controls.tsx';
import {useToast} from '../../components/Toast.tsx';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NOTE_BODY_LIMIT, NOTE_TITLE_LIMIT, type AskResponse, type NoteRunInput, type ResearchNote } from '@knowpilot/shared';
import { isAnswerBlocks } from '@knowpilot/shared/answer-blocks';
import { apiPost, toApiError } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { qualifyNoteCitations, selectedNoteText } from '../notes/note-citations.ts';
import { DraftSourceAction } from '../knowledge/DraftSourceAction.tsx';
import { answerNoteSections } from './answer-note-sections.ts';

export interface NoteDraft {
  ownerId: string;
  body: string;
  run: NoteRunInput;
  citationIds: readonly string[];
}

function answerForNote({ answer }: AskResponse) {
  const citations = new Set(answer.citations.map(({ id }) => id));
  const items = isAnswerBlocks(answer.blocks) ? answer.blocks.items : [];
  const blocks = items.flatMap((block) => {
    if (block.kind === 'fallback') return [];
    if ('points' in block) {
      if (block.points.some((point) => !citations.has(point.evidenceId))) return [];
      return [[`${block.metric} · ${block.dataset} · ${block.setting} · ${block.protocol}`,
        ...block.points.map((point) => `[${point.evidenceId}] ${point.value} ${block.unit}`)].join('\n')];
    }
    if (block.evidenceIds.some((id) => !citations.has(id))) return [];
    const sources = block.evidenceIds.map((id) => '[' + id + ']').join(' ');
    return ['text' in block ? [block.text, sources].filter(Boolean).join('\n') : '关联证据 ' + sources];
  });
  const notes = answerNoteSections(answer).map(({ title, items }) =>
    ['### ' + title, ...items.map((item) => '- ' + item)].join('\n'));
  return [answer.answer, ...blocks, ...notes].join('\n\n');
}

export function AskNoteActions({ result, onSaved,onAppendToRecord }: { result: AskResponse; onSaved?: (note:ResearchNote)=>void;onAppendToRecord?:(draft:NoteDraft)=>void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toolbar = useRef<HTMLDivElement>(null);
  const menuOpen = useRef(false);
  const toast=useToast();
  const [saved,setSaved]=useState(false);
  useEffect(()=>{if(!saved)return;const timer=setTimeout(()=>setSaved(false),2000);return()=>clearTimeout(timer);},[saved]);
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof toApiError> | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const update = () => {
      if(menuOpen.current)return;
      const body = toolbar.current?.closest('article')?.querySelector('.ask-note-content');
      const range = window.getSelection();
      const inside = range?.rangeCount === 1 && range.anchorNode !== null && range.focusNode !== null &&
        body?.contains(range.anchorNode) && body.contains(range.focusNode);
      setSelection(inside ? selectedNoteText(range) : '');
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);

  function draft(mode: 'answer' | 'selection'): NoteDraft | undefined {
    if (user === null) return undefined;
    const body = mode === 'selection' ? selection : answerForNote(result);
    if (body.trim() === '' || body.length > NOTE_BODY_LIMIT) {
      setNotice('请选择一段正文保存，或缩短选段。');
      return undefined;
    }
    setNotice('');
    return { ownerId: user.id, body, run: { runId: result.runId, mode },
      citationIds: result.answer.citations.map(({ id }) => id) };
  }

  async function save(mode: 'answer' | 'selection') {
    const copy = draft(mode);
    if (copy === undefined || busy) return;
    const body = qualifyNoteCitations(copy.body, 1, copy.citationIds, copy.run.mode);
    if (body.length > NOTE_BODY_LIMIT) {
      setNotice('加上来源标记后超过笔记长度上限，请缩短选段。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const note = await apiPost<ResearchNote>('/api/v1/research-notes', {
        title: result.question.trim().slice(0, NOTE_TITLE_LIMIT) || '研究笔记',
        body, tags: [], runs: [copy.run],
      });
      setSaved(true);toast.ok('已保存到私人笔记');
      if(onSaved)onSaved(note);
      else void navigate('/knowledge/notes?note=' + encodeURIComponent(note.id));
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setBusy(false);
    }
  }

  function append() {
    const copy = draft(selection === '' ? 'answer' : 'selection');
    if (copy !== undefined) void navigate('/knowledge/notes', { state: { noteDraft: copy } });
  }

  return (
    <div ref={toolbar} className="ask-note-actions">
      <ActionMenu label={saved?'已保存':'保存笔记'} ariaLabel="保存笔记" trigger={<><UiIcon name={saved?'check':'save'}/>{saved?'已保存':'保存笔记'}</>} onOpenChange={open=>{menuOpen.current=open;}} items={[
       ...(onAppendToRecord?[{label:selection!==''?'选段加入研究记录':'加入当前研究记录',disabled:busy,onSelect:()=>{const copy=draft(selection!==''?'selection':'answer');if(copy)onAppendToRecord(copy);}}]:[]),
       {label:'保存完整回答',disabled:busy,onSelect:()=>void save('answer')},
       ...(selection!==''?[{label:'保存选段',disabled:busy,onSelect:()=>void save('selection')}]:[]),
       {label:'追加到已有笔记',disabled:busy,onSelect:append},
      ]}/>
      {selection!==''&&<DraftSourceAction disabled={busy} source={{kind:'ask',id:result.runId,excerpt:selection.replace(/\u0000(E\d+)\u0000/gu,'[$1]')}}/>}
      {notice && <p role="status">{notice}</p>}
      {error !== null && <ErrorNotice error={error} />}
    </div>
  );
}
