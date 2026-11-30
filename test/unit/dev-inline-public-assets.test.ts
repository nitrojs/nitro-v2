import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "pathe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Nitro } from "nitropack/types";
import { build, createNitro, prepare } from "../../src/core";

// Regression test for https://github.com/nitrojs/nitro-v2/issues/40
describe("nitro:dev: serveStatic inline", () => {
  let rootDir: string;
  let nitro: Nitro;
  // Create a minimal app with a single route in a temporary directory and start Nitro.
  beforeAll(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "nitro-dev-inline-"));
    await mkdir(join(rootDir, "routes"));
    await writeFile(
      join(rootDir, "routes/index.ts"),
      `export default defineEventHandler(() => "ok");`
    );
    nitro = await createNitro({
      rootDir,
      dev: true,
      preset: "nitro-dev",
      serveStatic: "inline", // each rebuild used to inline the previous dev
      logLevel: 0,
    });
  });

  afterAll(async () => {
    await nitro?.close();
    await rm(rootDir, { recursive: true, force: true });
  });

  function nextBuild() {
    return new Promise<void>((resolve, reject) => {
      const unhooks = [
        nitro.hooks.hook("compiled", () => done()),
        nitro.hooks.hook("dev:error", (error) => done(error)),
      ];
      function done(error?: unknown) {
        for (const unhook of unhooks) unhook();
        error ? reject(error) : resolve();
      }
    });
  }

  const readBundle = () =>
    readFile(join(nitro.options.output.serverDir, "index.mjs"), "utf8");

  it("does not inline the previous dev build on rebuilds", async () => {
    await prepare(nitro);
    const initial = nextBuild();
    await build(nitro);
    await initial;
    const first = await readBundle();
    // Repeat the development rebuild process three times.
    for (let i = 0; i < 3; i++) {
      const rebuilt = nextBuild();
      await nitro.hooks.callHook("rollup:reload");
      await rebuilt;
      const bundle = await readBundle();

      // Verify that "/index.mjs" and "/index.mjs.map" are not included as asset keys in the bundle.
      expect(bundle).not.toContain(`"/index.mjs"`);
      expect(bundle).not.toContain(`"/index.mjs.map"`);
      // Verify that the bundle's character count remains the same as after the initial build.
      expect(bundle.length).toBe(first.length);
    }
  }, 60_000);
});
