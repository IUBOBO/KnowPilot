import {Navigate,useLocation} from 'react-router-dom';
export function LegacyKnowledgeRoute({to,params:defaults={}}:{to:string;params?:Record<string,string>}){
 const location=useLocation(),query=new URLSearchParams(location.search);
 for(const [key,value]of Object.entries(defaults))query.set(key,value);
 return <Navigate replace to={{pathname:to,search:query.toString(),hash:location.hash}} state={location.state}/>;
}
