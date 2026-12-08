import {useSearchParams} from 'react-router-dom';
import {KnowledgeWorkbench} from './KnowledgeWorkbench.tsx';
import {ChatHistory} from './ChatHistory.tsx';
export function SmartWorkspace(){const [params]=useSearchParams();return params.get('mode')==='history'?<ChatHistory/>:<KnowledgeWorkbench/>;}
