import {Link,useSearchParams} from 'react-router-dom';
import {useAuth} from '../auth.tsx';
import {KnowledgePage} from './KnowledgePage.tsx';
import {KnowledgeReviewPage} from './KnowledgeReviewPage.tsx';
import {PageTitle} from '../components/PageTitle.tsx';

export function KnowledgeStudio(){
  const {can}=useAuth();
  const [params]=useSearchParams();
  const focus=params.get('focus');
  const review=params.get('tab')==='conflicts' && can('knowledge.review');
  return <section className="knowledge-studio">
    <header className="kp-page-heading"><PageTitle icon="experience">方法与经验</PageTitle><Link className="btn" to="/library">返回资料库</Link></header>
    {can('knowledge.review')&&<nav className="kp-tabs" aria-label="经验记录"><Link className={!review?'active':''} to="/drafts">经验记录</Link><Link className={review?'active':''} to="/drafts?tab=conflicts">待核对</Link></nav>}
    {review?<KnowledgeReviewPage embedded key={focus} focus={focus}/>:<KnowledgePage embedded key={focus} focus={focus}/>}
  </section>;
}
