import { describe, expect, it } from "vitest";
import type { PublicAssetDir } from "nitropack/types";
import { getPublicAssetRoutes } from "../../src/presets/vercel/utils";

const asset = (dir: Partial<PublicAssetDir>): PublicAssetDir =>
  ({ dir: "public", ...dir }) as PublicAssetDir;

const ONE_YEAR = "public, max-age=31536000, immutable";

describe("getPublicAssetRoutes", () => {
  it("returns no routes without public assets", () => {
    expect(getPublicAssetRoutes([], { baseURL: "/", routeRules: {} })).toEqual(
      []
    );
  });

  it("skips assets that fall through to the server", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: true })], {
        baseURL: "/",
        routeRules: {},
      })
    ).toEqual([]);
  });

  it.each(["/", "/base/"])("skips the root base (baseURL: %s)", (baseURL) => {
    expect(
      getPublicAssetRoutes(
        [
          asset({ baseURL: "/", fallthrough: false }),
          asset({ fallthrough: false }),
        ],
        { baseURL, routeRules: {} }
      )
    ).toEqual([]);
  });

  it("matches the base as a path prefix", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: {},
      })
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: ONE_YEAR }]);
    const src = new RegExp(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: {},
      })[0].src
    );
    expect(src.test("/build/a.js")).toBe(true);
    expect(src.test("/build")).toBe(false);
    expect(src.test("/buildings")).toBe(false);
  });

  it("prefixes sources with the app base URL", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/base/",
        routeRules: {},
      })
    ).toEqual([{ src: "^/base/build/(.*)$", cacheControl: ONE_YEAR }]);
  });

  it("escapes regular expression characters in the base", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/a.b+c", fallthrough: false })], {
        baseURL: "/",
        routeRules: {},
      })
    ).toEqual([{ src: String.raw`^/a\.b\+c/(.*)$`, cacheControl: ONE_YEAR }]);
  });

  it("uses the configured maxAge", () => {
    expect(
      getPublicAssetRoutes(
        [asset({ baseURL: "/build", fallthrough: false, maxAge: 3600 })],
        { baseURL: "/", routeRules: {} }
      )
    ).toEqual([
      { src: "^/build/(.*)$", cacheControl: "public, max-age=3600, immutable" },
    ]);
  });

  it("does not cache an explicit maxAge of 0", () => {
    expect(
      getPublicAssetRoutes(
        [asset({ baseURL: "/build", fallthrough: false, maxAge: 0 })],
        { baseURL: "/", routeRules: {} }
      )
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: undefined }]);
  });

  it("caches an unset maxAge for a year", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: {},
      })
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: ONE_YEAR }]);
  });

  it("leaves the header to an existing cache-control route rule", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: {
          "/build/**": { headers: { "cache-control": "no-cache" } },
        },
      })
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: undefined }]);
  });

  it("leaves the header to a cache-control route rule of any casing", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: {
          "/build/**": { headers: { "Cache-Control": "no-store" } },
        },
      })
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: undefined }]);
  });

  it("still caches when a route rule sets other headers", () => {
    expect(
      getPublicAssetRoutes([asset({ baseURL: "/build", fallthrough: false })], {
        baseURL: "/",
        routeRules: { "/build/**": { headers: { "x-test": "test" } } },
      })
    ).toEqual([{ src: "^/build/(.*)$", cacheControl: ONE_YEAR }]);
  });
});
