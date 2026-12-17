import { CallbackHandler } from '@langfuse/langchain';
import { traceCallbacks, tracingOn } from './tracing';

describe('tracing', () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  it('is off without the Langfuse keys, so a run gets no handler', () => {
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;

    expect(tracingOn()).toBe(false);
    expect(traceCallbacks({ userId: 7, sessionId: 'thread' })).toEqual([]);
  });

  it('is off with only one of the keys', () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pk-lf-test';
    delete process.env.LANGFUSE_SECRET_KEY;

    expect(tracingOn()).toBe(false);
  });

  it('gives one Langfuse handler with both keys', () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pk-lf-test';
    process.env.LANGFUSE_SECRET_KEY = 'sk-lf-test';

    const callbacks = traceCallbacks({ userId: 7, sessionId: 'thread' });

    expect(callbacks).toHaveLength(1);
    expect(callbacks[0]).toBeInstanceOf(CallbackHandler);
  });
});
