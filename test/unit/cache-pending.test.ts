import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const { storage } = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const writes: Array<() => void> = [];
  return {
    storage: {
      data,
      writes,
      // Writes only land when `landWrites()` is called
      hold: false,
      getItem: async (key: string) => data.get(key) ?? null,
      setItem(key: string, value: unknown) {
        const write = () => void data.set(key, structuredClone(value));
        if (!this.hold) {
          write();
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          writes.push(() => {
            write();
            resolve();
          });
        });
      },
      removeItem: async (key: string) => void data.delete(key),
      landWrites() {
        for (const land of writes.splice(0)) land();
      },
    },
  };
});

vi.mock("../../src/runtime/internal/storage", () => ({
  useStorage: () => storage,
}));

vi.mock("../../src/runtime/internal/app", () => ({
  useNitroApp: () => ({ captureError: () => {} }),
}));

const { defineCachedFunction } =
  await import("../../src/runtime/internal/cache");

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("cache: pending resolution while storage write is in flight", () => {
  beforeEach(() => {
    storage.data.clear();
    storage.writes.length = 0;
    storage.hold = true;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not re-run the function before the write lands (#4660)", async () => {
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "slowWrite",
      maxAge: 60,
    });

    expect(await fn()).toBe(1);
    expect(await fn()).toBe(1);
    expect(await fn()).toBe(1);
    expect(calls).toBe(1);

    storage.landWrites();
    await flush();
    expect(await fn()).toBe(1);
    expect(calls).toBe(1);
  });

  it("releases the key once the write lands", async () => {
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "released",
      maxAge: 60,
    });

    expect(await fn()).toBe(1);
    storage.landWrites();
    await flush();

    // Entry removed out of band: next call must resolve again
    storage.data.clear();
    expect(await fn()).toBe(2);
    expect(calls).toBe(2);
  });

  it("does not pin the key when the write never settles", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "hungWrite",
      maxAge: 60,
    });

    expect(await fn()).toBe(1);
    expect(await fn()).toBe(1);

    vi.setSystemTime(Date.now() + 40_000);
    expect(await fn()).toBe(2);
    expect(calls).toBe(2);
  });

  it("caps the hold at maxAge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "shortMaxAge",
      maxAge: 1,
    });

    expect(await fn()).toBe(1);
    vi.setSystemTime(Date.now() + 1500);
    expect(await fn()).toBe(2);
  });

  it("releases the key right away when nothing is written", async () => {
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "invalid",
      maxAge: 60,
      validate: () => false,
    });

    expect(await fn()).toBe(1);
    expect(await fn()).toBe(2);
    expect(storage.writes.length).toBe(0);
  });

  it("an old write settling does not release a newer resolution", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    let unblock!: () => void;
    const fn = defineCachedFunction(
      async () => {
        const n = ++calls;
        if (n === 2) {
          await new Promise<void>((r) => (unblock = r));
        }
        return n;
      },
      { name: "newer", maxAge: 60 }
    );

    expect(await fn()).toBe(1);
    // Hold expired: a new resolution starts and stays in flight
    vi.setSystemTime(Date.now() + 40_000);
    const second = fn();
    await flush();
    expect(calls).toBe(2);

    // First write lands while the second resolution is still in flight
    storage.landWrites();
    await flush();
    storage.data.clear();

    // Still follows the in-flight resolution instead of starting a third
    const third = fn();
    await flush();
    expect(calls).toBe(2);
    unblock();
    expect(await second).toBe(2);
    expect(await third).toBe(2);
  });

  it("releases the key when validate throws", async () => {
    let calls = 0;
    const fn = defineCachedFunction(() => ++calls, {
      name: "validateThrows",
      maxAge: 60,
      validate: (entry) => {
        if (entry.value === undefined) {
          return false;
        }
        if (entry.value === 1) {
          throw new Error("invalid value");
        }
        return true;
      },
    });

    await expect(fn()).rejects.toThrow("invalid value");
    expect(await fn()).toBe(2);
    expect(calls).toBe(2);
  });

  it("a forced call does not follow a held resolution", async () => {
    let calls = 0;
    let force = false;
    const fn = defineCachedFunction(() => ++calls, {
      name: "forced",
      maxAge: 60,
      shouldInvalidateCache: () => force,
    });

    expect(await fn()).toBe(1);
    force = true;
    expect(await fn()).toBe(2);
    expect(calls).toBe(2);
  });

  it("a shared promise from the function does not mix up resolutions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    const shared = Promise.resolve("shared");
    const fn = defineCachedFunction(
      () => {
        calls++;
        return shared;
      },
      { name: "sharedPromise", maxAge: 60 }
    );

    expect(await fn()).toBe("shared");
    // First hold expires: a second resolution starts with its own held write
    vi.setSystemTime(Date.now() + 40_000);
    expect(await fn()).toBe("shared");
    expect(calls).toBe(2);

    // Only the first write lands: it must not release the second resolution
    storage.writes.shift()!();
    await flush();
    storage.data.clear();
    expect(await fn()).toBe("shared");
    expect(calls).toBe(2);
  });
});

// Backport of unjs/ocache#119
describe("cache: pending resolution whose request ended (workerd)", () => {
  beforeEach(() => {
    storage.data.clear();
    storage.writes.length = 0;
    storage.hold = false;
  });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  // Minimal event: `defineCachedFunction` only uses `isEvent()` and `waitUntil`
  function fakeEvent(registered: Promise<unknown>[]) {
    return {
      __is_event__: true,
      waitUntil: (promise: Promise<unknown>) => void registered.push(promise),
    } as unknown as H3Event;
  }

  it.each([
    "upstream 502",
    // Detection is by settlement, never by message: a function that fails with this is a failure.
    "This promise was created by a request that has since ended, so it can never settle.",
  ])("shares a settled failure without retrying it: %s", async (message) => {
    const failing = deferred<string>();
    const resolver = vi.fn(() => failing.promise);
    const fn = defineCachedFunction(resolver, {
      name: "orphanShared",
      maxAge: 10,
      getKey: () => "k",
    });

    const leader = fn();
    const followers = [fn(), fn()];
    failing.reject(new Error(message));

    await expect(leader).rejects.toThrow(message);
    for (const follower of followers) {
      await expect(follower).rejects.toThrow(message);
    }
    expect(resolver).toHaveBeenCalledOnce();
  });

  it("hands a miss to waitUntil before it settles, so a disconnect cannot cancel it", async () => {
    const upstream = deferred<string>();
    const registered: Promise<unknown>[] = [];
    const fn = defineCachedFunction((_event: H3Event) => upstream.promise, {
      name: "orphanMissOwned",
      maxAge: 10,
      getKey: () => "k",
    });

    const call = fn(fakeEvent(registered));
    await vi.waitFor(() => expect(registered).toHaveLength(1));
    upstream.resolve("fresh");

    expect(await call).toBe("fresh");
  });

  it("a miss handed to waitUntil does not leave an unhandled rejection", async () => {
    const registered: Promise<unknown>[] = [];
    const fn = defineCachedFunction(
      (_event: H3Event) => {
        throw new Error("boom");
      },
      {
        name: "orphanMissReject",
        maxAge: 10,
        getKey: () => "k",
      }
    );

    await expect(fn(fakeEvent(registered))).rejects.toThrow("boom");
    expect(registered).toHaveLength(1);
    await expect(Promise.all(registered)).resolves.toEqual([undefined]);
  });
});
