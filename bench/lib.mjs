// Shared helpers for the BlockAuth measurements: a cookie-keeping API client per simulated browser,
// programmatic wallets, JSON-RPC reads and summary statistics. Nothing here invents a value: every
// figure comes from a timed request, a signed message or a transaction receipt.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(BENCH_DIR, '..');
// ethers v6 is already installed with the contract toolchain; no new dependency.
export const { ethers } = createRequire(path.join(ROOT, 'contracts', 'package.json'))('ethers');

/** Reads KEY=VALUE lines of .env.local without printing anything. */
export function readEnvFile(file = path.join(ROOT, '.env.local')) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function writeJson(name, data) {
  const file = path.join(BENCH_DIR, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return file;
}

export function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(BENCH_DIR, name), 'utf8'));
}

/** Where the throwaway bench admin key lives: outside the repository, never printed. */
export const ADMIN_KEY_FILE = process.env.BENCH_ADMIN_KEY_FILE || path.join(os.tmpdir(), 'blockauth-bench-admin.key');

// ---------------------------------------------------------------- statistics

/** Nearest-rank percentile of an ascending array (p in 0..100). */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/** n, mean, sample SD, min, p50, p95, p99 (p99 only from n >= 100), max. */
export function summarize(values) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0) return { n: 0 };
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : null;
  return {
    n, mean, sd, min: xs[0], p50: percentile(xs, 50), p95: percentile(xs, 95),
    p99: n >= 100 ? percentile(xs, 99) : null, max: xs[n - 1],
  };
}

// ---------------------------------------------------------------- JSON-RPC

export async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/** Receipt plus the sent transaction, reduced to the fields the report uses (all from the node). */
export async function txFacts(url, hash) {
  const [r, t] = await Promise.all([rpc(url, 'eth_getTransactionReceipt', [hash]), rpc(url, 'eth_getTransactionByHash', [hash])]);
  if (!r) throw new Error(`no receipt for ${hash}`);
  const gasUsed = BigInt(r.gasUsed);
  const price = BigInt(r.effectiveGasPrice);
  return {
    hash, status: r.status === '0x1' ? 'success' : 'reverted', blockNumber: Number(BigInt(r.blockNumber)),
    from: r.from, to: r.to, type: Number(BigInt(t.type ?? '0x0')), gasLimit: BigInt(t.gas).toString(),
    gasUsed: gasUsed.toString(), effectiveGasPriceWei: price.toString(), costWei: (gasUsed * price).toString(),
  };
}

// ---------------------------------------------------------------- API client

export class ApiError extends Error {
  constructor(status, code, stage) {
    super(`${stage}: HTTP ${status}${code ? ' ' + code : ''}`);
    this.status = status; this.code = code; this.stage = stage;
  }
}

/**
 * One simulated browser: its own cookies and, through the trusted local proxy headers, its own client
 * address (the backend runs with forwarded headers on, as behind nginx in the Docker deployment).
 */
export class Browser {
  constructor({ base, origin, ip, label, timeoutMs = 60000 }) {
    Object.assign(this, { base, origin, ip, label, timeoutMs });
    this.cookies = new Map();
  }

  async request(method, url, body, stage) {
    const headers = {
      'user-agent': `BlockAuth-bench/1 (${this.label})`, origin: this.origin,
      'x-forwarded-for': this.ip, 'x-forwarded-proto': 'https', accept: 'application/json',
    };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && this.cookies.has('XSRF-TOKEN')) headers['x-xsrf-token'] = this.cookies.get('XSRF-TOKEN');
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetch(this.base + url, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    }
    catch (e) {
      const err = new ApiError(0, e.name === 'TimeoutError' ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR', stage);
      err.cause = e;
      throw err;
    }
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0\b/i.test(a.trim())) || value === '';
      if (expired) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    if (res.status >= 400) throw new ApiError(res.status, json?.code ?? null, stage);
    return { status: res.status, json };
  }

  async ensureCsrf() {
    if (this.cookies.has('XSRF-TOKEN')) return 0;
    const t = performance.now();
    await this.request('GET', '/api/auth/csrf', undefined, 'csrf');
    return performance.now() - t;
  }
}

const timed = async (fn) => { const t = performance.now(); const v = await fn(); return [v, performance.now() - t]; };

/**
 * The real sign-in: challenge, signature by the wallet key, verification (which reads the chain), then the
 * first authenticated request. Times are in ms; epoch marks bracket the verify call for matching RPC logs.
 */
export async function signIn(browser, wallet) {
  const t0 = performance.now();
  const csrfMs = await browser.ensureCsrf();
  const [ch, challengeMs] = await timed(() => browser.request('POST', '/api/auth/challenge', { walletAddress: wallet.address }, 'challenge'));
  const [signature, signMs] = await timed(() => wallet.signMessage(ch.json.challenge));
  const verifyStartEpoch = Date.now();
  const [v, verifyMs] = await timed(() => browser.request('POST', '/api/auth/verify',
    { walletAddress: wallet.address, challenge: ch.json.challenge, signature }, 'verify'));
  const verifyEndEpoch = Date.now();
  if (v.status !== 200) throw new ApiError(v.status, v.json?.status ?? 'NOT_SIGNED_IN', 'verify');
  const signInMs = performance.now() - t0;
  const [, sessionCheckMs] = await timed(() => browser.request('GET', '/api/users/me', undefined, 'session-check'));
  return { csrfMs, challengeMs, signMs, verifyMs, signInMs, sessionCheckMs, verifyStartEpoch, verifyEndEpoch };
}

export async function register(browser, wallet) {
  await browser.ensureCsrf();
  const t0 = performance.now();
  const ch = await browser.request('POST', '/api/auth/register/challenge', { walletAddress: wallet.address }, 'register-challenge');
  const signature = await wallet.signMessage(ch.json.challenge);
  const r = await browser.request('POST', '/api/auth/register', { walletAddress: wallet.address, challenge: ch.json.challenge, signature }, 'register');
  return { transactionHash: r.json.transactionHash, role: r.json.role, apiMs: performance.now() - t0 };
}

export async function logout(browser) {
  await browser.ensureCsrf();
  await browser.request('POST', '/api/auth/logout', undefined, 'logout');
}

export function clientIp(group, i) {
  return `10.${group}.${(i >> 8) & 255}.${i & 255}`;
}
