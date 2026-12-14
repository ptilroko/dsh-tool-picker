import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// `apply()` builds its store from DSH_PROFILE_DIR. Point that at a throwaway directory
// before anything runs: otherwise a smoke run writes test sessions into the real
// profile's state.json (session-1, session-77 …), which the settings page then shows.
process.env.DSH_PROFILE_DIR = mkdtempSync(join(tmpdir(), 'dsh-tool-picker-profile-'));

const { apply, inject, SelectionStore, firstEscape } = await import('./index.js');

const registered = [];
const layers = [];
const guards = [];
const events = [];
const agent = {
  id: 'session-1',
  session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' } },
  ctx: {
    tools: {
      restrict(filter) {
        layers.push(filter);
        return () => layers.pop();
      },
      guard(fn) {
        guards.push(fn);
        return () => guards.pop();
      },
    },
  },
};

const ctx = {
  provide: (name, value) => registered.push([name, value]),
  on: (name, fn) => (events.push([name, fn]), () => {}),
  agents: {
    get: (id) => (id === 'session-1' ? agent : undefined),
    list: () => [agent],
  },
  tools: {
    view: () => ({
      visible: new Map([['bash', { description: 'Run a shell command inside the session workspace.' }], ['read', { description: 'Read a UTF-8 file and return line-numbered content.' }]]),
      knownNames: new Set(['bash', 'read', 'run_code', 'pwsh']),
      restrictableNames: new Set(['bash', 'read', 'run_code', 'pwsh']),
    }),
  },
  inject: (names, cb) => cb({ commands: { register: (def) => registered.push(['command', def]) } }),
  sessions: { list: () => [...all.values()].map((entry) => ({ id: entry.id })) },
  get: (name) => {
    if (name === 'sessionController') {
      return {
        async list() {
          return {
            items: [
              { sessionId: 'session-1', updatedAt: 20, projections: { kind: 'sequenced', values: { title: '接插件开发', sessionListMetadata: { blank: false } } } },
              { sessionId: 'session-3', updatedAt: 10, projections: { kind: 'cached', values: { title: null } } },
              { sessionId: 'session-4', updatedAt: 30, projections: { kind: 'cached', values: { title: '旧对话' } } },
            ],
          };
        },
      };
    }
    if (name === 'workspaceRegistry') return { archivedSessionIds: ['session-4'] };
    return undefined;
  },
};

console.log('INJECT', inject);
apply(ctx);
const [, picker] = registered.find(([name]) => name === 'toolPicker');
const [, command] = registered.find(([name]) => name === 'command');
console.log('BOARD', JSON.stringify(picker.state('session-1')));
console.log('TOGGLE', JSON.stringify(picker.setEnabled('session-1', 'bash', false)));
console.log('LAYERS', JSON.stringify(layers));

console.log('GUEST ON', JSON.stringify(picker.setGuest('session-1', true)));
console.log('LAYERS AFTER GUEST', JSON.stringify(layers));
const guard = guards[guards.length - 1];
const probe = (name, args) => JSON.stringify(guard({ name, arguments: args }) ?? 'allowed');
console.log('guard read inside   ', probe('read', { file_path: 'notes.txt' }));
console.log('guard read nested   ', probe('read', { file_path: 'sub/dir/notes.txt' }));
console.log('guard read relative ', probe('read', { file_path: '../secret.txt' }));
console.log('guard read absolute ', probe('read', { file_path: 'C:\\Windows\\win.ini' }));
console.log('guard glob ok       ', probe('glob', { pattern: '**/*.js' }));
console.log('guard glob escape   ', probe('glob', { pattern: '../**/*.js' }));
console.log('guard grep path     ', probe('grep', { pattern: 'secret', path: 'E:\\Users' }));
console.log('guard bash (restrict covers it)', probe('bash', { command: 'type C:\\Windows\\win.ini' }));

// --- coverage: no field-name whitelist any more ---------------------------------
console.log('guard unknown field ', probe('notebook_edit', { notebook_path: 'C:\\Windows\\a.json' }));
console.log('guard nested object ', probe('multi_edit', { edits: [{ file_path: '../escape.txt', old_string: '' }] }));
console.log('guard array of paths', probe('read', { paths: ['notes.txt', 'D:\\secret.txt'] }));
console.log('guard prose allowed ', probe('write', { file_path: 'notes.md', content: 'see C:\\Windows\\win.ini and ../escape.txt' }));
console.log('guard url allowed   ', probe('fetch', { url: 'https://example.com/a/b' }));

// --- wildcard patterns are locations even without a separator --------------------
// `*.json` carries no `/`, so the shape test alone would wave it through; it still names
// the cwd. `../*.json` and a drive-letter pattern escape and must be refused.
console.log('guard glob bare cwd ', probe('glob', { pattern: '*.json' }));
console.log('guard glob bare up  ', probe('glob', { pattern: '../*.json' }));
console.log('guard glob drive    ', probe('glob', { pattern: 'C:\\*.json' }));
console.log('guard glob brace up ', probe('glob', { pattern: '{../secret,*}.json' }));
console.log('guard glob deeper   ', probe('glob', { pattern: 'a/b/../../*.json' }));
console.log('guard include sub   ', probe('grep', { pattern: 'x', include: '../../**/*.ts' }));
console.log('guard include name  ', probe('grep', { pattern: 'x', include: '*.ts' }));
console.log('guard read match    ', probe('read', { file_path: 'a' + 'b'.repeat(40) + '/notes.txt' }));
console.log('guard pattern strict', probe('glob', { pattern: 'src/**/*.ts' }));

// --- a path in a field that used to be exempt -----------------------------------
// `query` / `code` / `script` / `command` are no longer skipped wholesale: they are prose
// only by convention, and a plugin may well put a location in them.
console.log('guard query path    ', probe('db_query', { query: 'C:\\Windows\\win.ini' }));
console.log('guard code path     ', probe('run_snippet', { code: '../escape.py' }));

// --- depth is a refusal, not a pass ----------------------------------------------
let deep = { file_path: 'notes.txt' };
for (let level = 0; level < 40; level += 1) deep = { nested: deep };
console.log('guard very deep     ', probe('multi_edit', deep));

console.log('CMD list', JSON.stringify(command.handler({ agent, rawInput: '' })));
console.log('CMD off', JSON.stringify(command.handler({ agent, rawInput: 'off read' })));
console.log('CMD off batch', JSON.stringify(command.handler({ agent, rawInput: 'off bash, pwsh' })));
console.log('CMD off unknown', JSON.stringify(command.handler({ agent, rawInput: 'off nosuchtool' })));
console.log('CMD on batch', JSON.stringify(command.handler({ agent, rawInput: 'on bash,pwsh' })));
console.log('CMD guest off', JSON.stringify(command.handler({ agent, rawInput: 'guest off' })));
console.log('CMD save', JSON.stringify(command.handler({ agent, rawInput: 'save 访客' })));
console.log('CMD templates', JSON.stringify(command.handler({ agent, rawInput: 'templates' })));
console.log('TEMPLATES', JSON.stringify(picker.templates()));
console.log('EXPORT', JSON.stringify(picker.exportTemplates()));
console.log('IMPORT', JSON.stringify(picker.importTemplates('{"templates":{"极简":{"tools":["bash"],"guest":true}}}')));
console.log('APPLY', JSON.stringify(picker.applyTemplate('session-1', '极简')));
console.log('LAYERS AFTER APPLY', JSON.stringify(layers), 'GUARDS', guards.length);
console.log('DELETE', JSON.stringify(picker.deleteTemplate('访客')));
console.log(
  'BAD IMPORT',
  JSON.stringify(
    (() => {
      try {
        return picker.importTemplates('not json');
      } catch (error) {
        return String(error.message);
      }
    })(),
  ),
);
console.log('CMD reset', JSON.stringify(command.handler({ agent, rawInput: 'reset' })));
console.log('LAYERS AFTER RESET', JSON.stringify(layers), 'GUARDS', guards.length);

// --- new-conversation defaults -------------------------------------------------
console.log('DEFAULTS', JSON.stringify(picker.defaults()));
console.log('CMD default on', JSON.stringify(command.handler({ agent, rawInput: 'default on' })));
console.log('DEFAULTS AFTER', JSON.stringify(picker.defaults()));
console.log('SESSION-1 UNTOUCHED', JSON.stringify(picker.state('session-1').guest));

const all = new Map([[agent.id, agent]]);
ctx.agents.get = (id) => all.get(id);
ctx.agents.list = () => [...all.values()];
const created = events.find(([name]) => name === 'agent/created')[1];

// an older conversation resumed while the default is on must stay as it was
const old = { id: 'session-3', session: agent.session, ctx: agent.ctx };
all.set(old.id, old);
created({ agent: old, source: 'resume' });
console.log('OLD RESUMED', JSON.stringify(picker.state('session-3').guest));

const fresh = { id: 'session-9', session: agent.session, ctx: agent.ctx };
all.set(fresh.id, fresh);
created({ agent: fresh, source: 'startup' });
console.log('FRESH SESSION', JSON.stringify(picker.state('session-9')));

console.log('CMD default off', JSON.stringify(command.handler({ agent, rawInput: 'default off' })));
const later = { id: 'session-10', session: agent.session, ctx: agent.ctx };
all.set(later.id, later);
created({ agent: later, source: 'startup' });
console.log('LATER SESSION (default off)', JSON.stringify(picker.state('session-10').guest));

// --- settings page feed ---------------------------------------------------------
const feed = await picker.sessions();
console.log('SESSIONS DEFAULTS', JSON.stringify(feed.defaults));
console.log('SESSIONS ROWS', JSON.stringify(feed.sessions));
const closed = await picker.setGuest('session-3', true);
console.log('CLOSED SESSION GUEST', JSON.stringify(closed));
console.log('SESSIONS AFTER', JSON.stringify((await picker.sessions()).sessions.map((row) => [row.id, row.title, row.guest, row.live])));

// --- the log outranks the profile file ------------------------------------------
// A conversation reopened on a machine without a record: the request header it logged
// says only `read` survived, so the picker rebuilds the rest as switched off.
const resumed = {
  id: 'session-77',
  session: {
    header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' },
    requestHeader: () => ({ tools: [{ name: 'read' }] }),
  },
  ctx: agent.ctx,
};
all.set(resumed.id, resumed);
created({ agent: resumed, source: 'resume' });
console.log('RESTORED FROM LOG', JSON.stringify(picker.state('session-77')));

// A fresh conversation with no recorded request falls back to the defaults.
const brandNew = { id: 'session-78', session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' }, requestHeader: () => undefined }, ctx: agent.ctx };
all.set(brandNew.id, brandNew);
created({ agent: brandNew, source: 'startup' });
console.log('BRAND NEW', JSON.stringify(picker.state('session-78')));

// --- a layer that refuses to apply is reported, not swallowed --------------------
const brokenRegistered = [];
const brokenAgent = {
  id: 'session-2',
  session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' } },
  ctx: {
    tools: {
      restrict() {
        throw new Error('tools.restrict() requires a scoped context');
      },
      guard() {
        return () => {};
      },
    },
  },
};
const brokenCtx = {
  provide: (name, value) => brokenRegistered.push([name, value]),
  on: () => () => {},
  agents: { get: () => brokenAgent, list: () => [brokenAgent] },
  tools: ctx.tools,
  inject: () => {},
  get: () => undefined,
};
apply(brokenCtx);
const [, brokenPicker] = brokenRegistered.find(([name]) => name === 'toolPicker');
brokenPicker.setEnabled('session-2', 'bash', false);
console.log('DEGRADED', JSON.stringify(brokenPicker.state('session-2').degraded));

// --- issue #1: an explicit "all tools on" must survive a restart ----------------
// The reporter's sequence: defaults switch guest mode on, the user turns guest mode
// off for one conversation, and the reload drops the record because it now looks
// exactly like the default — so the next start resurrects guest mode.
const persistFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
const firstRun = new SelectionStore(persistFile);
firstRun.setDefaults({ disabled: [], guest: true });
firstRun.setRecord('session-x', { disabled: [], guest: false });
const secondRun = new SelectionStore(persistFile);
console.log(
  'EXPLICIT ALL-ON SURVIVES RESTART',
  JSON.stringify({
    has: secondRun.hasRecord('session-x'),
    record: secondRun.recordOf('session-x'),
    defaults: secondRun.defaults,
  }),
);

// --- guest mode marks its own rows as forced -------------------------------------
picker.setGuest('session-1', true);
console.log(
  'FORCED ROWS',
  JSON.stringify(picker.state('session-1').tools.filter((tool) => tool.forced === true).map((tool) => tool.name)),
);
picker.setGuest('session-1', false);

// --- a tool installed later must not look "switched off" -------------------------
// The log header only lists what existed then. Restoring it verbatim would deny every tool
// added since — silently, with the UI claiming the user turned it off.
let createdForKnown;
const knownAgent = {
  id: 'session-90',
  session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' }, requestHeader: () => ({ tools: [{ name: 'bash' }] }) },
  ctx: agent.ctx,
};
const knownCtx = {
  provide: () => {},
  on: (name, fn) => {
    if (name === 'agent/created') createdForKnown = fn;
    return () => {};
  },
  agents: { get: (id) => (id === knownAgent.id ? knownAgent : undefined), list: () => [] },
  tools: {
    view: () => ({
      visible: new Map([['bash', { description: 'shell' }]]),
      knownNames: new Set(['bash', 'read', 'brandnew']),
      restrictableNames: new Set(['bash', 'read', 'brandnew']),
    }),
  },
  inject: () => {},
  get: () => undefined,
};
const universeFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
new SelectionStore(universeFile).rememberTools(['bash', 'read']);
apply(knownCtx, { stateFile: universeFile });
createdForKnown({ agent: knownAgent, source: 'resume' });
console.log('NEW TOOL NOT DISABLED', JSON.stringify(new SelectionStore(universeFile).recordOf('session-90')));

// --- an abandoned "new chat" stays out of the list even though it has a record ---
let blankRegistered = [];
const blankFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
new SelectionStore(blankFile).setRecord('session-55', { disabled: [], guest: true });
const blankCtx = {
  provide: (name, value) => blankRegistered.push([name, value]),
  on: () => () => {},
  agents: { get: () => undefined, list: () => [] },
  tools: { view: () => ({ visible: new Map(), knownNames: new Set(), restrictableNames: new Set() }) },
  inject: () => {},
  get: (name) => {
    if (name === 'sessionController') {
      return {
        async list() {
          return { items: [{ sessionId: 'session-55', updatedAt: 5, projections: { values: { title: null, sessionListMetadata: { blank: true } } } }] };
        },
      };
    }
    if (name === 'workspaceRegistry') return { archivedSessionIds: [], list: () => [{ sessionIds: ['session-55'] }] };
    return undefined;
  },
};
apply(blankCtx, { stateFile: blankFile });
const [, blankPicker] = blankRegistered.find(([name]) => name === 'toolPicker');
console.log('BLANK ROW HIDDEN', JSON.stringify((await blankPicker.sessions()).sessions.map((row) => row.id)));

// --- a record whose conversation is gone is hidden, and can be pruned -------------
const staleFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
const staleSessions = mkdtempSync(join(tmpdir(), 'dsh-tool-picker-sessions-'));
// A log on disk proves the conversation is real even when the listing left it out.
mkdirSync(join(staleSessions, '--bucket--', 'session-hidden-but-alive'), { recursive: true });
const staleSeed = new SelectionStore(staleFile);
staleSeed.setRecord('session-gone', { disabled: [], guest: true });
staleSeed.setRecord('session-hidden-but-alive', { disabled: ['read'], guest: false });
staleSeed.setRecord('session-ok', { disabled: ['bash'], guest: false });
const staleRegistered = [];
const staleCtx = {
  provide: (name, value) => staleRegistered.push([name, value]),
  on: () => () => {},
  agents: { get: () => undefined, list: () => [] },
  tools: { view: () => ({ visible: new Map(), knownNames: new Set(), restrictableNames: new Set() }) },
  inject: () => {},
  get: (name) => {
    if (name === 'sessionController') return { async list() { return { items: [{ sessionId: 'session-ok', updatedAt: 5, projections: { values: { title: '还活着的会话' } } }] }; } };
    if (name === 'workspaceRegistry') return { archivedSessionIds: [], list: () => [{ sessionIds: ['session-ok', 'session-gone'] }] };
    return undefined;
  },
};
apply(staleCtx, { stateFile: staleFile, sessionsRoot: staleSessions });
const [, stalePicker] = staleRegistered.find(([name]) => name === 'toolPicker');
const staleFeed = await stalePicker.sessions();
console.log('STALE ROW HIDDEN', JSON.stringify({ rows: staleFeed.sessions.map((row) => row.id), stale: staleFeed.stale }));
console.log('STALE PRUNED', JSON.stringify(await stalePicker.pruneStale()));
console.log('STALE RECORD GONE', JSON.stringify(new SelectionStore(staleFile).sessionIds()));

// --- guest mode is inferred only from its exact footprint -------------------------
const inferenceFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
new SelectionStore(inferenceFile).rememberTools(['bash', 'pwsh', 'read']);
function restoreWith(tools) {
  let created;
  const who = {
    id: `session-${tools.join('-') || 'none'}`.replace(/[^a-z0-9-]/gi, ''),
    session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' }, requestHeader: () => ({ tools }) },
    ctx: agent.ctx,
  };
  const localCtx = {
    provide: () => {},
    on: (name, fn) => {
      if (name === 'agent/created') created = fn;
      return () => {};
    },
    agents: { get: (id) => (id === who.id ? who : undefined), list: () => [] },
    tools: {
      view: () => ({
        visible: new Map([['read', { description: 'read' }]]),
        knownNames: new Set(['bash', 'pwsh', 'read']),
        restrictableNames: new Set(['bash', 'pwsh', 'read']),
      }),
    },
    inject: () => {},
    get: () => undefined,
  };
  apply(localCtx, { stateFile: inferenceFile });
  created({ agent: who, source: 'resume' });
  return new SelectionStore(inferenceFile).recordOf(who.id);
}
// every shell tool gone and nothing else: that is exactly guest mode
console.log('GUEST INFERRED', JSON.stringify(restoreWith([{ name: 'read' }])));
// a shell tool and a file tool gone: someone switched things off by hand
console.log('GUEST NOT INFERRED', JSON.stringify(restoreWith([])));

// --- a sub-agent inherits guest mode from the session that spawned it -------------
const childLayers = [];
const childGuards = [];
const child = {
  id: 'session-child',
  parent: agent,
  session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace', parentSessionId: 'session-1' } },
  ctx: {
    tools: {
      restrict(filter) {
        childLayers.push(filter);
        return () => {};
      },
      guard(fn) {
        childGuards.push(fn);
        return () => {};
      },
    },
  },
};
picker.setGuest('session-1', true);
all.set(child.id, child);
created({ agent: child, source: 'startup' });
console.log('CHILD INHERITS GUEST', JSON.stringify({ layers: childLayers, guards: childGuards.length > 0 }));
picker.setGuest('session-1', false);

// --- the state file is written through a temp file, never left half-written -------
console.log('ATOMIC WRITE LEFTOVER', JSON.stringify(readdirSync(dirname(persistFile))));

// --- the two version strings agree ------------------------------------------------
const pkg = JSON.parse(readFileSync(join('.', 'package.json'), 'utf8'));
const source = readFileSync(join('.', 'client.js'), 'utf8');
const clientVersion = /const VERSION = '([^']+)'/.exec(source)?.[1];
console.log('VERSION MATCH', JSON.stringify({ package: pkg.version, client: clientVersion, ok: pkg.version === clientVersion }));

// --- guest guard regression matrix ------------------------------------------------
// Every known file-shaped tool shape must be refused when it points outside the
// workspace, while prose that merely mentions a path stays allowed. These assertions
// fail the smoke run (non-zero exit) instead of only printing a probe line.
const guardRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-picker-guard-'));
const guardRealRoot = realpathSync.native(guardRoot);
const outsideAbsolute = join(guardRoot, '..', 'dsh-tool-picker-outside.txt');
const guardCases = [
  ['read absolute escape', 'read', { file_path: outsideAbsolute }, true],
  ['read relative escape', 'read', { file_path: '../secret.txt' }, true],
  ['read unknown field escape', 'notebook_edit', { notebook_path: outsideAbsolute }, true],
  ['read nested object escape', 'multi_edit', { edits: [{ file_path: '../escape.txt', old_string: '' }] }, true],
  ['read array escape', 'read', { paths: ['notes.txt', outsideAbsolute] }, true],
  ['read inside allowed', 'read', { file_path: 'notes.txt' }, false],
  ['glob bare cwd allowed', 'glob', { pattern: '*.json' }, false],
  ['glob wildcard escape', 'glob', { pattern: '../*.json' }, true],
  ['glob brace escape', 'glob', { pattern: '{../secret,*}.json' }, true],
  ['glob deep dotdot escape', 'glob', { pattern: 'a/b/../../*.json' }, true],
  ['grep include escape', 'grep', { pattern: 'x', include: '../../**/*.ts' }, true],
  ['grep include bare allowed', 'grep', { pattern: 'x', include: '*.ts' }, false],
  ['write prose allowed', 'write', { file_path: 'notes.md', content: 'see C:\\Windows\\win.ini and ../escape.txt' }, false],
  ['fetch url allowed', 'fetch', { url: 'https://example.com/a/b' }, false],
  ['deep nesting refused', 'multi_edit', deep, true],
];
if (process.platform === 'win32') {
  guardCases.push(
    ['read drive escape', 'read', { file_path: 'C:\\Windows\\win.ini' }, true],
    ['glob drive escape', 'glob', { pattern: 'C:\\*.json' }, true],
    ['image ref relative escape', 'acp_read_original_image', { ref: 'src\\..\\..\\..\\Windows\\win.ini' }, true],
    ['image ref opaque allowed', 'acp_read_original_image', { ref: 'sha256:' + 'a'.repeat(64) }, false],
  );
}
let guardFailures = 0;
for (const [label, name, args, mustBlock] of guardCases) {
  const reason = firstEscape({ name, arguments: args }, guardRoot, guardRealRoot);
  const blocked = reason !== undefined;
  if (blocked !== mustBlock) {
    guardFailures += 1;
    console.log(`GUARD ASSERT FAIL ${label}: expected ${mustBlock ? 'BLOCK' : 'ALLOW'}, got ${blocked ? reason : 'allowed'}`);
  } else {
    console.log(`GUARD OK ${label}`);
  }
}
if (guardFailures > 0) {
  console.log(`GUARD REGRESSION FAILED (${guardFailures})`);
  process.exitCode = 1;
} else {
  console.log(`GUARD REGRESSION OK (${guardCases.length} cases)`);
}

// --- DSH 0.3 tool service shape (visible()/names(), no view()) -------------------
const modernFile = join(mkdtempSync(join(tmpdir(), 'dsh-tool-picker-')), 'state.json');
const modernWho = {
  id: 'session-modern',
  session: { header: { cwd: 'E:\\Documents\\deepseek-harness\\default-workspace' } },
  ctx: agent.ctx,
};
const modernRegistered = [];
const modernCtx = {
  provide: (name, value) => modernRegistered.push([name, value]),
  on: () => () => {},
  agents: { get: (id) => (id === modernWho.id ? modernWho : undefined), list: () => [modernWho] },
  tools: {
    visible: () =>
      new Map([
        ['bash', { description: 'Run a shell command inside the session workspace.' }],
        ['read', { description: 'Read a UTF-8 file and return line-numbered content.' }],
      ]),
    names: () => ({
      restrictable: new Set(['bash', 'read', 'run_code', 'pwsh']),
      known: new Set(['bash', 'read', 'run_code', 'pwsh']),
    }),
  },
  inject: () => {},
  get: () => undefined,
};
apply(modernCtx, { stateFile: modernFile });
const [, modernPicker] = modernRegistered.find(([name]) => name === 'toolPicker');
const modernBoard = modernPicker.state('session-modern');
const modernNames = modernBoard.tools.map((tool) => tool.name);
const modernOk = modernNames.includes('bash') && modernNames.includes('read');
console.log('MODERN TOOL SERVICE', JSON.stringify({ ok: modernOk, names: modernNames }));
if (!modernOk) process.exitCode = 1;
