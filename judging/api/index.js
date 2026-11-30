// Vercel entry point. Every /api/* request is rewritten here (see vercel.json) and handed to the
// same request handler that runs on Cloudflare, with a Turso database standing in for D1.
import { createClient } from '@libsql/client';
import worker from '../src/worker.js';
import { d1 } from '../src/d1-libsql.js';

let env = null;

function getEnv() {
  if (env) return env;
  const url = process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL;
  if (!url) return null;
  const authToken = process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN;
  env = { DB: d1(createClient({ url, authToken })), SETUP_CODE: process.env.SETUP_CODE };
  return env;
}

export default {
  async fetch(request) {
    // vercel.json passes the original path as ?__p= so routing works however the rewrite is applied.
    const url = new URL(request.url);
    const p = url.searchParams.get('__p');
    if (p !== null) {
      url.searchParams.delete('__p');
      url.pathname = '/api/' + p.replace(/^\/+/, '');
      const hasBody = !['GET', 'HEAD'].includes(request.method);
      request = new Request(url, { method: request.method, headers: request.headers, body: hasBody ? await request.arrayBuffer() : undefined });
    }
    const e = getEnv();
    if (!e) {
      return Response.json(
        { error: 'The database is not connected yet. Add a Turso database to this Vercel project (see the README).' },
        { status: 503 }
      );
    }
    return worker.fetch(request, e);
  },
};
