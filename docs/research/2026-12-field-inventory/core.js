// Recording proxies over parsed game objects. Emits one line per new
// (type, path, kind, reader file): type \t path \t kind \t file
(() => {
  const seen = new Set();
  const tries = new Map();
  const state = { emit: () => {}, fileOf: () => '' };
  function record(type, path, kind) {
    const k = type + '\t' + path + '\t' + kind;
    const n = (tries.get(k) ?? 0) + 1;
    tries.set(k, n);
    if (n > 200 && n % 97) return;
    const line = k + '\t' + state.fileOf();
    if (seen.has(line)) return;
    seen.add(line);
    state.emit(line);
  }
  const wrapped = new WeakMap();
  const raws = new WeakMap();
  function wrap(target, type, path) {
    if (typeof target !== 'object' || target === null) return target;
    const known = wrapped.get(target);
    if (known) return known;
    const isArray = Array.isArray(target);
    // A spread, entries() and values() read each key's descriptor and then its value;
    // keys() reads only the descriptors. `bulk` is the key whose value comes next, if so.
    let bulk;
    let keysOnly = false;
    const child = (key) => (isArray ? path + '[]' : path ? path + '.' + key : key);
    const proxy = new Proxy(target, {
      get(t, key, receiver) {
        if (key === 'toJSON' && !('toJSON' in t))
          return () => { record(type, path, 'serialized'); return t; };
        if (typeof key === 'symbol') return Reflect.get(t, key, receiver);
        const own = Object.prototype.hasOwnProperty.call(t, key);
        if (!own && key in t) return Reflect.get(t, key, receiver);
        if (isArray && !own) return undefined;
        const p = child(key);
        if (bulk === key) { bulk = undefined; if (!isArray) record(type, p, 'bulk'); }
        else if (!isArray) record(type, p, own ? 'read' : 'read-absent');
        else if (typeof t[key] !== 'object') record(type, p, 'read');
        return wrap(t[key], type, p);
      },
      has(t, key) {
        if (typeof key === 'string' && !isArray) record(type, child(key), 'read');
        return key in t;
      },
      ownKeys(t) {
        if (!isArray) record(type, path, 'keys');
        const keys = Reflect.ownKeys(t);
        bulk = undefined;
        keysOnly = keys.length < 2; // cannot tell: count the value as read
        return keys;
      },
      getOwnPropertyDescriptor(t, key) {
        if (bulk !== undefined) keysOnly = true;
        bulk = keysOnly ? undefined : key;
        return Reflect.getOwnPropertyDescriptor(t, key);
      },
    });
    wrapped.set(target, proxy);
    raws.set(proxy, target);
    wrapped.set(proxy, proxy);
    return proxy;
  }
  /** A table {id: object}: a plain object of wrapped objects. */
  function table(doc, type) {
    const out = {};
    for (const [id, obj] of Object.entries(doc)) out[id] = wrap(obj, type, '');
    return out;
  }
  globalThis.__trace = { state, wrap, table, record, raw: (v) => raws.get(v) ?? v };
})();
