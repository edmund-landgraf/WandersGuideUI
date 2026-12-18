// Structured response for worker resource failures that the export handler can
// still catch (for example a JavaScript heap exhaustion RangeError). A worker the
// supervisor kills for memory is cancelled outside the handler, so that case
// still reaches clients as the router's opaque 500.
export const WORKER_RESOURCE_LIMIT = 'WORKER_RESOURCE_LIMIT';

const RESOURCE_PATTERNS = [
  /worker_resource_limit/i,
  /workerrequestcancell?ed/i,
  /memory limit/i,
  /out of memory/i,
  /heap out of memory/i,
  /allocation failed/i,
];

export function isWorkerResourceLimitError(error: unknown): boolean {
  if (!error) return false;
  const parts: string[] = [];
  if (typeof error === 'string') parts.push(error);
  else if (typeof error === 'object') {
    const e = error as { name?: unknown; message?: unknown; code?: unknown };
    for (const value of [e.name, e.message, e.code]) if (typeof value === 'string') parts.push(value);
  }
  const text = parts.join(' ');
  return RESOURCE_PATTERNS.some((pattern) => pattern.test(text));
}

export function workerResourceLimitResponse(headers: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify({
      status: 'error',
      message: 'Character export exceeded the worker memory limit.',
      code: WORKER_RESOURCE_LIMIT,
    }),
    { status: 546, headers: { ...headers, 'Content-Type': 'application/json' } },
  );
}
