import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { resolveModulePath } from "exsolve";
import { join, normalize } from "pathe";
import { describe, expect, it, vi } from "vitest";
import {
  applyProductionCondition,
  externals,
  findPackageParents,
  normalizeMatcher,
} from "../../src/rollup/plugins/externals";

vi.mock("node:url", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:url")>();
  return {
    ...mod,
    fileURLToPath: (url: string | URL) =>
      mod.fileURLToPath(url).replaceAll("/", "\\"),
  };
});

describe("externals:resolveId", () => {
  it("externalizes absolute package entries with windows separators", async () => {
    const plugin = externals({
      outDir: "",
      moduleDirectories: [],
      exportConditions: ["node", "import", "default"],
    });
    const entry = resolveModulePath("defu", { from: import.meta.url });
    const result = await (plugin.resolveId as any).call(
      { resolve: () => null },
      entry,
      fileURLToPath(import.meta.url),
      {}
    );
    expect(result).toEqual({ id: "defu", external: true });
  });

  const resolveFixtureEntry = (path: string) => {
    const plugin = externals({
      outDir: "",
      moduleDirectories: [
        normalize(
          fileURLToPath(new URL("../fixture/node_modules/", import.meta.url))
        ),
      ],
      exportConditions: ["production", "node", "import", "default"],
    });
    const entry = fileURLToPath(
      new URL(`../fixture/node_modules/${path}`, import.meta.url)
    );
    return (plugin.resolveId as any).call(
      { resolve: () => null },
      entry,
      fileURLToPath(import.meta.url),
      {}
    );
  };

  it("externalizes traced root export without trailing slash", async () => {
    const result = await resolveFixtureEntry(
      "@fixture/nitro-root-export/index.mjs"
    );
    expect(result).toEqual({
      id: "@fixture/nitro-root-export",
      external: true,
    });
  });

  it.each([
    // "." is only exported under the `require` condition
    "@fixture/nitro-root-export-cjs/index.cjs",
    // Nested copy: the bare name resolves to another version
    "@fixture/nitro-dep-a/node_modules/@fixture/nitro-root-export/index.mjs",
  ])("does not externalize root export as bare name (%s)", async (path) => {
    expect(await resolveFixtureEntry(path)).toBeNull();
  });
});

describe("externals:normalizeMatcher", () => {
  it("matches string patterns against posix ids", () => {
    const matcher = normalizeMatcher("nuxt/dist");
    expect(
      matcher("/project/node_modules/nuxt/dist/runtime/server/index.js")
    ).toBe(true);
    expect(matcher("/project/node_modules/nuxt/index.js")).toBe(false);
  });

  it("matches string patterns against windows ids", () => {
    const matcher = normalizeMatcher("nuxt/dist");
    expect(
      matcher(
        "D:\\project\\node_modules\\nuxt\\dist\\runtime\\server\\index.js"
      )
    ).toBe(true);
    expect(matcher("D:\\project\\node_modules\\nuxt\\index.js")).toBe(false);
  });

  it("matches absolute string patterns against windows ids", () => {
    const matcher = normalizeMatcher("D:\\project\\node_modules");
    expect(matcher("D:\\project\\node_modules\\vue\\index.js")).toBe(true);
    expect(matcher("D:\\other\\node_modules\\vue\\index.js")).toBe(false);
  });
});

describe("externals:applyProductionCondition", () => {
  const applyProductionConditionCases = [
    {
      name: "vue-router@4.1.6",
      in: {
        ".": {
          types: "./dist/vue-router.d.ts",
          node: {
            import: {
              production: "./dist/vue-router.node.mjs",
              development: "./dist/vue-router.node.mjs",
              default: "./dist/vue-router.node.mjs",
            },
            require: {
              production: "./dist/vue-router.prod.cjs",
              development: "./dist/vue-router.cjs",
              default: "./index.js",
            },
          },
          import: "./dist/vue-router.mjs",
          require: "./index.js",
        },
        "./dist/*": "./dist/*",
        "./vetur/*": "./vetur/*",
        "./package.json": "./package.json",
      },
      out: {
        ".": {
          types: "./dist/vue-router.d.ts",
          node: {
            import: {
              production: "./dist/vue-router.node.mjs",
              development: "./dist/vue-router.node.mjs",
              default: "./dist/vue-router.node.mjs",
            },
            require: {
              production: "./dist/vue-router.prod.cjs",
              development: "./dist/vue-router.cjs",
              default: "./dist/vue-router.prod.cjs",
            },
          },
          import: "./dist/vue-router.mjs",
          require: "./index.js",
        },
        "./dist/*": "./dist/*",
        "./vetur/*": "./vetur/*",
        "./package.json": "./package.json",
      },
    },
    {
      name: "fluent-vue@3.2.0",
      in: {
        ".": {
          production: {
            require: "./dist/prod/index.cjs",
            import: "./dist/prod/index.mjs",
          },
          types: "./index.d.ts",
          require: "./dist/index.cjs",
          import: "./dist/index.mjs",
        },
      },
      out: {
        ".": {
          import: "./dist/prod/index.mjs",
          production: {
            import: "./dist/prod/index.mjs",
            require: "./dist/prod/index.cjs",
          },
          require: "./dist/prod/index.cjs",
          types: "./index.d.ts",
        },
      },
    },
  ];
  for (const t of applyProductionConditionCases) {
    it(t.name, () => {
      applyProductionCondition(t.in as any);
      expect(t.in).toEqual(t.out);
    });
  }

  it("does not overwrite conditions that precede production in export order", () => {
    const exportsObj = {
      ".": {
        import: "./dist/es.js",
        production: {
          import: "./dist/es.min.js",
          default: "./dist/prod-default.js",
        },
        default: "./dist/default.js",
      },
    };
    applyProductionCondition(
      exportsObj as any,
      new Set(["./dist/es.js", "./dist/prod-default.js"])
    );
    expect(exportsObj).toEqual({
      ".": {
        // import preceded production so Node/nft resolved it first and did not trace es.min.js
        import: "./dist/es.js",
        production: {
          import: "./dist/es.min.js",
          default: "./dist/prod-default.js",
        },
        default: "./dist/prod-default.js",
      },
    });
  });

  it("handles windows subpaths, wildcards, nested objects, and array fallbacks safely", () => {
    const exportsObj = {
      ".": {
        production: {
          import: {
            node: "./dist/prod/node.mjs",
            default: "./dist/prod/missing.mjs",
          },
          require: ["./dist/prod/missing.cjs", "./dist/prod/fallback.cjs"],
        },
        import: "./dist/dev.mjs",
        require: "./dist/dev.cjs",
      },
      "./chunks/*": {
        production: "./dist/prod/chunks/*.mjs",
        default: "./dist/dev/chunks/*.mjs",
      },
      "./uncopied/*": {
        production: "./dist/uncopied/*.mjs",
        default: "./dist/dev/uncopied/*.mjs",
      },
    };
    applyProductionCondition(
      exportsObj as any,
      new Set([
        "\\dist\\./prod\\node.mjs",
        "./dist/prod/fallback.cjs",
        "./dist/prod/chunks/a.mjs",
      ])
    );
    expect(exportsObj["."].import).toEqual({ node: "./dist/prod/node.mjs" });
    expect(exportsObj["."].require).toEqual(["./dist/prod/fallback.cjs"]);
    expect(exportsObj["./chunks/*"].default).toBe("./dist/prod/chunks/*.mjs");
    expect(exportsObj["./uncopied/*"].default).toBe(
      "./dist/dev/uncopied/*.mjs"
    );
  });

  it("skips promoting production targets whose files were not copied", () => {
    const exportsObj = {
      ".": {
        production: {
          import: "./dist/prod.mjs",
          require: "./dist/prod.cjs",
        },
        import: "./dist/dev.mjs",
        require: "./dist/dev.cjs",
      },
    };
    applyProductionCondition(exportsObj as any, new Set(["./dist/prod.mjs"]));
    expect(exportsObj).toEqual({
      ".": {
        production: {
          import: "./dist/prod.mjs",
          require: "./dist/prod.cjs",
        },
        import: "./dist/prod.mjs",
        // require stays untouched because ./dist/prod.cjs was not copied
        require: "./dist/dev.cjs",
      },
    });
  });
});

describe("externals:findPackageParents", () => {
  it("retains known parents when a traced parent is missing from tracedFiles (#4803)", () => {
    const pkg = {
      name: "dependency",
      versions: {
        "1.0.0": {
          files: ["child"],
        },
      },
    };
    const tracedFiles = {
      child: {
        path: "child",
        parents: ["missing", "known"],
      },
      known: {
        path: "known",
        pkgName: "parent",
        pkgVersion: "2.0.0",
      },
    };

    const result = findPackageParents(pkg as any, "1.0.0", tracedFiles as any);
    expect(result).toEqual(["parent@2.0.0"]);
  });

  it("filters out parents belonging to the same package", () => {
    const pkg = {
      name: "dependency",
      versions: {
        "1.0.0": {
          files: ["child"],
        },
      },
    };
    const tracedFiles = {
      child: {
        path: "child",
        parents: ["sibling"],
      },
      sibling: {
        path: "sibling",
        pkgName: "dependency",
        pkgVersion: "1.0.0",
      },
    };

    const result = findPackageParents(pkg as any, "1.0.0", tracedFiles as any);
    expect(result).toEqual([]);
  });

  it("ignores parent files without a pkgName", () => {
    const pkg = {
      name: "dependency",
      versions: {
        "1.0.0": {
          files: ["child"],
        },
      },
    };
    const tracedFiles = {
      child: {
        path: "child",
        parents: ["app-entry", "known"],
      },
      "app-entry": {
        path: "app-entry",
        // No pkgName, e.g. root app file
      },
      known: {
        path: "known",
        pkgName: "parent",
        pkgVersion: "2.0.0",
      },
    };

    const result = findPackageParents(pkg as any, "1.0.0", tracedFiles as any);
    expect(result).toEqual(["parent@2.0.0"]);
  });

  it("handles missing version or files safely", () => {
    const pkg = {
      name: "dependency",
      versions: {},
    };
    const tracedFiles = {};

    expect(findPackageParents(pkg as any, "1.0.0", tracedFiles as any)).toEqual(
      []
    );
  });
});

describe("externals:buildEnd", () => {
  type Pkg = { dir: string; version: string; code: string };

  // Writes the packages, runs buildEnd tracing `entries` from `node_modules`
  // and returns a reader for the version of a package in the output
  const traceFixture = async (opts: {
    pkgs: Pkg[];
    links?: [target: string, path: string][];
    entries: string[];
    test: (readVersion: (dir: string) => Promise<string>) => Promise<void>;
  }) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "nitro-externals-"))
    );
    try {
      for (const { dir, version, code } of opts.pkgs) {
        await mkdir(join(root, dir), { recursive: true });
        await writeFile(
          join(root, dir, "package.json"),
          JSON.stringify({
            name: dir.split("/").pop(),
            version,
            main: "index.js",
          })
        );
        await writeFile(join(root, dir, "index.js"), code);
      }
      for (const [target, path] of opts.links || []) {
        await symlink(target, join(root, path), "dir");
      }

      const outDir = join(root, "out");
      const plugin = externals({
        outDir,
        rootDir: root,
        moduleDirectories: [],
        traceInclude: opts.entries.map((name) =>
          join(root, "node_modules", name, "index.js")
        ),
        traceOptions: { base: "/", processCwd: root },
      });
      await (plugin.buildEnd as any).call({
        resolve: async (id: string) => ({ id }),
      });

      await opts.test(
        async (dir) =>
          JSON.parse(await readFile(join(outDir, dir, "package.json"), "utf8"))
            .version
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it("does not hoist a version whose only parents are untraced (#4803)", async () => {
    await traceFixture({
      pkgs: [
        // app -> dep@2 (direct) and app -> pkg-b -> dep@2
        {
          dir: "node_modules/dep",
          version: "2.0.0",
          code: `module.exports = 2;`,
        },
        {
          dir: "node_modules/pkg-b",
          version: "1.0.0",
          code: `require("dep");`,
        },
        // app -> pkg-a -> linked (symlink outside node_modules, untraced) -> dep@1
        {
          dir: "node_modules/pkg-a",
          version: "1.0.0",
          code: `require("linked");`,
        },
        { dir: "linked", version: "1.0.0", code: `require("dep");` },
        {
          dir: "linked/node_modules/dep",
          version: "1.0.0",
          code: `module.exports = 1;`,
        },
      ],
      links: [["../linked", "node_modules/linked"]],
      entries: ["pkg-a", "pkg-b", "dep"],
      test: async (readVersion) => {
        expect(await readVersion("node_modules/dep")).toBe("2.0.0");
        expect(await readVersion("node_modules/pkg-b/node_modules/dep")).toBe(
          "2.0.0"
        );
      },
    });
  });

  it("hoists a directly imported version that also has untraced parents", async () => {
    await traceFixture({
      pkgs: [
        // app -> dep@1 (direct)
        {
          dir: "node_modules/dep",
          version: "1.0.0",
          code: `module.exports = 1;`,
        },
        // app -> pkg-a -> linked (symlink outside node_modules, untraced) -> dep@1
        {
          dir: "node_modules/pkg-a",
          version: "1.0.0",
          code: `require("linked");`,
        },
        { dir: "linked", version: "1.0.0", code: `require("dep");` },
        // app -> pkg-c -> dep@2
        {
          dir: "node_modules/pkg-c",
          version: "1.0.0",
          code: `require("dep");`,
        },
        {
          dir: "node_modules/pkg-c/node_modules/dep",
          version: "2.0.0",
          code: `module.exports = 2;`,
        },
      ],
      links: [["../linked", "node_modules/linked"]],
      entries: ["dep", "pkg-a", "pkg-c"],
      test: async (readVersion) => {
        expect(await readVersion("node_modules/dep")).toBe("1.0.0");
        expect(await readVersion("node_modules/pkg-c/node_modules/dep")).toBe(
          "2.0.0"
        );
      },
    });
  });

  it("does not point written exports at uncopied production files and supports module-sync catchall", async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "nitro-externals-exports-"))
    );
    try {
      const writeJson = async (rel: string, data: unknown) => {
        await mkdir(join(root, rel, ".."), { recursive: true });
        await writeFile(join(root, rel), JSON.stringify(data, null, 2));
      };
      const writeSrc = async (rel: string, code: string) => {
        await mkdir(join(root, rel, ".."), { recursive: true });
        await writeFile(join(root, rel), code);
      };

      // Case A: "import" appears before "production" (e.g. @zedux/react), so es.min.js is not traced.
      await writeJson("node_modules/pkg-order/package.json", {
        name: "pkg-order",
        version: "1.0.0",
        type: "module",
        exports: {
          ".": {
            import: "./dist/es.mjs",
            production: {
              import: "./dist/es.min.mjs",
            },
          },
        },
      });
      await writeSrc("node_modules/pkg-order/dist/es.mjs", "export default 1;");
      await writeSrc(
        "node_modules/pkg-order/dist/es.min.mjs",
        "export default 2;"
      );

      // Case B: module-sync condition traced when moduleSyncCatchall is enabled.
      await writeJson("node_modules/pkg-sync/package.json", {
        name: "pkg-sync",
        version: "1.0.0",
        type: "module",
        exports: {
          ".": {
            "module-sync": "./dist/sync.mjs",
            import: "./dist/esm.mjs",
          },
        },
      });
      await writeSrc(
        "node_modules/pkg-sync/dist/sync.mjs",
        "export const s = 1;"
      );
      await writeSrc(
        "node_modules/pkg-sync/dist/esm.mjs",
        "export const e = 1;"
      );

      await writeSrc("entry.mjs", `import "pkg-order";\nimport "pkg-sync";\n`);

      const outDir = join(root, "out");
      const plugin = externals({
        outDir,
        rootDir: root,
        moduleDirectories: [],
        traceInclude: [join(root, "entry.mjs")],
        exportConditions: ["node", "import", "default"],
        traceOptions: {
          base: "/",
          processCwd: root,
          exportsOnly: true,
          moduleSyncCatchall: true,
        },
      });
      await (plugin.buildEnd as any).call({
        resolve: async (id: string) => ({ id }),
      });

      const orderPkg = JSON.parse(
        await readFile(
          join(outDir, "node_modules/pkg-order/package.json"),
          "utf8"
        )
      );
      expect(orderPkg.exports["."].import).toBe("./dist/es.mjs");

      const copiedSync = await readFile(
        join(outDir, "node_modules/pkg-sync/dist/sync.mjs"),
        "utf8"
      );
      expect(copiedSync).toContain("export const s = 1");
      const copiedEsm = await readFile(
        join(outDir, "node_modules/pkg-sync/dist/esm.mjs"),
        "utf8"
      );
      expect(copiedEsm).toContain("export const e = 1");
      const syncPkg = JSON.parse(
        await readFile(
          join(outDir, "node_modules/pkg-sync/package.json"),
          "utf8"
        )
      );
      expect(syncPkg.exports["."]["module-sync"]).toBe("./dist/sync.mjs");
      expect(syncPkg.exports["."].import).toBe("./dist/esm.mjs");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
