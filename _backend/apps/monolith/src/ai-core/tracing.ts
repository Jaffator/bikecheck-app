import { CallbackHandler } from '@langfuse/langchain';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeSDK } from '@opentelemetry/sdk-node';

// Langfuse tracing (ADR 0055). Off without its keys, so tests and CI send nothing.
let sdk: NodeSDK | null = null;

export function tracingOn(): boolean {
  return Boolean(process.env.LANGFUSE_PUBLIC_KEY) && Boolean(process.env.LANGFUSE_SECRET_KEY);
}

// ---------- OpenTelemetry with the Langfuse exporter ----------
// Started once, before anything else loads; a second call is a no-op.
export function startTracing(): void {
  if (sdk !== null || !tracingOn()) return;
  sdk = new NodeSDK({ spanProcessors: [new LangfuseSpanProcessor()] });
  sdk.start();
}

// Sends what is still buffered; called when the app shuts down. Best effort: an unreachable
// Langfuse must not break the shutdown.
export async function shutdownTracing(): Promise<void> {
  try {
    await sdk?.shutdown();
  } catch (error) {
    console.warn(`Langfuse flush failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  sdk = null;
}

// ---------- The LangChain handler for one run ----------
// Passed in a run's callbacks, it traces the whole tree: graph, nodes, LLM calls, tools.
export function traceCallbacks(trace: { userId?: number; sessionId?: string } = {}): CallbackHandler[] {
  if (!tracingOn()) return [];

  return [
    new CallbackHandler({
      userId: trace.userId === undefined ? undefined : String(trace.userId),
      sessionId: trace.sessionId,
    }),
  ];
}
