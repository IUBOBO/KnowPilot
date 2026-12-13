import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { createLabModels } from "../agent/models.ts";
export function mockResearchModels(
  options: {
    hang?: boolean;
    onCall?: (context: unknown) => void;
    beforePayload?: () => void | Promise<void>;
    delay?: number;
    toolCall?: (context: unknown) => Pick<Extract<AssistantMessage['content'][number], {type:'toolCall'}>, 'name' | 'arguments'>;
  } = {},
): MutableModels {
  const models = createLabModels();
  let sequence = 0;
  models.streamSimple = (model, context, streamOptions) => {
    const call = options.toolCall?.(context);
    const stream = createAssistantMessageEventStream();
    const message: AssistantMessage = {
      role: "assistant",
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        {
          type: "toolCall",
          id: "submit-" + ++sequence,
          name: call?.name ?? "submit_answer",
          arguments: call?.arguments ?? {
            answer: "仅执行路径检查，尚无足够证据。",
            quotes: [],
            evidence_gaps: ["缺少实测材料"],
            limits: ["fixture / no network"],
            confidence_notes: [],
            conflicts: [],
          },
        },
      ],
      usage: {
        input: 100,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 120,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      timestamp: Date.now(),
    };
    const finish = () => {
      stream.push({ type: "done", reason: "toolUse", message });
      stream.end();
    };
    queueMicrotask(() => {
      void (async () => {
        try {
          await options.beforePayload?.();
          await streamOptions?.onPayload?.(
            { model: model.id, messages: context.messages },
            model,
          );
          if (streamOptions?.signal?.aborted) return;
          options.onCall?.(context);
          if (!options.hang) {
            if (options.delay) setTimeout(finish, options.delay);
            else finish();
          }
        } catch (error) {
          stream.push({
            type: "error",
            reason: "error",
            error: {
              ...message,
              content: [],
              stopReason: "error",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            },
          });
          stream.end();
        }
      })();
    });
    streamOptions?.signal?.addEventListener(
      "abort",
      () => {
        const aborted = {
          ...message,
          content: [],
          stopReason: "aborted" as const,
        };
        stream.push({ type: "error", reason: "aborted", error: aborted });
        stream.end();
      },
      { once: true },
    );
    return stream;
  };
  return models;
}
