import { AppError } from "@knowpilot/shared";
import type { Api, Model } from '@earendil-works/pi-ai';
import { authorizedStream } from './async-stream.ts';

/** Conservative UTF-8 byte estimate: a guard, never reported as provider usage. */
export function estimateRequestTokens(context: unknown): number {
  return Buffer.byteLength(JSON.stringify(context), "utf8") + 256;
}
export interface RequestAllowance {
  spent: number;
  reserved?: number;
  maxTokens: number;
  outputReserve: number;
  elapsedMs?: number;
  maxWallMs?: number;
  signal?: AbortSignal;
}
export function assertRequestFits(
  context: unknown,
  allowance: RequestAllowance,
): number {
  if (allowance.signal?.aborted)
    throw new AppError(
      "upstream_unavailable",
      "请求已取消，不再发送模型请求。",
    );
  if (
    allowance.maxWallMs !== undefined &&
    (allowance.elapsedMs ?? 0) >= allowance.maxWallMs
  )
    throw new AppError("upstream_unavailable", "本次任务时间预算已用完。");
  const estimated = estimateRequestTokens(context) + allowance.outputReserve;
  if (
    ![
      allowance.spent,
      allowance.reserved ?? 0,
      allowance.maxTokens,
      allowance.outputReserve,
    ].every((n) => Number.isFinite(n) && n >= 0) ||
    allowance.spent + (allowance.reserved ?? 0) + estimated >
      allowance.maxTokens
  )
    throw new AppError(
      "upstream_unavailable",
      "剩余 Token 预算不足以发送完整上下文并预留输出，已停止请求。",
    );
  return estimated;
}

/** Keep the last transport boundary common to generation, rewrite, repair and review. */
export function withRequestPreflight<T extends object>(
  models: T,
  allowance: () => RequestAllowance,
  authorize: () => void | Promise<void> = () => {},
  onBlocked: (error: unknown) => void = () => {},
): T {
  return new Proxy(models, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      if (
        !["stream", "streamSimple", "complete", "completeSimple"].includes(
          String(key),
        )
      )
        return value.bind(target);
      return (
        model: Model<Api>,
        context: unknown,
        options?: {
          maxTokens?: number;
          signal?: AbortSignal;
          onPayload?: (
            payload: unknown,
            model: unknown,
          ) => unknown | Promise<unknown>;
        },
      ) => {
        const controller = new AbortController();
        const start = async () => {
        await authorize();
        try {
          assertRequestFits(context, {
            ...allowance(),
            outputReserve:
              options?.maxTokens ??
              model.maxTokens ??
              allowance().outputReserve,
          });
        } catch (error) {
          onBlocked(error);
          throw error;
        }
        return value.call(target, model, context, {
          ...options,
          signal: options?.signal ? AbortSignal.any([options.signal,controller.signal]) : controller.signal,
          onPayload: async (payload: unknown, requestModel: unknown) => {
            const transformed = await options?.onPayload?.(
              payload,
              requestModel,
            );
            try {
              await authorize();
              assertRequestFits(context, {
                ...allowance(),
                outputReserve:
                  options?.maxTokens ??
                  model.maxTokens ??
                  allowance().outputReserve,
              });
            } catch (error) {
              controller.abort(error);
              onBlocked(error);
              throw error;
            }
            return transformed;
          },
        });
        };
        return String(key).startsWith('stream') ? authorizedStream(model, start) : start();
      };
    },
  });
}
