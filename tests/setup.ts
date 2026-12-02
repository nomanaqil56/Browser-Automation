import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Provide a clean minimal chrome mock only when running in Vitest jsdom (individual tests can override)
if (typeof globalThis.chrome === 'undefined') {
  const memoryStore: Record<string, unknown> = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: 'test-extension-id',
      lastError: undefined,
      getURL: (p: string) => `chrome-extension://test-extension-id/${p.replace(/^\//, '')}`,
      sendMessage: vi.fn(async () => ({ ok: true, data: null })),
      onMessage: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onInstalled: {
        addListener: vi.fn(),
      },
    },
    storage: {
      local: {
        get: vi.fn(async (keys?: string | string[] | Record<string, unknown>) => {
          if (!keys) return { ...memoryStore };
          if (typeof keys === 'string') return { [keys]: memoryStore[keys] };
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = memoryStore[k];
            return out;
          }
          const out: Record<string, unknown> = {};
          for (const [k, defVal] of Object.entries(keys)) {
            out[k] = k in memoryStore ? memoryStore[k] : defVal;
          }
          return out;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(memoryStore, items);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) delete memoryStore[k];
        }),
        clear: vi.fn(async () => {
          for (const k of Object.keys(memoryStore)) delete memoryStore[k];
        }),
      },
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
      },
    },
    tabs: {
      query: vi.fn(async () => []),
      get: vi.fn(async (tabId: number) => ({ id: tabId, url: 'https://example.com', title: 'Example', status: 'complete' })),
      update: vi.fn(async (tabId: number, props: { url?: string }) => ({ id: tabId, url: props.url ?? 'https://example.com', status: 'complete' })),
      create: vi.fn(async (props: { url?: string }) => ({ id: 999, url: props.url ?? 'https://gemini.google.com/app', active: true })),
      remove: vi.fn(async () => undefined),
      captureVisibleTab: vi.fn(async () => ''),
      sendMessage: vi.fn(),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    windows: {
      update: vi.fn(async () => ({})),
    },
    alarms: {
      create: vi.fn(),
      clear: vi.fn(async () => true),
      onAlarm: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    sidePanel: {
      setPanelBehavior: vi.fn(async () => undefined),
      open: vi.fn(async () => undefined),
    },
    scripting: {
      executeScript: vi.fn(async () => []),
    },
    permissions: {
      contains: vi.fn(async () => false),
      request: vi.fn(async () => false),
      getAll: vi.fn(async () => ({ origins: [], permissions: [] })),
      remove: vi.fn(async () => true),
    },
  };
}
