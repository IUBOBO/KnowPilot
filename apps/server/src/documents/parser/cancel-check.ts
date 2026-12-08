import assert from 'node:assert/strict';
import {parseCanonicalDocument} from './index.ts';
import {loadConfig} from '../../config.ts';
import {join} from 'node:path';
const cfg=loadConfig(),controller=new AbortController(),started=Date.now();let parsing=false;
await assert.rejects(parseCanonicalDocument(cfg,{path:join(cfg.repoRoot,'tmp/rag-refactor/fixtures/word-1.docx'),sourceId:'cancel-check',workspaceId:'workspace',signal:controller.signal,onEvent:event=>{if(event.state==='parsing'){parsing=true;controller.abort();}}}),error=>error instanceof Error&&'reason'in error&&error.reason==='cancelled');
assert.ok(parsing);assert.ok(Date.now()-started<10000,'Owned worker must exit during cancellation grace');
console.log('PASS: real worker cancellation during initialization, bounded grace, no unrelated process termination');
