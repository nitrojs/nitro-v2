import { once } from "node:events";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { listen } from "listhen";
import { describe, expect, it } from "vitest";
import gracefulShutdown from "../../src/runtime/internal/lib/http-graceful-shutdown";

describe("graceful shutdown", () => {
  it.each([
    { protocol: "http", silentClient: false },
    { protocol: "https", silentClient: false },
    { protocol: "https", silentClient: true },
  ])(
    "ends a request under way ($protocol, silent client: $silentClient)",
    async ({ protocol, silentClient }) => {
      let respond: () => void;
      const { server } = await listen(
        (_req, res) => {
          res.write("first ");
          respond = () => res.end("last");
        },
        {
          https: protocol === "https",
          hostname: "127.0.0.1",
          port: 0,
          showURL: false,
          autoClose: false,
        }
      );
      const shutdown = gracefulShutdown(server, {
        signals: "",
        forceExit: false,
      });
      const { port } = server.address() as AddressInfo;

      if (silentClient) {
        // Sends nothing, so it has no TLS handshake, as a TCP health check
        const accepted = once(server, "connection");
        connect(port, "127.0.0.1").on("error", () => {});
        await accepted;
      }

      const get = protocol === "https" ? httpsGet : httpGet;
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const options = { host: "127.0.0.1", port, rejectUnauthorized: false };
        get(options, resolve).on("error", reject);
      });

      let stopped = false;
      const closed = once(server, "close");
      const done = shutdown().then(() => (stopped = true));
      const stoppedEarly = sleep(500).then(() => {
        const early = stopped;
        respond();
        return early;
      });

      const result = await Promise.all([text(response), stoppedEarly]);
      expect(result).toEqual(["first last", false]);
      await Promise.all([done, closed]);
    }
  );
});
