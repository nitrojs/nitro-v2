import { strictEqual } from "node:assert";
import { version } from "nitropack/meta";
import pkg from "../package.json" with { type: "json" };

strictEqual(
  version,
  pkg.version,
  "Rebuild nitropack after bumping the version. The built nitropack/meta version must match package.json."
);
