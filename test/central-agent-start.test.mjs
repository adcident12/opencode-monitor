// Agent start: a failure at start (OpenCode's database busy at logon, say) is written to the agent's errors.log and
// tried again a few times instead of ending the agent without a word; a wrong config is not tried again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAgent, agentDir, noteError } from '../src/central/agent.mjs';
import { generateHubKeys } from '../src/central/seal.mjs';
import { DEFAULTS } from '../src/config.mjs';

const keys = generateHubKeys();

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'ocm-start-'));
  const cfg = structuredClone(DEFAULTS);
  Object.assign(cfg, { dataDir: dir });
  cfg.history = { ...cfg.history, file: join(dir, 'data', 'history.jsonl') };
  cfg.central = { url: 'http://hub.test:4317', machine: 'box-1', token: 't0k', publicKey: keys.publicKey, everyMs: 10_000 };
  return { dir, cfg };
}

const lines = cfg => {
  const file = join(agentDir(cfg), 'errors.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
};

test('a start that fails is logged and tried again until it works', async () => {
  const { dir, cfg } = setup();
  let calls = 0;
  const waits = [];
  const api = { cycle() {} };
  try {
    const got = await startAgent(cfg, {
      run: () => { calls++; if (calls < 3) throw new Error('database is locked'); return api; },
      sleep: async ms => { waits.push(ms); },
      tries: 5, waitMs: 30_000,
    });
    assert.equal(got, api);
    assert.equal(calls, 3);
    assert.deepEqual(waits, [30_000, 30_000]);
    const logged = lines(cfg);
    assert.equal(logged.length, 2);
    assert.match(logged[0], /^\d{4}-\d\d-\d\dT.*start failed \(try 1 of 5\): database is locked$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a start that keeps failing gives up after the last try, every try logged', async () => {
  const { dir, cfg } = setup();
  try {
    await assert.rejects(startAgent(cfg, { run: () => { throw new Error('database is locked'); }, sleep: async () => {}, tries: 3 }),
      /database is locked/);
    assert.equal(lines(cfg).length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a wrong config is logged once and not tried again', async () => {
  const { dir, cfg } = setup();
  cfg.central.machine = 'Not A Name!';
  let calls = 0;
  try {
    await assert.rejects(startAgent(cfg, { run: () => { calls++; }, sleep: async () => {}, tries: 3 }));
    assert.equal(calls, 0);
    assert.equal(lines(cfg).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the same error again is not written twice in a row', () => {
  const { dir, cfg } = setup();
  try {
    const at = agentDir(cfg);
    noteError(at, 'hub unreachable');
    noteError(at, 'hub unreachable');
    noteError(at, 'other');
    assert.equal(lines(cfg).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
