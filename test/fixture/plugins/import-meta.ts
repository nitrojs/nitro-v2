// Top-level `import.meta.url` in a chunk that loads before the entry (#5199)
(globalThis as any).__importMetaUrlOnLoad__ = import.meta.url;

export default defineNitroPlugin(() => {});
