// Wires everything together and serves the page: on 127.0.0.1, or to the local network with --lan.
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createConfigWatch, shownChanges } from './config-changes.mjs';
import { createDigest } from './digest.mjs';
import { createOvernight } from './overnight.mjs';
import { createServedLog } from './served.mjs';
import { createReadLog } from './reads.mjs';
import { createReplaySource } from './replay-source.mjs';
import { createBridgeSource } from './replay-bridge.mjs';
import { createStatic } from './static.mjs';
import { ASK_CSP, askPage, createAccess, lanAddresses, loadAccessKey } from './access.mjs';
import { buildTools, createMcpServer } from './mcp-server.mjs';
import { answerMcp } from './mcp-http.mjs';
import { createStatsSource } from './stats-source.mjs';
import { createTasksSource, TASK_DAYS } from './tasks.mjs';
import { createHistory } from './history.mjs';
import { ROOT, HELP, VERSION, TESTED_OPENCODE, isUntestedOpencode, UserError, parseArgs, loadConfig } from './config.mjs';
import { openDb } from './db.mjs';
import { createLogTail } from './logtail.mjs';
import { createPending, withPending } from './pending.mjs';
import { clip, createRedactor } from './redact.mjs';
import { configFiles, createProjectMcp, loadOpencodeConfig, outputTokenMaxFrom } from './opencode-config.mjs';
import { createEnvironment } from './environment.mjs';
import { createGitProbe } from './git.mjs';
import { createLeftoverProbe } from './leftovers.mjs';
import { createProcessProbe } from './process.mjs';
import { createMonitor } from './monitor.mjs';
import { createNotifier, testNotify } from './notify.mjs';
import { createCostSource } from './costs.mjs';
import { loadTranslator } from './format.mjs';
import { existsSync } from 'node:fs';
import { buildSetupReport, formatSetupReport } from './setup.mjs';

// The page shows what your agent is doing: this machine only, unless you open it yourself.
export const HOST = '127.0.0.1';
export const EVERY_INTERFACE = '0.0.0.0';

/** Where the access key is kept: beside the history, out of the repository. */
export const accessKeyFile = cfg => join(dirname(resolve(ROOT, cfg.history.file)), 'access-key');

/** --access-key: the addresses to open on another device, with the key. Printed only when asked. */
function runAccessKey(cfg) {
  const key = loadAccessKey(accessKeyFile(cfg));
  const addresses = lanAddresses();
  if (!cfg.lan) console.log('The monitor answers this machine only. Start it with --lan (or set "lan": true in config.json) to open it to your local network.');
  if (!addresses.length) console.log('This machine has no address on a local network right now.');
  for (const address of addresses) console.log(`http://${address}:${cfg.port}/?key=${key}`);
  // The same key lets an assistant on another machine use the MCP tools at /mcp.
  if (addresses.length) {
    console.log('\nFor Claude Code on another machine of the network (the MCP tools, read-only):');
    for (const address of addresses) console.log(`claude mcp add --transport http opencode-monitor http://${address}:${cfg.port}/mcp --header "Authorization: Bearer ${key}"`);
  }
  console.log(`The key is kept in ${accessKeyFile(cfg)}. Delete that file and start the monitor again for a new one; devices that had the old one must ask again.`);
}

/** Sends this week's summary now, from the real figures, and says how Discord answered. */
async function testDigest(cfg) {
  if (!cfg.notify.discord.webhookUrl) return 'no webhookUrl in config';
  if (!existsSync(join(cfg.dataDir, 'opencode.db'))) return 'no OpenCode database to summarise';
  const db = openDb(cfg.dataDir);
  try {
    const opencode = loadOpencodeConfig(cfg.opencodeConfigDir);
    const stats = createStatsSource({ db, log: createLogTail(join(cfg.dataDir, 'log', 'opencode.log')), cfg, redact: createRedactor(cfg.redact), mcpServers: opencode.mcp, projectMcp: createProjectMcp(), modelLimits: opencode.limits, modelReserves: opencode.reserves, compactionSettings: opencode.compaction, outputTokenMax: outputTokenMaxFrom(), permissionRules: () => loadOpencodeConfig(cfg.opencodeConfigDir).permissions });
    const t = loadTranslator(cfg.lang);
    const notifier = createNotifier(cfg.notify, t, undefined, { quiet: true });
    createDigest({ cfg: cfg.notify, stats, send: notifier.send, t }).sendNow();
    const deadline = Date.now() + 15_000;
    while (notifier.recent()[0].discord === 'sending' && Date.now() < deadline) await new Promise(done => setTimeout(done, 200));
    const outcome = notifier.recent()[0].discord;
    return outcome === 'sending' ? 'no answer' : outcome;
  } finally {
    db.close();
  }
}

/** --help, --version, --autostart: answered without reading any settings. */
async function ranWithoutConfig(args) {
  if (args.help) {
    console.log(HELP);
  } else if (args.version) {
    console.log(VERSION ?? 'unknown');
  } else if (args.autostart) {
    const { autostart } = await import('./autostart.mjs');
    console.log(await autostart(args.autostart, { root: ROOT, args }));
  } else {
    return false;
  }
  return true;
}

async function runTestNotify(cfg) {
  for (const [channel, outcome] of await testNotify(cfg.notify, loadTranslator(cfg.lang))) console.log(`${channel}: ${outcome}`);
  if (process.platform === 'win32' && cfg.notify.desktop) {
    console.log('No pop-up on Windows? Check Do not disturb / Focus, and look in the notification centre (Win+N).');
  }
  if (cfg.notify.weekly.enabled) console.log(`weekly summary / Discord: ${await testDigest(cfg)}`);
}

function runDoctor(cfg) {
  // Works without a database too: saying that it is missing is the point.
  const found = existsSync(join(cfg.dataDir, 'opencode.db'));
  const doctorDb = found ? openDb(cfg.dataDir) : null;
  const oc = loadOpencodeConfig(cfg.opencodeConfigDir);
  const log = createLogTail(join(cfg.dataDir, 'log', 'opencode.log'));
  log.poll();
  const opencodeVersion = log.opencodeVersion() ?? doctorDb?.recentSessions(0, 1)[0]?.version ?? null;
  console.log(formatSetupReport(buildSetupReport({ cfg, opencode: oc, db: doctorDb, opencodeVersion }), loadTranslator(cfg.lang), cfg.lang));
  doctorDb?.close();
}

function historyLine(cfg, sample) {
  if (!cfg.history.enabled) return 'off';
  if (sample) return 'in memory only';
  return `${resolve(ROOT, cfg.history.file)} (kept ${cfg.history.retentionDays} days)`;
}

function announce(cfg, db, sample) {
  const channels = [cfg.notify.desktop && 'desktop', cfg.notify.discord.webhookUrl && 'Discord'].filter(Boolean);
  const version = VERSION ? ` ${VERSION}` : '';
  const notifications = channels.length ? `${channels.join(' + ')} on ${cfg.notify.on.join(', ')}` : 'off';
  console.log(`opencode-monitor${version}: http://${HOST}:${cfg.port}`);
  console.log(`  reading ${db.path} (read-only)${sample ? ' — SAMPLE DATA' : ''}`);
  console.log(`  history: ${historyLine(cfg, sample)}`);
  if (cfg.lan) {
    const addresses = lanAddresses().map(address => `http://${address}:${cfg.port}`);
    console.log(`  open to the local network: ${addresses.join(', ') || 'no address right now'} (each device needs the access key: node server.mjs --access-key)`);
  }
  console.log(`  notifications: ${notifications}`);
}

export const JSON_TYPE = 'application/json; charset=utf-8';
export const BASE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

/** A file of the page, or 404. */
export async function servePage(lookup, path, res) {
  const found = await lookup(path).catch(() => null);
  if (!found) {
    res.writeHead(404, BASE_HEADERS).end('Not found');
    return;
  }
  // Built assets have content hashes in their names and may be cached; the rest may not.
  const cache = path.startsWith('/_next/static/') ? 'public, max-age=31536000, immutable' : 'no-store';
  res.writeHead(200, {
    ...BASE_HEADERS,
    'cache-control': cache,
    'content-type': found.type,
    'referrer-policy': 'no-referrer',
    ...(found.csp ? { 'content-security-policy': found.csp } : {}),
  }).end(found.body);
}

/** An address of the API: its JSON, or for one that has `unavailable`, a 503 when it throws. */
export function answerRoute(route, query, res) {
  let body;
  try {
    body = route.body(query);
  } catch (err) {
    if (!route.unavailable) throw err;
    console.warn(`${route.unavailable[0]}: ${err.code ?? err.message}`);
    res.writeHead(503, BASE_HEADERS).end(route.unavailable[1]);
    return;
  }
  res.writeHead(200, { ...BASE_HEADERS, 'content-type': JSON_TYPE }).end(body);
}

/**
 * Who may ask, before anything is answered: the request's URL when it may, else null with the
 * answer already sent (403 under another name or method, 302 to remember a key, 401 to ask).
 */
export function admit(req, res, access) {
  // Refuse requests that reached us under another name (DNS rebinding from a web page).
  const toMcp = req.url === '/mcp' || req.url.startsWith('/mcp?');
  if (!access.hosts.has(String(req.headers.host).toLowerCase()) || (req.method !== 'GET' && !toMcp)) {
    res.writeHead(403).end();
    return null;
  }
  const url = new URL(req.url, `http://${HOST}`);
  // Another device of the network: let in with the key, remembered by a cookie.
  const who = access.check(req, url);
  if (who.redirect) {
    res.writeHead(302, { ...BASE_HEADERS, location: who.redirect, 'set-cookie': who.cookie, 'referrer-policy': 'no-referrer' }).end();
    return null;
  }
  if (who.ask) {
    const page = url.pathname === '/' || url.pathname === '/index.html';
    res.writeHead(401, { ...BASE_HEADERS, 'content-type': page ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', 'content-security-policy': ASK_CSP, 'referrer-policy': 'no-referrer' })
      .end(page ? askPage(who.wrong) : 'The access key is needed.');
    return null;
  }
  return { toMcp, url };
}

// Options that do one thing and are done, in the order they are looked at.
const ONE_OFF = [['testNotify', runTestNotify], ['doctor', runDoctor], ['accessKey', runAccessKey]];

/** The config to run with; for --sample, generated data and its own fake OpenCode config. */
async function settingsFor(args) {
  if (args.sample) {
    const { buildSample } = await import('../scripts/make-sample.mjs');
    args.dataDir = buildSample(join(ROOT, 'sample'));
    args.assumeRunning = true;
    args.noNotify = true;
  }
  const cfg = loadConfig(args);
  if (args.sample) {
    // The sample directory carries its own fake OpenCode config; never mix in the real one.
    cfg.opencodeConfigDir = cfg.dataDir;
    cfg.services = [];
  }
  return cfg;
}

/**
 * @returns {Promise<{port: number, close: () => Promise<void>}|undefined>} the running monitor,
 *   or nothing for the options that print something and are done
 */
export async function main(argv) {
  const args = parseArgs(argv);
  if (await ranWithoutConfig(args)) return;
  const cfg = await settingsFor(args);
  const oneOff = ONE_OFF.find(([option]) => args[option]);
  if (oneOff) return oneOff[1](cfg);
  if (args.centralInit || args.centralToken || args.centralReadKey) {
    // OpenCode Central hub, one-off: the hub's keys, or a machine's token. Printed once, never kept in clear.
    const { initHubKeys, issueToken, issueReadKey } = await import('./central/tokens.mjs');
    const dir = resolve(ROOT, cfg.central.dir);
    if (args.centralInit) {
      const keys = initHubKeys(dir);
      console.log(`${keys.created ? 'Made' : 'Already had'} the hub key pair in ${dir}.`);
      console.log(`public key (put it in each machine's config, central.publicKey): ${keys.publicKey}`);
    }
    if (args.centralToken) {
      const token = issueToken(dir, args.centralToken);
      console.log(`New token for "${args.centralToken}" (any older one no longer works). Shown once; put it in that machine's central.token:`);
      console.log(`token: ${token}`);
    }
    if (args.centralReadKey) {
      const key = issueReadKey(dir, args.centralReadKey);
      console.log(`New read key "${args.centralReadKey}" for /mcp and /mcp-llama (any older one of that name no longer works). Shown once:`);
      console.log(`read key: ${key}`);
    }
    return undefined;
  }
  if (args.central) {
    // OpenCode Central hub: every machine's figures, one monitor each, behind /ingest (src/central/hub.mjs).
    const { startHub } = await import('./central/hub.mjs');
    return startHub(cfg);
  }
  if (args.agent) {
    // OpenCode Central agent: no page, no notifications; runs until stopped (src/central/agent.mjs).
    const { startAgent } = await import('./central/agent.mjs');
    await startAgent(cfg);
    console.log(`opencode-monitor agent: sending this machine's figures as "${cfg.central.machine}" to ${cfg.central.url}`);
    return undefined;
  }

  const db = openDb(cfg.dataDir);
  // What OpenCode 2 waits for you to allow, asked of OpenCode itself; kept beside the history.
  // Not for a 1.x database (its log says it), nor for --sample.
  const pending = db.v2 && !args.sample
    ? createPending({ ...cfg.opencodeApi, file: cfg.history.enabled ? join(dirname(resolve(ROOT, cfg.history.file)), 'prompts.jsonl') : null, retentionDays: cfg.history.retentionDays, redact: createRedactor(cfg.redact) })
    : null;
  const log = withPending(createLogTail(join(cfg.dataDir, 'log', 'opencode.log')), pending);
  const probe = createProcessProbe(cfg.processNames, { enabled: cfg.processCheck });
  const opencode = loadOpencodeConfig(cfg.opencodeConfigDir, args.sample ? { XDG_CACHE_HOME: cfg.dataDir } : process.env);
  // Long prompt reads seen in the servers' slots, kept beside the history (made below).
  const environment = createEnvironment({ cfg, opencode, log, probe, onRead: read => reads.record(read) });
  // Off for --sample: fake sessions name directories that may exist on this machine.
  const projectMcp = args.sample ? null : createProjectMcp();
  const git = createGitProbe({ enabled: cfg.work.git });
  // Off for --sample: fake sessions must never be matched against real processes.
  const leftovers = createLeftoverProbe({ enabled: cfg.work.processes && !args.sample, ignoreNames: cfg.processNames });
  const monitor = createMonitor({
    db, log, cfg, probe, environment, git, leftovers, projectMcp, pending,
    redact: createRedactor(cfg.redact),
    modelLimits: opencode.limits,
    modelReserves: opencode.reserves,
    compactionSettings: opencode.compaction,
    outputTokenMax: outputTokenMaxFrom(),
    mcpNames: opencode.mcp.map(server => server.name),
  });
  // Sample runs keep their history in memory so fake sessions never land in the real file.
  const history = createHistory({ ...cfg.history, file: args.sample ? null : resolve(ROOT, cfg.history.file) });
  // Kept beside the history and with it: off with it, in memory for --sample (whose config is fake).
  const keep = cfg.history.enabled && !args.sample;
  const kept = name => (keep ? join(dirname(resolve(ROOT, cfg.history.file)), name) : null);
  // What was told of the budget, kept beside the history so a restart neither repeats nor misses it.
  const notify = createNotifier(cfg.notify, loadTranslator(cfg.lang), undefined, { budgetFile: kept('budget.json') });
  const configWatch = createConfigWatch({
    files: () => (args.sample ? [] : configFiles(cfg.opencodeConfigDir, monitor.directories())),
    file: kept('config-changes.jsonl'),
    seenFile: kept('config-seen.json'),
    retentionDays: cfg.history.retentionDays,
  });

  // Which model each server had loaded, and when, kept beside the history.
  const served = createServedLog({ file: kept('served.jsonl'), retentionDays: cfg.history.retentionDays });
  const reads = createReadLog({ file: kept('reads.jsonl'), retentionDays: cfg.history.retentionDays });
  const stats = createStatsSource({ db, log, cfg, redact: createRedactor(cfg.redact), mcpServers: opencode.mcp, projectMcp, modelLimits: opencode.limits, modelReserves: opencode.reserves, compactionSettings: opencode.compaction, outputTokenMax: outputTokenMaxFrom(), permissionRules: () => loadOpencodeConfig(cfg.opencodeConfigDir).permissions, configChangedAt: since => configWatch.list(since).map(c => c.t), servedAt: served.servedAt, longReads: reads.between });
  const replay = createReplaySource({ db, log, cfg, redact: createRedactor(cfg.redact), projectMcp, modelLimits: opencode.limits, modelReserves: opencode.reserves, compactionSettings: opencode.compaction, outputTokenMax: outputTokenMaxFrom() });
  const bridge = createBridgeSource({ db, replay });
  // Not for --sample: a summary of fake sessions has no business in a real channel.
  const digest = args.sample ? null : createDigest({ cfg: cfg.notify, stats, send: notify.send, t: loadTranslator(cfg.lang), stateFile: kept('weekly.json') });
  const historyCount = () => (cfg.history.enabled ? history.count : null);
  const redactCosts = createRedactor(cfg.redact);
  const costs = createCostSource({ db, cfg, show: (text, max) => clip(redactCosts(String(text ?? '')), max) });
  // Read only with a budget to hold it to, and never for --sample: fake costs to a real channel.
  const watchBudget = !args.sample && (cfg.budget.daily > 0 || cfg.budget.monthly > 0);

  let latest = '{}';
  let lastSnap = null; // what the page shows now, for opencode_now at /mcp
  let liveStates = new Map(); // session id -> its state on the Now tab, from the latest reading
  const redactTasks = createRedactor(cfg.redact);
  const tasks = createTasksSource({ db, show: (text, max) => clip(redactTasks(String(text ?? '')), max), liveState: id => liveStates.get(id) ?? null });
  // Not for --sample, as the weekly summary: fake sessions have no business in a real channel.
  const overnight = createOvernight({ cfg, history, tasks, send: args.sample ? null : notify.send, t: loadTranslator(cfg.lang), stateFile: kept('overnight.json') });
  const clients = new Set();
  await probe.refresh();
  const lookup = createStatic(ROOT);
  const tick = () => {
    // Background checks; each keeps its own interval and the snapshot uses the latest results.
    probe.refresh();
    environment.refresh();
    git.refresh(monitor.directories());
    leftovers.refresh(monitor.backgroundCalls());
    const snap = monitor();
    lastSnap = snap;
    liveStates = new Map(snap.sessions.map(s => [s.id, s.state]));
    configWatch.check(snap.now);
    digest?.check(snap.now);
    overnight.check(snap.now);
    for (const m of snap.environment?.models ?? []) if (m.settings?.status === 'ok') served.record(m.name, m.settings, snap.now);
    if (!snap.stale) {
      notify(snap.sessions, snap.now);
      if (cfg.notify.environment && snap.environment?.checkedAt) notify.environment(snap.environment, snap.now);
      if (watchBudget) notify.budget(costs(snap.now).budget, snap.now);
      history.record(snap.sessions, snap.now);
    }
    latest = JSON.stringify({ ...snap, historyCount: historyCount(), build: lookup.buildId(), version: VERSION, opencodeTested: TESTED_OPENCODE, opencodeUntested: isUntestedOpencode(snap.opencodeVersion) === true });
    for (const res of clients) res.write(`data: ${latest}\n\n`);
  };
  let timer = null;

  const shown = { redact: createRedactor(cfg.redact), configDir: cfg.opencodeConfigDir };
  // What each address answers with, as JSON text. `unavailable`: said instead when it throws.
  const api = {
    '/api/state': { body: () => latest },
    '/api/stats': {
      body: query => JSON.stringify(stats(Number(query.get('days')), query.get('session'), query.get('split'))),
      unavailable: ['Stats failed', 'Stats are not available right now.'],
    },
    '/api/setup': {
      body: () => JSON.stringify(buildSetupReport({ cfg, opencode, db, pending: pending?.status() ?? null, opencodeVersion: monitor.opencodeVersion(), running: probe.running, historyCount: historyCount(), notifications: notify.recent() })),
      unavailable: ['Setup report failed', 'The setup report is not available right now.'],
    },
    '/api/history': {
      body: query => JSON.stringify(history.page({
        before: query.get('before'),
        after: query.get('after'),
        limit: query.get('limit') ?? 100,
        session: query.get('session'),
        attention: query.get('attention') === '1',
      })),
    },
    '/api/history/sessions': { body: () => JSON.stringify(history.sessions()) },
    // One session to play back; null for an id that is not one.
    '/api/replay': {
      body: query => JSON.stringify(replay(query.get('session'))),
      unavailable: ['Replay failed', 'The replay is not available right now.'],
    },
    // The sessions there is something to play back: the last 30 days, as Stats lists them.
    '/api/replay/sessions': {
      body: () => JSON.stringify(stats(30).sessions),
      unavailable: ['Replay list failed', 'The list of sessions is not available right now.'],
    },
    // The days with something to play back, and every session of one day, each as its own replay.
    '/api/replay/days': {
      body: () => JSON.stringify(bridge.days()),
      unavailable: ['Replay days failed', 'The list of days is not available right now.'],
    },
    '/api/replay/bridge': {
      body: query => JSON.stringify(bridge.bridge(query.get('day'))),
      unavailable: ['Bridge replay failed', 'The replay is not available right now.'],
    },
    // Every top-level session of a period by project, how it ended, and its plan.
    '/api/tasks': {
      body: query => JSON.stringify(tasks(TASK_DAYS.includes(Number(query.get('days'))) ? Number(query.get('days')) : 7)),
      unavailable: ['Tasks failed', 'The list of tasks is not available right now.'],
    },
    // The latest night: what each session did while you were away, and how it stopped.
    '/api/overnight': {
      body: () => JSON.stringify(overnight.report()),
      unavailable: ['Overnight report failed', 'The overnight report is not available right now.'],
    },
    // What the agent cost, by day, month, model and session, and against the budget.
    '/api/costs': {
      body: () => JSON.stringify(costs()),
      unavailable: ['Cost report failed', 'The cost report is not available right now.'],
    },
    '/api/config-changes': {
      body: query => {
        const days = Math.min(30, Math.max(1, Number(query.get('days')) || 30));
        return JSON.stringify(shownChanges(configWatch.list(Date.now() - days * 86_400_000), shown));
      },
    },
  };
  // The MCP tools at /mcp, for an assistant on another machine: the same tools as mcp.mjs, the
  // same key as the page. Read-only, like everything here.
  const mcp = createMcpServer({
    version: VERSION ?? '0',
    tools: buildTools({
      stats, opencode, cfg, t: loadTranslator('en'), configChanges: configWatch, redact: createRedactor(cfg.redact), outputTokenMax: outputTokenMaxFrom(),
      opencodeVersion: () => monitor.opencodeVersion(),
      mcpDisconnected: () => log.mcpDisconnected(),
      currentModel: () => loadOpencodeConfig(cfg.opencodeConfigDir).model,
      tasks,
      overnight,
      costs,
      live: () => lastSnap ?? monitor(),
      modelServers: () => monitor.environmentView?.() ?? [],
    }),
  });
  const access = createAccess({ lan: cfg.lan, port: cfg.port, key: cfg.lan ? loadAccessKey(accessKeyFile(cfg)) : undefined });
  // The monitor's own page may call /mcp from a browser; a page anywhere else may not.
  const origins = new Set([...access.hosts].map(host => `http://${host}`));
  const server = createServer(async (req, res) => {
    const admitted = admit(req, res, access);
    if (!admitted) return;
    const { toMcp, url } = admitted;
    const { pathname: path, searchParams: query } = url;
    if (toMcp) {
      await answerMcp(req, res, mcp, origins);
    } else if (path === '/api/events') {
      res.writeHead(200, { ...BASE_HEADERS, 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
      res.write(`data: ${latest}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else if (Object.hasOwn(api, path)) {
      answerRoute(api[path], query, res);
    } else {
      await servePage(lookup, path, res);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', err => reject(err.code === 'EADDRINUSE'
      ? new UserError(`Port ${cfg.port} is already in use. Pass --port <n> or set "port" in config.json.`)
      : err));
    server.listen(cfg.port, cfg.lan ? EVERY_INTERFACE : HOST, resolve);
  });
  // Only now, with the port ours: a second monitor that cannot have it must not have sent
  // notifications, recorded history or config changes before finding out (a change was
  // recorded twice so, by a monitor started while another ran).
  tick();
  timer = setInterval(tick, cfg.pollMs);
  announce(cfg, db, args.sample);

  return {
    port: cfg.port,
    /** Stops polling, ends open page connections, and lets go of the port and the database. */
    close: async () => {
      clearInterval(timer);
      for (const res of clients) res.end();
      server.closeAllConnections();
      await new Promise(done => server.close(done));
      db.close();
    },
  };
}
