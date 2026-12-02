import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { type IncomingMessage, fetchNodeRequestHandler } from "node-mock-http";
import {
  normalizeNodeRequest,
  requestHasBody,
} from "../../src/runtime/internal/node-request";

// Reads the request as a Node.js readable stream, the same way raw body
// pass-through (`fetch(url, { body: event.node.req })`) and h3's `readRawBody`
// stream fallback do.
async function readStream(req: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Reproduces the request that `localFetch` builds on non-Node presets:
// `node-mock-http` wraps the buffered body in a mock `IncomingMessage` whose
// readable side is a stub.
async function createMockRequest(
  init: { method?: string; body?: any; headers?: Record<string, string> } = {}
): Promise<IncomingMessage> {
  let request: IncomingMessage | undefined;
  await fetchNodeRequestHandler(
    async (req) => {
      request = req;
    },
    "/",
    init
  );
  return request!;
}

describe("normalizeNodeRequest", () => {
  it("exposes the buffered body through a readable `event.node.req` stream", async () => {
    const req = await createMockRequest({
      method: "POST",
      body: "hello-from-mock",
      headers: { "content-type": "text/plain" },
    });
    // The mock request is not a usable stream (this is what the bug reported).
    await expect(readStream(req)).rejects.toThrow(/not implemented/);

    const normalized = normalizeNodeRequest(req);
    await expect(readStream(normalized)).resolves.toBe("hello-from-mock");
  });

  it("reports readableEnded as false and preserves request properties", async () => {
    const req = await createMockRequest({
      method: "POST",
      body: "hello",
      headers: { "content-type": "text/plain" },
    });
    const normalized = normalizeNodeRequest(req);
    expect(normalized.readableEnded).toBe(false);
    // Body is kept so h3's `readRawBody` fast path keeps working.
    expect((normalized as any).body).toBe("hello");
    expect(normalized.method).toBe("POST");
    expect(normalized.headers).toBe(req.headers);
    expect(normalized.rawHeaders).toEqual(req.rawHeaders);
    expect((normalized as any).__unenv__).toBe((req as any).__unenv__);
  });

  it("returns the original request when there is no attached body", () => {
    const req = Object.assign(Readable.from([]) as any, {
      __unenv__: {},
      body: null,
      headers: {},
      method: "DELETE",
    }) as IncomingMessage;
    expect(normalizeNodeRequest(req)).toBe(req);
  });

  it("returns real (non-mock) requests unchanged", () => {
    const req = Readable.from([Buffer.from("x")]) as unknown as IncomingMessage;
    expect(normalizeNodeRequest(req)).toBe(req);
  });
});

describe("requestHasBody", () => {
  const makeRequest = (method: string) =>
    ({ method }) as unknown as globalThis.Request;

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "reports %s requests as carrying a body",
    (method) => {
      expect(requestHasBody(makeRequest(method))).toBe(true);
    }
  );

  it.each(["GET", "HEAD", "OPTIONS"])(
    "reports %s requests as not carrying a body",
    (method) => {
      expect(requestHasBody(makeRequest(method))).toBe(false);
    }
  );
});
