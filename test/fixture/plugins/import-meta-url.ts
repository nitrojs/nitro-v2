import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Mirrors the line Prisma 7's `prisma-client` generator writes at the top level of
// its generated client: it runs while the chunk loads, not when it is first used.
// https://github.com/nitrojs/nitro/issues/5199
export const metaUrlPluginDir = dirname(fileURLToPath(import.meta.url));

export default defineNitroPlugin(() => {});
