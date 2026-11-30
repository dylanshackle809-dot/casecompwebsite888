// Runs the Vercel entry point (api/index.js) locally against a SQLite file, to test the Turso adapter.
// Usage: node test/serve-vercel-local.mjs   then   BASE=http://127.0.0.1:8788 node test/api.smoke.mjs
import http from 'node:http';
import { readFileSync, rmSync } from 'node:fs';

const vars = Object.fromEntries(
  readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
);
const dbFile = new URL('../.wrangler/vercel-local.db', import.meta.url);
rmSync(dbFile, { force: true });
process.env.TURSO_DATABASE_URL = dbFile.href;
process.env.SETUP_CODE = vars.SETUP_CODE;
const { default: handler } = await import('../api/index.js');

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request('http://127.0.0.1:8788' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    const out = await handler.fetch(request);
    const headers = {};
    out.headers.forEach((v, k) => (headers[k] = v));
    const cookies = out.headers.getSetCookie?.() || [];
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(out.status, headers);
    res.end(Buffer.from(await out.arrayBuffer()));
  })
  .listen(8788, '127.0.0.1', () => console.log('Vercel adapter on http://127.0.0.1:8788'));
