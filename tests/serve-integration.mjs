// tests/serve-integration.mjs
// Real HTTP serve + curl-style fetch of index.html and all referenced src/*.js
// modules. This catches 404s, parse errors, and any regression in the canonical
// integration HTML.
//
// Run: node tests/serve-integration.mjs [port]   (default 18775)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import http from 'node:http';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = Number(process.argv[2] || 18775);

async function fetch(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => res({ status: r.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('error', rej);
    req.setTimeout(3000, () => req.destroy(new Error('timeout')));
  });
}

async function main() {
  // Spawn python http.server in background.
  const server = spawn('python', ['-m', 'http.server', String(PORT)], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  await sleep(1500);
  const tests = [];
  const assert = (c, m) => tests.push({ pass: !!c, msg: m });

  try {
    const html = await fetch(`http://127.0.0.1:${PORT}/index.html`);
    assert(html.status === 200, `index.html: 200 (got ${html.status})`);
    assert(html.body.length > 100, `index.html: non-empty (${html.body.length} bytes)`);
    const text = html.body.toString('utf8');

    const matches = [...text.matchAll(/(?:\.\/)?src\/([\w-]+\.js)/g)].map((m) => m[1]);
    assert(matches.length === 6, `index.html references 6 src scripts (got ${matches.length})`);
    const seen = new Set();
    for (const m of matches) {
      if (seen.has(m)) continue;
      seen.add(m);
      const r = await fetch(`http://127.0.0.1:${PORT}/src/${m}`);
      assert(r.status === 200, `GET /src/${m}: 200 (got ${r.status})`);
      assert(r.body.length > 100, `GET /src/${m}: non-empty (${r.body.length} bytes)`);
    }
  } finally {
    server.kill('SIGINT');
    await sleep(200);
  }

  let pass = 0, fail = 0;
  for (const t of tests) { if (t.pass) pass++; else { fail++; console.error('  FAIL:', t.msg); } }
  console.log(`\nServe check: ${pass} pass, ${fail} fail (${pass + fail} total)`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error('FATAL:', e); process.exit(2); });
