// Transparent JSON-RPC proxy between the backend and the chain node. It forwards every request unchanged and
// appends one line per call (method, call data, start time, duration) to raw_rpc_calls.jsonl, so the chain
// part of a sign-in can be separated from the rest without touching the application.
//   node bench/rpc-proxy.mjs <listen-port> <upstream-url>      e.g. 8547 http://127.0.0.1:8545
// RPC_UPSTREAM in the environment overrides <upstream-url>, so a URL with an API key never sits on a command line.
// While the file bench/.rpc-down exists every call is cut off (connection closed): the outage test uses it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { BENCH_DIR } from './lib.mjs';

const [port = '8547', argUpstream = 'http://127.0.0.1:8545'] = process.argv.slice(2);
const upstream = process.env.RPC_UPSTREAM || argUpstream;
const DOWN = path.join(BENCH_DIR, '.rpc-down');
const log = fs.createWriteStream(path.join(BENCH_DIR, 'raw_rpc_calls.jsonl'), { flags: 'a' });

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const startEpoch = Date.now();
  const t = performance.now();
  if (fs.existsSync(DOWN)) {
    log.write(JSON.stringify({ startEpoch, ms: 0, error: 'OUTAGE_TEST' }) + '\n');
    return req.socket.destroy();
  }
  try {
    const up = await fetch(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const out = Buffer.from(await up.arrayBuffer());
    const ms = performance.now() - t;
    res.writeHead(up.status, { 'content-type': 'application/json' }).end(out);
    let calls = [];
    try { const j = JSON.parse(body); calls = Array.isArray(j) ? j : [j]; } catch { /* not JSON */ }
    for (const c of calls) {
      const p = c.params?.[0];
      log.write(JSON.stringify({ startEpoch, ms, method: c.method, data: typeof p === 'object' && p ? p.data ?? p.input ?? null : null }) + '\n');
    }
  }
  catch (e) {
    res.writeHead(502).end();
    log.write(JSON.stringify({ startEpoch, ms: performance.now() - t, error: e.name }) + '\n');
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`rpc-proxy ${port} -> ${new URL(upstream).host}`));
