import {join} from 'node:path';
import {createLabModels} from '../../../server/src/agent/models.ts';
import {loadConfig} from '../../../server/src/config.ts';

export function fixtureDeps(db,root){
  const config={
    ...loadConfig(), repoRoot:root, dbPath:join(root,'test.sqlite'), uploadDir:join(root,'uploads'),
    dataRoot:join(root,'datasets'), hfHome:join(root,'hf'), embedModelDir:join(root,'no-model'),
    deepseekApiKey:'synthetic-local-only', modelBaseUrl:'http://127.0.0.1:1',modelReasoner:'本地合成模型',
    codeRoots:[],rerankEnabled:false,ocrEnabled:false,cookieSecure:false,
  };
  const models=createLabModels();
  const disabled=async()=>{throw Error('本测试未配置模型调用');};
  models.completeSimple=disabled;
  models.streamSimple=()=>{throw Error('本测试未配置模型调用');};
  return {db,config,models};
}
