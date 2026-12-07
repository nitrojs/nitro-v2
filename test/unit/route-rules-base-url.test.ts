import { defineEventHandler } from "h3";
import { describe, expect, it, vi } from "vitest";
import { normalizeRouteRules } from "../../src/core/config/resolvers/route-rules";

// `/**` redirect and proxy rules must work with an `app.baseURL`: the rule key
// (and so its strip base) has no base, but the request path does.
// https://github.com/nitrojs/nitro-v2/issues/2

const { runtimeConfig } = vi.hoisted(() => ({
  runtimeConfig: {
    app: { baseURL: "/base/" },
    nitro: { routeRules: {} as Record<string, unknown> },
  },
}));

vi.mock("../../src/runtime/internal/config", () => ({
  useRuntimeConfig: () => runtimeConfig,
}));

vi.mock("../../src/runtime/internal/storage", () => ({
  useStorage: () => ({}),
}));

vi.mock("#nitro-internal-virtual/error-handler", () => ({
  default: (error: any, event: any) => {
    event.node.res.statusCode = error.statusCode || 500;
    event.node.res.end(String(error.message));
  },
}));

vi.mock("#nitro-internal-virtual/plugins", () => ({ plugins: [] }));

vi.mock("#nitro-internal-virtual/server-handlers", () => ({
  handlers: [
    {
      route: "/**",
      handler: defineEventHandler((event) => `path:${event.path}`),
    },
  ],
}));

describe("route rules with app.baseURL", async () => {
  runtimeConfig.nitro.routeRules = normalizeRouteRules({
    routeRules: {
      "/old/**": { redirect: "/new/**" },
      "/legacy/**": { redirect: "https://example.com/**" },
      "/proxy/**": { proxy: "/base/echo/**" },
    },
  });
  vi.resetModules();
  const { nitroApp } = await import("../../src/runtime/internal/app");
  const call = (url: string) =>
    nitroApp.localCall({ url, method: "GET", headers: {} });

  it.each([
    ["/base/old/x", "/new/x"],
    ["/base/old/x/y?a=1", "/new/x/y?a=1"],
    ["/base/old", "/new"],
    ["/base/legacy/x", "https://example.com/x"],
  ])("redirects %s to %s", async (url, location) => {
    const res = await call(url);
    expect(res.status).toBe(307);
    expect(res.headers.location).toBe(location);
  });

  it("still rejects paths escaping the rule scope", async () => {
    const res = await call("/base/old/..%2fsecret");
    expect(res.status).toBe(400);
  });

  it("proxies within the rule scope", async () => {
    const res = await call("/base/proxy/x?a=1");
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body as Uint8Array).toString()).toBe(
      "path:/echo/x?a=1"
    );
  });
});
