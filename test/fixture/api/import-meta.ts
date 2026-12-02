import { fileURLToPath } from "node:url";
import { metaUrlPluginDir } from "../plugins/import-meta-url";

export default eventHandler(() => {
  return {
    testFile: fileURLToPath(new URL("test.txt", import.meta.url)),
    // Resolved at the top level of a plugin, which ends up in a non-entry chunk
    pluginDir: metaUrlPluginDir,
    // @ts-ignore
    hasEnv: typeof import.meta.env === "object",
  };
});
