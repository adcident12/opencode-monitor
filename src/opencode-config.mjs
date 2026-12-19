// Reads the few facts the monitor needs from OpenCode's own config: model context limits,
// MCP server names, and model server addresses. Those files also hold API keys and MCP
// credentials; nothing else is kept, and nothing read here is ever written anywhere.
import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isSafeLocalPath } from './git.mjs';

const PROJECT_CONFIG_FILES = ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')];
const PROJECT_CONFIG_MAX_BYTES = 256 * 1024;
const MAX_NAME = 64;

/** Where the comment starting at `i` ends, or `i` itself when no comment starts there. */
function commentEnd(text, i) {
  if (text.startsWith('//', i)) {
    const end = text.indexOf('\n', i);
    return end === -1 ? text.length : end;
  }
  if (text.startsWith('/*', i)) {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? text.length : end + 2;
  }
  return i;
}

/** Past any space and comments from `j`. */
function skipBlank(text, j) {
  for (;;) {
    while (j < text.length && /\s/.test(text[j])) j++;
    const end = commentEnd(text, j);
    if (end === j) return j;
    j = end;
  }
}

/** Just past the closing quote of the string that opens at `i`. */
function stringEnd(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
  return j + 1;
}

/** A comma with only space and comments between it and the closing bracket. */
function isTrailingComma(text, i) {
  const next = text[skipBlank(text, i + 1)];
  return next === '}' || next === ']';
}

// JSON with // and /* */ comments and trailing commas -> plain JSON.
export function stripJsonc(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const end = ch === '"' ? stringEnd(text, i) : commentEnd(text, i);
    if (ch === '"') out += text.slice(i, end);
    else if (end === i && !(ch === ',' && isTrailingComma(text, i))) out += ch;
    i = Math.max(end, i + 1);
  }
  return out;
}

/** A token limit as the config gives it, or null when it is missing or not a positive number. */
const limitOf = value => (Number.isFinite(value) && value > 0 ? value : null);

function collectLimits(limits, providers, reserves = new Map()) {
  for (const [providerId, provider] of Object.entries(providers ?? {})) {
    for (const [modelId, model] of Object.entries(provider?.models ?? {})) {
      const key = `${providerId}/${modelId}`;
      const context = limitOf(model?.limit?.context);
      if (context != null) limits.set(key, context);
      // What compaction needs: the output it keeps free, and an explicit input limit if any.
      const output = limitOf(model?.limit?.output);
      const input = limitOf(model?.limit?.input);
      if (output != null || input != null) reserves.set(key, { output, input });
    }
  }
}

// OpenCode's own constants (1.18): the most it ever keeps free for a reply, unless
// OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX says otherwise, and the default reserve for models
// that have an input limit.
export const OUTPUT_TOKEN_MAX = 32_000;
export const COMPACTION_RESERVED = 20_000;

/** OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX, if set to a positive number. */
export function outputTokenMaxFrom(env = process.env) {
  const n = Number(env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// OpenCode 2's own constant: what it keeps free below a window of at least twice this size,
// when that is more than a tenth of it (packages/core/src/session/compaction.ts, RESERVE_MIN).
export const RESERVE_MIN_V2 = 16_000;

// The share of the window OpenCode keeps free from 2.1.0 on (RESERVE_SHARE); a tenth before.
export const RESERVE_SHARE_V2 = 0.15;

// compaction.buffer as a share of the window, as OpenCode's schema takes it ("1%" to "99.9%").
export const BUFFER_SHARE = /^([1-9]\d?(\.\d+)?)%$/;

/** Whether `version` is older than `[major, minor, patch]`; false when it is not a version. */
function olderThan(version, [major, minor, patch]) {
  const v = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''))?.slice(1).map(Number);
  if (!v) return false;
  return v[0] !== major ? v[0] < major : v[1] !== minor ? v[1] < minor : v[2] < patch;
}

/** Whether a version string is OpenCode 2 or later. */
export const isOpencode2 = version => Number(/^(\d+)\./.exec(String(version ?? ''))?.[1]) >= 2;

/**
 * The size at which OpenCode compacts a session, worked out the way OpenCode itself does, from
 * the limits the user set for that model.
 *
 * OpenCode 1.x (SessionCompaction.isOverflow):
 *   reply  = min(limit.output, outputTokenMax) || outputTokenMax
 *   limit.input set:  limit.input - (compaction.reserved ?? min(20 000, reply))
 *   otherwise:        limit.context - reply
 *
 * OpenCode 2 (calculateCeiling in packages/core/src/session/compaction.ts, read from 2.0.26
 * to 2.6.4):
 *   window = limit.input || limit.context; from 2.2.5 the smaller of the two when both are set
 *   buffer = compaction.buffer, or compaction.reserved (its legacy name) when buffer is unset;
 *            from 2.2.5 also a share of the window such as "20%"
 *   buffer set:  window - buffer; from 2.2.5 only when it leaves room, otherwise as if unset
 *   otherwise:   window - max(share of window, 16 000 when window >= 32 000),
 *                the share being 10% before 2.1.0 and 15% from it
 * The output limit plays no part in it.
 *
 * It compacts when a request's total tokens reach this. null when it never compacts on its
 * own: compaction.auto is false, or the context window is unknown or 0.
 *
 * @param {number|null} context  limit.context of the model
 * @param {{output: number|null, input: number|null}} [reserve]  limit.output and limit.input
 * @param {{auto?: boolean, reserved?: number|null, buffer?: number|null, outputTokenMax?: number|null, version?: string|null}} [settings]
 *   version: of the OpenCode whose session it is; its rule is used
 */
export function compactionPoint(context, reserve, { auto = true, reserved = null, buffer = null, outputTokenMax = null, version = null } = {}) {
  if (auto === false || !context) return null;
  if (isOpencode2(version)) {
    const since = from => !olderThan(version, from);
    const current = since([2, 2, 5]);
    const input = reserve?.input;
    const window = current && input && context ? Math.min(input, context) : input || context;
    const set = buffer ?? reserved;
    const tokens = typeof set === 'string' ? (current ? Math.round(window * Number.parseFloat(set) / 100) : null) : set;
    if (tokens != null && (!current || tokens < window)) return Math.max(0, window - tokens);
    const share = since([2, 1, 0]) ? RESERVE_SHARE_V2 : 0.1;
    return Math.max(0, window - Math.max(Math.floor(window * share), window >= 2 * RESERVE_MIN_V2 ? RESERVE_MIN_V2 : 0));
  }
  const max = outputTokenMax > 0 ? outputTokenMax : OUTPUT_TOKEN_MAX;
  const reply = Math.min(reserve?.output ?? Number.NaN, max) || max;
  if (reserve?.input) return Math.max(0, reserve.input - (reserved ?? Math.min(COMPACTION_RESERVED, reply)));
  return Math.max(0, context - reply);
}

/** The `compaction` settings of one config file: only what decides when it happens. */
function compactionOf(config) {
  const c = config?.compaction;
  if (!c || typeof c !== 'object') return {};
  const out = {};
  if (typeof c.auto === 'boolean') out.auto = c.auto;
  if (Number.isFinite(c.reserved) && c.reserved >= 0) out.reserved = c.reserved;
  // OpenCode 2's name for the room kept free: tokens, or a share of the window.
  if ((Number.isInteger(c.buffer) && c.buffer >= 0) || (typeof c.buffer === 'string' && BUFFER_SHARE.test(c.buffer))) out.buffer = c.buffer;
  return out;
}

/**
 * Every file OpenCode may read its settings from: the global ones, and each project's.
 * Paths only; nothing is opened here.
 */
export function configFiles(configDir, projectDirs = []) {
  const files = ['opencode.json', 'opencode.jsonc'].map(name => join(configDir, name));
  for (const dir of projectDirs) if (dir && isSafeLocalPath(dir)) files.push(...PROJECT_CONFIG_FILES.map(name => join(dir, name)));
  return files;
}

function readJson(path) {
  try {
    return JSON.parse(stripJsonc(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

/**
 * OpenCode's own wildcard (packages/core/src/util/wildcard.ts): `*` is anything, separators
 * included, `?` one character, either slash the same, and on Windows any letter case.
 */
export function wildcardMatch(input, pattern, platform = process.platform) {
  let escaped = String(pattern)
    .replaceAll('\\', '/')
    .replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`)
    .replaceAll('*', '.*')
    .replaceAll('?', '.');
  if (escaped.endsWith(' .*')) escaped = `${escaped.slice(0, -3)}( .*)?`;
  return new RegExp(`^${escaped}$`, platform === 'win32' ? 'si' : 's').test(String(input).replaceAll('\\', '/'));
}

/**
 * The permission rules of a config, in order: OpenCode 2's "permissions" list of
 * { action, resource, effect }, and 1.x's "permission" object (an action set to an effect, or
 * to { pattern: effect }). Only actions and patterns are kept: they are what a rule matches.
 */
const effectOf = value => (['allow', 'ask', 'deny'].includes(value) ? value : null);

/** OpenCode 2's "permissions": a list of { action, resource, effect }. */
function rulesOfList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(r => typeof r?.action === 'string' && typeof r.resource === 'string' && effectOf(r.effect)).map(r => ({ action: r.action, resource: r.resource, effect: r.effect }));
}

/** 1.x's "permission": one effect for all, or an action set to an effect or to { pattern: effect }. */
function rulesOfObject(old) {
  if (effectOf(old)) return [{ action: '*', resource: '*', effect: old }];
  if (!old || typeof old !== 'object' || Array.isArray(old)) return [];
  return Object.entries(old).flatMap(([action, value]) => {
    if (effectOf(value)) return [{ action, resource: '*', effect: value }];
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).filter(([, effect]) => effectOf(effect)).map(([resource, effect]) => ({ action, resource, effect }));
  });
}

function permissionRulesOf(config) {
  return [...rulesOfList(config?.permissions), ...rulesOfObject(config?.permission)];
}

/**
 * Whether these rules would let a prompt through now without asking: each of its patterns
 * allowed by the last rule that matches it, as OpenCode decides (Permission.evaluate).
 * @param {string} patterns  as a prompt names them, " , " between several
 */
export function allowedByRules(rules, permission, patterns, platform = process.platform) {
  if (!rules?.length || !permission) return false;
  const list = String(patterns ?? '').split(' , ').map(p => p.trim()).filter(Boolean);
  if (!list.length) return false;
  return list.every(resource => rules.findLast(r => wildcardMatch(permission, r.action, platform) && wildcardMatch(resource, r.resource, platform))?.effect === 'allow');
}

// Keys of the "mcp" section that are settings, not servers (OpenCode 2: Config.MCP).
const MCP_SETTINGS = new Set(['timeout', 'servers']);

/**
 * The MCP servers a config names. OpenCode 2 keeps them under mcp.servers, beside settings such
 * as mcp.timeout; 1.x, and a 2.x config written the old way, list them in mcp itself.
 */
function mcpServersOf(config) {
  const mcp = config?.mcp;
  if (!mcp || typeof mcp !== 'object') return [];
  const nested = mcp.servers && typeof mcp.servers === 'object' ? Object.entries(mcp.servers) : [];
  return [...Object.entries(mcp).filter(([name]) => !MCP_SETTINGS.has(name)), ...nested];
}

function mcpEntries(config) {
  const entries = [];
  for (const [name, server] of mcpServersOf(config)) {
    if (!server || typeof server !== 'object' || !name || name.length > MAX_NAME) continue;
    // A project entry that only flips "enabled" has no type of its own.
    const type = ['local', 'remote'].includes(server.type) ? server.type : null;
    entries.push({ name, type, enabled: server.enabled !== false });
  }
  return entries;
}

// A small regular file on a local disk, or nothing. Project directories are not trusted.
function readProjectJson(path) {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.size > PROJECT_CONFIG_MAX_BYTES) return null;
  } catch {
    return null;
  }
  return readJson(path);
}

/**
 * MCP servers that project-level configs define or switch on. A server enabled only inside
 * one project is invisible in the global config, and its tools would belong to nobody.
 * Only names, types and the enabled flag are kept; commands and credentials are not.
 */
export function createProjectMcp({ everyMs = 60_000, now = () => Date.now() } = {}) {
  const cache = new Map(); // directory -> { at, entries, limits, reserves, compaction }

  function load(dir) {
    const hit = cache.get(dir);
    if (hit && now() - hit.at < everyMs) return hit;
    const found = { at: now(), entries: [], limits: new Map(), reserves: new Map(), compaction: {} };
    if (isSafeLocalPath(dir)) {
      for (const file of PROJECT_CONFIG_FILES) {
        const config = readProjectJson(join(dir, file));
        if (!config) continue;
        found.entries.push(...mcpEntries(config));
        collectLimits(found.limits, config.provider, found.reserves);
        found.compaction = { ...found.compaction, ...compactionOf(config) };
      }
    }
    cache.set(dir, found);
    return found;
  }
  const read = dir => load(dir).entries;

  /**
   * What a project's own config says about model limits and compaction; empty when it says
   * nothing. Applied over the global config, as OpenCode does.
   * @returns {{limits: Map<string, number>, reserves: Map<string, object>, compaction: object}}
   */
  function settingsFor(dir) {
    if (!dir) return { limits: new Map(), reserves: new Map(), compaction: {} };
    const { limits, reserves, compaction } = load(dir);
    return { limits, reserves, compaction };
  }

  /** @returns {{name: string, type: string|null, enabled: boolean}[]} one entry per name */
  function forDirs(dirs) {
    const wanted = new Set(dirs.filter(Boolean));
    const byName = new Map();
    for (const dir of wanted) {
      for (const entry of read(dir)) {
        const known = byName.get(entry.name);
        if (known) {
          known.enabled ||= entry.enabled;
          known.type ??= entry.type;
        } else {
          byName.set(entry.name, { ...entry });
        }
      }
    }
    if (cache.size > 200) for (const dir of cache.keys()) if (!wanted.has(dir)) cache.delete(dir);
    return [...byName.values()];
  }

  return { forDirs, settingsFor };
}

/**
 * @returns {{
 *   limits: Map<string, number>,                        "provider/model" -> context window
 *   mcp: {name: string, type: string, enabled: boolean}[],
 *   providers: {id: string, baseURL: string}[]           only providers with their own address
 *   model: string|null                                   "provider/model" new sessions start with
 * }}
 */
export function loadOpencodeConfig(configDir, env = process.env) {
  const limits = new Map();
  const reserves = new Map(); // "provider/model" -> { output, input }
  let compaction = {}; // { auto, reserved } as the user set them
  const mcp = new Map();
  const providers = new Map();
  const permissions = []; // rules in the order OpenCode reads them; the last that matches wins
  let model = null;

  // Catalogue OpenCode caches for built-in providers; user config below overrides it.
  const cacheDir = env.XDG_CACHE_HOME ? join(env.XDG_CACHE_HOME, 'opencode') : join(homedir(), '.cache', 'opencode');
  collectLimits(limits, readJson(join(cacheDir, 'models.json')), reserves);

  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const config = readJson(join(configDir, name));
    if (!config) continue;
    collectLimits(limits, config.provider, reserves);
    compaction = { ...compaction, ...compactionOf(config) };
    for (const [id, provider] of Object.entries(config.provider ?? {})) {
      const baseURL = provider?.options?.baseURL;
      if (typeof baseURL === 'string' && /^https?:\/\//i.test(baseURL)) providers.set(id, { id, baseURL });
    }
    for (const entry of mcpEntries(config)) mcp.set(entry.name, { ...entry, type: entry.type ?? 'local' });
    permissions.push(...permissionRulesOf(config));
    if (typeof config.model === 'string') model = config.model;
  }
  return { limits, reserves, compaction, mcp: [...mcp.values()], providers: [...providers.values()], permissions, model };
}
