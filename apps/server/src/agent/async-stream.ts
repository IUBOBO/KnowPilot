import { createAssistantMessageEventStream, type Api, type AssistantMessage, type AssistantMessageEventStream, type Model } from '@earendil-works/pi-ai';

/** Preserve Pi's synchronous stream interface while awaiting host authorization before starting transport. */
export function authorizedStream(
  model: Pick<Model<Api>, 'id' | 'api' | 'provider'>,
  start: () => Promise<AssistantMessageEventStream>,
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  void (async () => {
    try {
      const upstream = await start();
      for await (const event of upstream) stream.push(event);
      stream.end(await upstream.result());
    } catch (error) {
      const message: AssistantMessage = {
        role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
        stopReason:'error',errorMessage:error instanceof Error?error.message:'模型请求前检查失败。',timestamp:Date.now(),
      };
      stream.push({type:'error',reason:'error',error:message});
    }
  })();
  return stream;
}
