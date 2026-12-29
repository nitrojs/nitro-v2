import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Writable } from "node:stream";
import { build, createNitro, prepare } from "nitropack/core";
import { join, resolve } from "pathe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Bytes that are not valid UTF-8, so decoding them as text is lossy
const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xd8, 0xfe]);

type Invoke = (event: Record<string, any>) => Promise<string>;

const createEvent = (path: string, body: Buffer, contentType: string) => ({
  rawPath: path,
  headers: { "content-type": contentType },
  requestContext: { http: { method: "POST", path } },
  body: body.toString("base64"),
  isBase64Encoded: true,
});

describe.each([{ streaming: false }, { streaming: true }])(
  "aws-lambda: base64 encoded request body (streaming: $streaming)",
  ({ streaming }) => {
    let tmpDir: string;
    let invoke: Invoke;

    beforeAll(async () => {
      tmpDir = await mkdtemp(join(tmpdir(), "nitro-aws-lambda-body-"));
      const nitro = await createNitro({
        preset: "aws-lambda",
        rootDir: tmpDir,
        compatibilityDate: "2026-01-01",
        awsLambda: { streaming },
        output: { dir: join(tmpDir, ".output") },
        handlers: [
          { route: "/raw", handler: "#test/raw" },
          { route: "/form", handler: "#test/form" },
          { route: "/json", handler: "#test/json" },
        ],
        virtual: {
          "#test/raw": /* js */ `
            import { eventHandler, readRawBody } from "h3";
            export default eventHandler(async (event) =>
              Buffer.from(await readRawBody(event, false)).toString("hex")
            );`,
          "#test/form": /* js */ `
            import { eventHandler, readFormData } from "h3";
            export default eventHandler(async (event) => {
              const file = (await readFormData(event)).get("file");
              return Buffer.from(await file.arrayBuffer()).toString("hex");
            });`,
          "#test/json": /* js */ `
            import { eventHandler, readBody } from "h3";
            export default eventHandler(async (event) => (await readBody(event)).message);`,
        },
      });
      await prepare(nitro);
      await build(nitro);
      await nitro.close();

      // Provided as a global by the Lambda Node.js runtime
      vi.stubGlobal("awslambda", {
        streamifyResponse: (handler: unknown) => handler,
        HttpResponseStream: { from: (stream: Writable) => stream },
      });
      const { handler } = await import(
        resolve(tmpDir, ".output/server/index.mjs")
      );

      invoke = async (event) => {
        if (!streaming) {
          return (await handler(event, {})).body;
        }
        const chunks: Buffer[] = [];
        const stream = new Writable({
          write(chunk, _encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
          },
        });
        await handler(event, stream, {});
        return Buffer.concat(chunks).toString("utf8");
      };
    }, 30_000);

    afterAll(async () => {
      vi.unstubAllGlobals();
      await rm(tmpDir, { recursive: true, force: true });
    });

    it("preserves the bytes of a raw binary body", async () => {
      expect(await invoke(createEvent("/raw", binary, "image/png"))).toBe(
        binary.toString("hex")
      );
    });

    it("preserves the bytes of a multipart file", async () => {
      const form = new FormData();
      form.set("file", new File([binary], "image.png", { type: "image/png" }));
      const request = new Request("http://localhost", {
        method: "POST",
        body: form,
      });
      const event = createEvent(
        "/form",
        Buffer.from(await request.arrayBuffer()),
        request.headers.get("content-type")!
      );
      expect(await invoke(event)).toBe(binary.toString("hex"));
    });

    it("still parses a text body", async () => {
      const body = Buffer.from(JSON.stringify({ message: "perché 🚀" }));
      expect(await invoke(createEvent("/json", body, "application/json"))).toBe(
        "perché 🚀"
      );
    });
  }
);
