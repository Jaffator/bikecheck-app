import { Injectable } from '@nestjs/common';
import type { ChatStreamEvent, ChatTimelineEvent, EmitChatEvent } from './ai-chat.types';

// One owner's run in progress: the timeline so far, for a client that reattaches, and who is listening.
interface LiveRun {
  timeline: ChatTimelineEvent[];
  listeners: Set<EmitChatEvent>;
  finished: Promise<void>;
  finish: () => void;
}

// ---------- Runs in progress, one per owner ----------
// In memory: a single server instance is assumed (#424), and a restart fails the run anyway.
@Injectable()
export class ChatRunRegistry {
  private readonly runs = new Map<number, LiveRun>();

  isRunning(userId: number): boolean {
    return this.runs.has(userId);
  }

  // False when the owner already has a run; synchronous, so two questions cannot both start.
  start(userId: number, listener: EmitChatEvent): boolean {
    if (this.runs.has(userId)) return false;

    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    this.runs.set(userId, { timeline: [], listeners: new Set([listener]), finished, finish });
    return true;
  }

  // A timeline event goes to every listener still there; one whose line is gone (emit returned false) is dropped.
  emit(userId: number, event: ChatTimelineEvent): void {
    const run = this.runs.get(userId);
    if (run === undefined) return;

    run.timeline.push(event);
    for (const listener of run.listeners) {
      if (listener(event) === false) run.listeners.delete(listener);
    }
  }

  // The timeline so far, then the rest live until the run ends. Resolves at once with no run.
  async attach(userId: number, listener: EmitChatEvent): Promise<void> {
    const run = this.runs.get(userId);
    if (run === undefined) return;

    for (const event of run.timeline) listener(event);
    run.listeners.add(listener);
    await run.finished;
  }

  // The last event, and whether anyone read it: nobody did means the owner is not on /chat.
  end(userId: number, event: ChatStreamEvent): boolean {
    const run = this.runs.get(userId);
    if (run === undefined) return false;

    this.runs.delete(userId);
    let read = false;
    for (const listener of run.listeners) {
      if (listener(event) !== false) read = true;
    }
    run.finish();
    return read;
  }
}
