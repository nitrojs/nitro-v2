import { describe, expect, it } from "vitest";
import type { RenderedChunk } from "rollup";
import { timing } from "../../src/rollup/plugins/timing";

const render = (fileName: string, isEntry = true) => {
  const plugin = timing();
  const chunk = { fileName, isEntry } as RenderedChunk;
  const result = (plugin.renderChunk as any).call({}, "console.log(1);", chunk);
  return result.code as string;
};

describe("timing plugin", () => {
  it("imports the helper next to an entry chunk at the output root", () => {
    expect(render("index.mjs")).toMatch(/^import ["']\.\/timing\.js["'];/);
  });

  it("imports the helper from the output root for nested entry chunks", () => {
    expect(render("node_modules/vue/index.mjs")).toMatch(
      /^import ["']\.\.\/\.\.\/timing\.js["'];/
    );
    expect(render("chunks/entry.mjs")).toMatch(
      /^import ["']\.\.\/timing\.js["'];/
    );
  });

  it("does not import the helper in non-entry chunks", () => {
    expect(render("chunks/shared.mjs", false)).not.toContain("timing.js");
  });
});
