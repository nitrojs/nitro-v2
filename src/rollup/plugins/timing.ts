import { dirname, extname, relative } from "pathe";
import type { Plugin, RenderedChunk } from "rollup";

interface TimingOptions {
  silent?: boolean;
}

const TIMING = "globalThis.__timing__";

const iife = (code: string) =>
  `(function() { ${code.trim()} })();`.replace(/\n/g, "");

const HELPER_FILE = "timing.js";

// The helper is emitted at the output root, entry chunks can live deeper
const helperImport = (chunkFileName: string) => {
  const path = relative(dirname(chunkFileName), HELPER_FILE);
  return `import '${path.startsWith(".") ? path : "./" + path}';`;
};

export function timing(opts: TimingOptions = {}): Plugin {
  const HELPER_DEBUG = opts.silent
    ? ""
    : `if (t > 0) { console.debug('>', id + ' (' + t + 'ms)'); }`;

  const HELPER = iife(/* js */ `
    const start = () => Date.now();
    const end = s => Date.now() - s;
    const _s = {};
    const metrics = [];
    const logStart = id => { _s[id] = Date.now(); };
    const logEnd = id => { const t = end(_s[id]); delete _s[id]; metrics.push([id, t]); ${HELPER_DEBUG} };
    ${TIMING} = { start, end, metrics, logStart, logEnd };
    `);

  return {
    name: "timing",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: HELPER_FILE,
        source: HELPER,
      });
    },
    renderChunk(code, chunk: RenderedChunk) {
      let name = chunk.fileName || "";
      name = name.replace(extname(name), "");
      const logName = name === "index" ? "Nitro Start" : "Load " + name;
      return {
        code:
          (chunk.isEntry ? helperImport(chunk.fileName) : "") +
          `${TIMING}.logStart('${logName}');` +
          code +
          `;${TIMING}.logEnd('${logName}');`,
        map: null,
      };
    },
  };
}
