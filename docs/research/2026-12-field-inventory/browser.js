(() => {
  const { state, table } = globalThis.__trace;
  const pending = [];
  state.emit = (line) => { if (globalThis.__traceOut) globalThis.__traceOut(line); else pending.push(line); };
  state.fileOf = () => {
    const limit = Error.stackTraceLimit; Error.stackTraceLimit = 14;
    const stack = new Error().stack.split('\n').slice(1); Error.stackTraceLimit = limit;
    for (const f of stack) {
      const m = f.match(/https?:\/\/[^/]+\/((?:src|js|public)\/[^?:)]+)/);
      if (m) return m[1];
    }
    return '?';
  };
  const json = Response.prototype.json;
  Response.prototype.json = async function () {
    const doc = await json.call(this);
    const m = this.url.match(/current\/Objects\/(\w+)\.json/);
    return m ? table(doc, m[1]) : doc;
  };
})();
