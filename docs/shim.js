// Loaded before the dashboard script. Routes its "api/..." requests to gate.js (decrypted data, encrypted edits).
(function () {
  let unlock;
  const gate = (window.__gate = { ready: new Promise((r) => (unlock = r)) });
  gate.unlock = () => unlock();
  const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!/^api\//.test(url)) return realFetch(input, opts);
    await gate.ready;
    try {
      if (url === 'api/data') return json(200, await gate.getData());
      if (url === 'api/chat') return json(503, { error: 'Ask Claude only works on the tailnet dashboard.' });
      const r = await gate.send(url, opts.body ? JSON.parse(opts.body) : {});
      return json(r.status, r.json || {});
    } catch (e) {
      return json(502, { error: e.message || 'network error' });
    }
  };
})();
