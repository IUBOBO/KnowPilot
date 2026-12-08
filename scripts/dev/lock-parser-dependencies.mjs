import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const report=JSON.parse(await readFile('tmp/docling-resolve-cpu.json','utf8'));
const dependencies=(await Promise.all(report.install.map(async p=>{
 let sha256=p.download_info.archive_info.hashes?.sha256;
 if(!sha256){const metadata=await(await fetch(`https://pypi.org/pypi/${p.metadata.name}/${p.metadata.version}/json`)).json();const file=metadata.urls.find(f=>f.filename===decodeURIComponent(new URL(p.download_info.url).pathname.split('/').at(-1)));sha256=file?.digests.sha256;if(file)p.download_info.url=file.url;}
 if(!sha256||!p.download_info.url.endsWith('.whl'))throw Error('Every dependency must resolve to a hashed binary wheel');
 return {name:p.metadata.name,version:p.metadata.version,url:p.download_info.url,sha256,license:String(p.metadata.license_expression??p.metadata.license??'see wheel METADATA').slice(0,300)};
}))).sort((a,b)=>a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
await mkdir('services/document-parser',{recursive:true});
const lock='# Windows x64 / CPython 3.14.10 / CPU only. Generated from a verified pip report.\n'+dependencies.map(p=>`${p.name} @ ${p.url} --hash=sha256:${p.sha256}`).join('\n')+'\n';
await writeFile('services/document-parser/requirements.lock',lock);
await writeFile('services/document-parser/dependency-manifest.json',JSON.stringify({version:1,python:'3.14.10',platform:'win_amd64',cpuOnly:true,requirementsSha256:createHash('sha256').update(lock).digest('hex'),dependencies},null,2));
console.log(JSON.stringify({dependencies:dependencies.length,cpuTorch:dependencies.find(p=>p.name==='torch')?.version}));
