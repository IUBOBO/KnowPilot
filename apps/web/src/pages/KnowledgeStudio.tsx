import {PageTitle} from '../components/PageTitle.tsx';
import {Suspense,lazy} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {useAuth} from '../auth.tsx';
import {KnowledgeProposals} from './KnowledgeProposals.tsx';
const Experiences=lazy(()=>import('./KnowledgePage.tsx').then(m=>({default:m.KnowledgePage})));
const Conflicts=lazy(()=>import('./KnowledgeReviewPage.tsx').then(m=>({default:m.KnowledgeReviewPage})));
export function KnowledgeStudio(){
 const {can}=useAuth();const [params]=useSearchParams();const tab=params.get('tab')??'proposals';
 return <section className="knowledge-studio"><header className="kp-page-heading"><div><PageTitle icon="capture">草稿与审核</PageTitle><p>核对草稿与来源，处理冲突后发布到知识库。</p></div></header><nav className="kp-tabs" aria-label="草稿工作区"><Link className={tab==='proposals'?'active':''} to="/drafts">Wiki / FAQ 草稿</Link><Link className={tab==='experience'?'active':''} to="/drafts?tab=experience">经验与记录</Link>{can('knowledge.review')&&<Link className={tab==='conflicts'?'active':''} to="/drafts?tab=conflicts">冲突处理</Link>}</nav>
 <Suspense fallback={<p role="status">正在读取草稿…</p>}>{tab==='experience'?<Experiences embedded/>:tab==='conflicts'?(can('knowledge.review')?<Conflicts embedded/>:<p role="alert">只有知识审核者可处理冲突。</p>):<KnowledgeProposals embedded/>}</Suspense></section>;
}
