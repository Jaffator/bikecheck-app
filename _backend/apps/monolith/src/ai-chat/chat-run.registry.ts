import { Injectable } from '@nestjs/common';
import type { ChatStreamEvent, ChatTimelineEvent, EmitChatEvent } from './ai-chat.types';

// Where a run is, for the 409 that links to it; null until a new conversation is saved.
export interface RunningConversation {
  conversation_id: number | null;
  title: string | null;
}

// One owner's run in progress: the timeline so far, for a client that reattaches, and who is listening.
interface LiveRun {
  conversation: RunningConversation;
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

  // The conversation of the owner's run in progress; undefined with nothing running.
  running(userId: number): RunningConversation | undefined {
    return this.runs.get(userId)?.conversation;
  }

  // False when the owner already has a run; synchronous, so two questions cannot both start.
  start(userId: number, listener: EmitChatEvent): boolean {
    if (this.runs.has(userId)) return false;

    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    this.runs.set(userId, {
      conversation: { conversation_id: null, title: null },
      timeline: [],
      listeners: new Set([listener]),
      finished,
      finish,
    });
    return true;
  }

  // A timeline event goes to every listener still there; one whose line is gone (emit returned false) is dropped.
  emit(userId: number, event: ChatTimelineEvent): void {
    const run = this.runs.get(userId);
    if (run === undefined) return;

    if (event.type === 'conversation')
      run.conversation = { conversation_id: event.conversation_id, title: event.title };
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
