import { Readable } from "node:stream";

// Keep in sync with h3's `PayloadMethods` (PATCH, POST, PUT, DELETE) so that
// presets attach the body for every method `readRawBody`/`readBody` accepts.
const METHOD_WITH_BODY_RE = /post|put|patch|delete/i;

/**
 * Whether a request's method can carry a body, matching the methods h3 reads
 * the payload of. Misclassifying `DELETE` here made presets drop its body, so
 * h3 fell back to reading the (stubbed) request stream.
 */
export function requestHasBody(request: globalThis.Request): boolean {
  return METHOD_WITH_BODY_RE.test(request.method);
}

// `node-mock-http` (used by `localFetch` / `localCall`) builds a mock
// `IncomingMessage` whose readable side is a non-functional stub: it never
// emits `data`/`end`, reports `readableEnded = true` from the start and throws
// when iterated. When a buffered `body` is attached (by presets such as `bun`
// and `cloudflare`), expose it through a real `node:stream` Readable so that
// reading `event.node.req` as a stream behaves like it does on `node-server`.

// Request properties carried over from the mock to the readable request
const requestKeys = [
  "httpVersion",
  "httpVersionMajor",
  "httpVersionMinor",
  "complete",
  "aborted",
  "method",
  "url",
  "headers",
  "trailers",
  "socket",
  "connection",
  "body", // keeps h3 `readRawBody` fast path working
  "__unenv__", // platform context
] as const;

// Minimal shape of the `node-mock-http` request, kept structural so this helper
// works for both its mock and the real `node:http` `IncomingMessage`.
type MockRequest = Record<string, any> & {
  __unenv__?: unknown;
  body?: unknown;
  rawHeaders?: string[];
};

/**
 * Replace the `node-mock-http` request with a real `node:stream` Readable when
 * a buffered body is attached. Real requests (node presets, no `__unenv__`
 * marker) and requests without a body are returned unchanged.
 */
export function normalizeNodeRequest<T extends object>(req: T): T {
  const mockReq = req as MockRequest;
  if (!("__unenv__" in mockReq)) {
    return req;
  }
  const body = toNodeBuffer(mockReq.body);
  if (!body || body.byteLength === 0) {
    return req;
  }
  const readable = new Readable({
    read() {
      this.push(body);
      this.push(null);
    },
  });
  for (const key of requestKeys) {
    (readable as any)[key] = mockReq[key];
  }
  Object.defineProperty(readable, "rawHeaders", {
    get: () => mockReq.rawHeaders,
  });
  return readable as unknown as T;
}

function toNodeBuffer(body: unknown): Buffer | undefined {
  if (typeof body === "string") {
    return Buffer.from(body);
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
}
