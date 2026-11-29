import { describe, expect, it } from "vitest";
import type { NitroOptions } from "nitropack/types";
import { resolvePublicAssetsRouteRules } from "../../src/core/config/resolvers/assets";

function resolve(
  publicAssets: NitroOptions["publicAssets"],
  routeRules: NitroOptions["routeRules"] = {}
) {
  resolvePublicAssetsRouteRules({ publicAssets, routeRules });
  return { publicAssets, routeRules };
}

describe("resolvePublicAssetsRouteRules", () => {
  it("keeps an unset maxAge unset", () => {
    const { publicAssets, routeRules } = resolve([
      { baseURL: "/build", dir: "public/build" },
    ]);
    expect(publicAssets[0].maxAge).toBeUndefined();
    expect(routeRules["/build/**"]).toBeUndefined();
  });

  it("keeps an explicit maxAge of 0", () => {
    const { publicAssets, routeRules } = resolve([
      { baseURL: "/build", dir: "public/build", maxAge: 0 },
    ]);
    expect(publicAssets[0].maxAge).toBe(0);
    expect(routeRules["/build/**"]).toBeUndefined();
  });

  it("infers a cache-control route rule from a positive maxAge", () => {
    const { publicAssets, routeRules } = resolve([
      { baseURL: "/build", dir: "public/build", maxAge: 3600 },
    ]);
    expect(publicAssets[0].maxAge).toBe(3600);
    expect(routeRules["/build/**"]).toMatchObject({
      headers: { "cache-control": "public, max-age=3600, immutable" },
    });
  });

  it("infers maxAge from a cache route rule", () => {
    const { publicAssets } = resolve(
      [{ baseURL: "/build", dir: "public/build" }],
      { "/build/**": { cache: { maxAge: 60 } } }
    );
    expect(publicAssets[0].maxAge).toBe(60);
  });
});
