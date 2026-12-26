// Opening OpenCode's database while another program holds a lock on it waits a little instead of failing at once:
// two programs starting together at logon (the page and the agent) must not end one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.mjs';

function makeDb(dir) {
  const db = new DatabaseSync(join(dir, 'opencode.db'));
  db.exec(`pragma journal_mode = delete;
    create table session (id text primary key, parent_id text, directory text, title text, time_created int, time_updated int);
    create table message (id text primary key, session_id text, time_created int, time_updated int, data text);
    create table part (id text primary key, message_id text, session_id text, time_created int, time_updated int, data text);`);
  db.close();
}

// Another process takes an exclusive lock, says so, and lets go after holdMs.
function holdLock(path, holdMs) {
  const code = `const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('begin exclusive');
    process.stdout.write('locked\\n');
    const end = Date.now() + Number(process.argv[2]);
    while (Date.now() < end) {}
    db.exec('commit'); db.close();`;
  const child = spawn(process.execPath, ['-e', code, path, String(holdMs)], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise(resolve => child.stdout.once('data', () => resolve(child)));
}

test('a database locked for a moment by another program is opened once the lock is gone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ocm-busy-'));
  makeDb(dir);
  const child = await holdLock(join(dir, 'opencode.db'), 800);
  const exited = new Promise(resolve => child.once('exit', resolve));
  let opened = null;
  let error = null;
  const started = Date.now();
  try {
    opened = openDb(dir);
  } catch (err) {
    error = err;
  }
  const waited = Date.now() - started;
  await exited;
  opened?.close?.();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows: a failed open may still hold the file */ }
  assert.equal(error, null, `opened without error (got: ${error?.message})`);
  assert.ok(opened, 'opened');
  assert.ok(waited >= 200, 'it waited for the lock');
});
