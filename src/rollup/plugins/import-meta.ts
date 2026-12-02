import type { Nitro } from "nitropack/types";
import type { Plugin } from "rollup";

export const ImportMetaRe = /import\.meta|globalThis._importMeta_/;

// A relative URL such as `file:///_entry.js` is not a valid file URL path on Windows
// (no drive letter), so `fileURLToPath(_importMeta_.url)` throws there. Node.js gives every
// chunk a real `import.meta.url`, so non-entry chunks fall back to their own instead
// (nitrojs/nitro#5199).
const ENTRY_URL_FALLBACK = '"file:///_entry.js"';

export function importMeta(nitro: Nitro): Plugin {
  return {
    name: "import-meta",
    renderChunk(code, chunk) {
      const isEntry = chunk.isEntry;
      if (
        !isEntry &&
        (!ImportMetaRe.test(code) || code.includes("ROLLUP_NO_REPLACE"))
      ) {
        return;
      }
      const isNode = nitro.options.node;
      const url =
        isNode && !code.includes("ROLLUP_NO_REPLACE")
          ? "_import_meta_url_"
          : ENTRY_URL_FALLBACK;
      const envImport = isNode ? "import process from 'node:process';" : "";
      const env = isNode ? "process.env" : "{}";
      const ref = "globalThis._importMeta_";
      const stub = `{url:${url},env:${env}}`;
      const stubInit = isEntry ? `${ref}=${stub};` : `${ref}=${ref}||${stub};`;

      return {
        code: envImport + stubInit + code,
        map: null,
      };
    },
  };
}
