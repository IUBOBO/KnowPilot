import {Link} from 'react-router-dom';
import {MATERIAL_LABELS, type KnowledgeAnswer} from '@knowpilot/shared';
import {NavIcon} from '../../nav-icons.tsx';
import type {ReaderSelection} from './SourceReader.tsx';

export function LibraryCatalogAnswer({catalog, summary, onOpen}: {
  catalog: NonNullable<KnowledgeAnswer['catalog']>;
  summary: string;
  onOpen: (selection: ReaderSelection) => void;
}) {
  return <div className="library-catalog-answer">
    <p>{summary}</p>
    {catalog.items.length > 0 && <ul aria-label="资料清单">
      {catalog.items.map(item => {
        const ready = item.grounded && item.state === 'published';
        const status = item.state === 'withdrawn' ? '已撤回' : item.state === 'draft' ? '待确认' : '待索引';
        const row = <>
          <NavIcon name="docs"/>
          <span>{item.title}</span>
          <small>{ready ? (item.material && MATERIAL_LABELS[item.material]) || '文档' : status}</small>
        </>;
        return <li key={item.sourceId}>{ready
          ? <button type="button" aria-label={item.title} onClick={() => onOpen({sourceId:item.sourceId})}>{row}</button>
          : <Link aria-label={item.title} to={'/library?focus=' + encodeURIComponent(item.sourceId)}>{row}</Link>}
        </li>;
      })}
    </ul>}
    <Link className="link-btn" to="/library">查看资料库</Link>
  </div>;
}
