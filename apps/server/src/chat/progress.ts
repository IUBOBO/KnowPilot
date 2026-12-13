import type {KnowledgeAnswer, QuickChatStreamEvent} from '@knowpilot/shared';

type Timing = NonNullable<KnowledgeAnswer['timing']>;
type Step = Timing['steps'][number];

export class QuickChatProgress {
  private readonly start = performance.now();
  private readonly startedAt = new Date().toISOString();
  private readonly steps: Step[] = [];
  private active: Omit<Step,'durationMs'> | undefined;
  private hasDraft = false;

  constructor(
    private readonly send?: (event: QuickChatStreamEvent) => void,
    private readonly signal?: AbortSignal,
  ) {}

  private elapsed() { return Math.round(performance.now() - this.start); }

  private closeStep(atMs: number) {
    if (!this.active) return;
    const step = {...this.active, durationMs:atMs - this.active.atMs};
    this.steps.push(step);
    this.send?.({type:'status', ...step});
    this.active = undefined;
  }

  stage(stepId: string, message: string) {
    this.signal?.throwIfAborted();
    const atMs = this.elapsed();
    this.closeStep(atMs);
    this.active = {stepId, message, atMs};
    this.send?.({type:'status', ...this.active});
  }

  paragraph(text: string) {
    this.signal?.throwIfAborted();
    if (!text) return;
    this.send?.({type:'draft_delta', delta:(this.hasDraft ? '\n' : '') + text});
    this.hasDraft = true;
  }

  finish(text: string): Timing {
    this.signal?.throwIfAborted();
    if (!this.hasDraft) this.paragraph(text);
    const durationMs = this.elapsed();
    this.closeStep(durationMs);
    return {startedAt:this.startedAt, durationMs, steps:this.steps};
  }
}
