/* A minimal route table for global.fetch. Handlers return [status, body] or a Response-like object. */
type Handler = (url: string, init: RequestInit) => [number, unknown] | Promise<[number, unknown]>;

export const calls: Array<{ method: string; url: string; body?: unknown }> = [];
let routes: Array<[string, RegExp, Handler]> = [];

export function resetFetch() {
  routes = [];
  calls.length = 0;
}

export function route(method: string, pattern: RegExp, handler: Handler | [number, unknown]) {
  routes.push([method, pattern, typeof handler === 'function' ? handler : () => handler]);
}

export function offline() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => {
    throw new TypeError('Network request failed');
  });
}

export function online() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    let body: unknown = init.body;
    try {
      body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    } catch {
      /* keep raw */
    }
    calls.push({ method, url, body });
    const hit = routes.find(([m, re]) => m === method && re.test(url));
    const [status, payload] = hit ? await hit[2](url, init) : [404, { detail: 'not mocked' }];
    const bytes = payload instanceof Uint8Array ? payload : null;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      arrayBuffer: async () => (bytes ? bytes.buffer : new ArrayBuffer(0)),
    };
  });
}
