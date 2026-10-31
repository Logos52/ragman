// Data sync: commit and push the ragman-data clone in the background after saves.
// Shared by the dev server (vite.config.ts) and the production server (scripts/serve.mjs).
//
//   const sync = createSync({ dir });
//   await sync.start();          // before the first request: commit, pull --rebase, push
//   sync.notifySaved();          // after every successful PUT: sync after a quiet period
//   handleSyncRequest(sync, req, res)   // GET /data/sync (state), POST /data/sync (sync now)
//   sync.noteRead();             // after every GET of inventory.json: the page now has the file on disk
//   sync.refusesWrite()          // true when a pull changed inventory.json and no page has read it since:
//                                // the server answers a PUT of inventory.json with 409 (STALE_MESSAGE)
//
// git runs through execFile with argument arrays, never a shell string. Nothing whose name contains
// "prices" is ever staged. Nothing is ever force-pushed, reset or checked out.
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { hostname } from 'node:os';
import { resolve } from 'node:path';

// The servers write <file>.tmp and rename it; a leftover .tmp file is never staged either.
const ADD_ARGS = ['add', '-A', '--', '.', ':(exclude,icase)*prices*', ':(exclude)*.tmp'];
const CONFLICT = 'conflict: pull by hand';
const TIMEOUT_MS = 60_000;
export const STALE_MESSAGE = 'a pull brought a newer inventory.json: reload the page';

/** Run git in `dir`. Resolves { code, out, err }; never rejects. */
function git(dir, env, args) {
  return new Promise((done) => {
    execFile('git', args, {
      cwd: dir, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024,
      env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' },
    }, (e, stdout, stderr) => {
      const code = e ? (typeof e.code === 'number' ? e.code : 1) : 0;
      done({ code, out: String(stdout).trim(), err: String(stderr || (e && !stdout ? e.message : '')).trim() });
    });
  });
}

/** The last useful lines of a git failure, short enough for a footer tooltip. */
function gitMessage(r, what) {
  const text = (r.err || r.out || `git ${what} failed`).split('\n').map((l) => l.trim()).filter(Boolean);
  return `${what}: ${text.slice(-2).join(' ')}`.slice(0, 300);
}

/**
 * @param {{ dir: string, env?: Record<string, string | undefined>, delayMs?: number,
 *           log?: (line: string) => void, host?: string }} opts
 */
export function createSync(opts) {
  const dir = resolve(opts.dir);
  const env = opts.env ?? process.env;
  const envDelay = Number(env.RAGMAN_SYNC_DELAY_MS);
  const delayMs = opts.delayMs ?? (env.RAGMAN_SYNC_DELAY_MS && envDelay >= 0 ? envDelay : 20_000);
  const log = opts.log ?? ((line) => console.log(line));
  const host = opts.host ?? hostname();

  /** @type {{ state: 'off'|'idle'|'pending'|'syncing'|'synced'|'error', lastAt: string|null, message: string|null, unpushed: number, stale: boolean }} */
  const st = { state: 'idle', lastAt: null, message: null, unpushed: 0, stale: false };
  let enabled = false;
  let blocked = false;       // a rebase conflict stops automatic syncs until a manual sync succeeds
  let timer = null;
  let chain = Promise.resolve();
  let running = false;
  let again = false;         // a save arrived while a sync was running

  const run = (args) => git(dir, env, args);

  async function unpushedCount() {
    const r = await run(['rev-list', '--count', '@{u}..HEAD']);
    return r.code === 0 ? Number(r.out) || 0 : 0;
  }

  /** Stage everything except prices files; commit when something is staged. Returns an error message or null. */
  async function commitChanges() {
    const add = await run(ADD_ARGS);
    if (add.code !== 0) return gitMessage(add, 'add');
    const diff = await run(['diff', '--cached', '--quiet']);
    if (diff.code === 0) return null; // nothing staged
    const msg = `Layout ${new Date().toISOString()} from ${host}`;
    const c = await run(['commit', '-q', '-m', msg]);
    return c.code === 0 ? null : gitMessage(c, 'commit');
  }

  async function rebaseInProgress() {
    for (const p of ['rebase-merge', 'rebase-apply']) {
      const r = await run(['rev-parse', '--git-path', p]);
      if (r.code === 0 && existsSync(resolve(dir, r.out))) return true;
    }
    return false;
  }

  /** One full sync. Sets the state; never throws. */
  async function syncOnce() {
    st.state = 'syncing';
    const fail = async (message) => {
      st.state = 'error'; st.message = message; st.unpushed = await unpushedCount();
      return false;
    };
    const cerr = await commitChanges();
    if (cerr) return fail(cerr);
    const before = await run(['rev-parse', 'HEAD']);
    const pull = await run(['pull', '--rebase', '--autostash', '-q']);
    if (pull.code !== 0) {
      if (await rebaseInProgress()) {
        await run(['rebase', '--abort']);
        blocked = true;
        return fail(CONFLICT);
      }
      return fail(gitMessage(pull, 'pull'));
    }
    // A pull that changed inventory.json makes every open page's copy old: its next save would write over
    // the other machine's layout. Refuse those saves until a page reads the file again.
    if (before.code === 0) {
      const changed = await run(['diff', '--name-only', before.out, 'HEAD', '--', 'inventory.json']);
      if (changed.code === 0 && changed.out !== '') st.stale = true;
    }
    if ((await unpushedCount()) > 0) {
      const push = await run(['push', '-q']);
      if (push.code !== 0) return fail(gitMessage(push, 'push'));
    }
    blocked = false;
    st.state = 'synced'; st.lastAt = new Date().toISOString(); st.message = null;
    st.unpushed = await unpushedCount();
    return true;
  }

  /** Queue a sync behind any running one (serialized). */
  function queue() {
    const p = chain.then(async () => {
      running = true;
      try { return await syncOnce(); }
      finally {
        running = false;
        if (again && !blocked && enabled) { again = false; schedule(); }
      }
    });
    chain = p.catch(() => {});
    return p;
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    st.state = 'pending';
    timer = setTimeout(() => { timer = null; void queue(); }, delayMs);
    timer.unref?.();
  }

  return {
    /** Decide on or off, then commit, pull and push once. Call before serving the first request. */
    async start() {
      if (env.RAGMAN_SYNC === '0') { st.state = 'off'; log('ragman sync: off (RAGMAN_SYNC=0)'); return; }
      const top = await run(['rev-parse', '--show-toplevel']);
      let same = false;
      try { same = top.code === 0 && realpathSync(top.out) === realpathSync(dir); } catch { same = false; }
      if (!same) { st.state = 'off'; log(`ragman sync: off (${dir} is not the top of a git repo)`); return; }
      const up = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
      if (up.code !== 0) { st.state = 'off'; log('ragman sync: off (the data repo has no upstream branch)'); return; }
      enabled = true;
      log(`ragman sync: on, pushes to ${up.out} ${delayMs} ms after the last save`);
      const ok = await queue();
      if (!ok) log(`ragman sync: startup sync failed: ${st.message}`);
    },
    /** A file was written: sync after the quiet period, unless off or stopped by a conflict. */
    notifySaved() {
      if (!enabled || blocked) return;
      if (running) { again = true; return; }
      schedule();
    },
    /** Sync now (the manual retry). Also clears a conflict stop when it succeeds. */
    async syncNow() {
      if (!enabled) return this.state();
      if (timer) { clearTimeout(timer); timer = null; }
      await queue();
      return this.state();
    },
    state() { return { ...st }; },
    /** A page read inventory.json, so its copy is the file on disk. */
    noteRead() { st.stale = false; },
    /** True while a PUT of inventory.json would write over a layout that a pull brought in. */
    refusesWrite() { return st.stale; },
    /** Wait for the running and queued syncs (tests). */
    idle() { return chain; },
    /** No more syncs from this instance (server close, dev-server restart). A running sync finishes. */
    stop() { if (timer) clearTimeout(timer); timer = null; enabled = false; again = false; if (st.state === 'pending') st.state = 'idle'; },
  };
}

/**
 * Call before serving any /data/<rel> request other than sync. A GET of inventory.json marks the file read.
 * A PUT of inventory.json after a pull changed it (and before any page read it) is answered 409 with the
 * state as JSON, so an old page cannot write over the pulled layout. Returns true when it answered.
 */
export function guardDataRequest(sync, rel, req, res) {
  if (rel !== 'inventory.json') return false;
  if (req.method === 'GET') { sync.noteRead(); return false; }
  if (req.method === 'PUT' && sync.refusesWrite()) {
    req.resume(); // drain the body
    res.statusCode = 409;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(sync.state()));
    return true;
  }
  return false;
}

/** GET returns the state as JSON; POST syncs now and returns the state after it. */
export function handleSyncRequest(sync, req, res) {
  const send = (s) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(s));
  };
  if (req.method === 'GET' || req.method === 'HEAD') { send(sync.state()); return; }
  if (req.method === 'POST') { sync.syncNow().then(send, (e) => { res.statusCode = 500; res.end(String(e)); }); return; }
  res.statusCode = 405; res.end('method not allowed');
}
