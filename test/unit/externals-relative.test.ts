import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import commonjs from "@rollup/plugin-commonjs";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import { join } from "pathe";
import { rollup } from "rollup";
import { expect, it, onTestFinished } from "vitest";
import { externals } from "../../src/rollup/plugins/externals";

it.each(["../format", "../format/index.js"])(
  "keeps %s portable when inlining a CommonJS subpath",
  async (request) => {
    const rootDir = await mkdtemp(join(tmpdir(), "nitro-cjs-"));
    onTestFinished(() => rm(rootDir, { recursive: true, force: true }));
    const modules = join(rootDir, "node_modules");
    const pkg = join(modules, "prices");
    const outDir = join(rootDir, ".output/server");
    await mkdir(outDir, { recursive: true });
    await mkdir(join(pkg, "price"), { recursive: true });
    await mkdir(join(pkg, "format"));
    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify({
        name: "prices",
        version: "1.0.0",
        exports: {
          "./price": "./price/index.js",
          "./format": "./format/index.js",
        },
      })
    );
    await writeFile(
      join(pkg, "price/index.js"),
      `exports.price = require("${request}").format;`
    );
    await writeFile(join(pkg, "format/index.js"), "exports.format = () => 42;");
    const input = join(rootDir, "index.mjs");
    await writeFile(
      input,
      'import { price } from "prices/price"; export default price();'
    );

    const bundle = await rollup({
      input,
      plugins: [
        externals({
          rootDir,
          outDir,
          moduleDirectories: [modules],
          inline: ["prices/price"],
          exportConditions: ["node", "import", "default"],
          traceOptions: { base: "/", processCwd: rootDir, exportsOnly: true },
        }),
        nodeResolve({ rootDir }),
        commonjs({ esmExternals: true, requireReturnsDefault: "auto" }),
      ],
    });
    const file = join(outDir, "index.mjs");
    try {
      await bundle.write({ file, format: "esm" });
    } finally {
      await bundle.close();
    }
    // Only the output's own dependencies are available after deployment.
    await rm(modules, { recursive: true });
    expect((await import(pathToFileURL(file).href)).default).toBe(42);
  }
);
