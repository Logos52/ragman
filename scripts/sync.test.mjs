// @vitest-environment node
// scripts/sync.mjs against scratch repos: a bare "origin" and two clones playing the two machines.
// Repos go under SYNC_TEST_DIR (default: the system temp folder). Never a real data repo, never a network remote.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSync, guardDataRequest } from './sync.mjs';

const base = process.env.SYNC_TEST_DIR ?? tmpdir();
mkdirSync(base, { recursive: true });
const top = mkdtempSync(join(base, 'run-'));
afterAll(() => { rmSync(top, { recursive: true, force: true }); });

const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const quiet = () => {};

let n = 0;
/** A fresh origin with one commit, cloned as machine A and machine B. */
function world() {
  const root = join(top, `w${++n}`);
  const origin = join(root, 'origin.git');
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  const seed = join(root, 'seed');
  git(root, 'clone', '-q', origin, seed);
  setId(seed);
  writeFileSync(join(seed, 'inventory.json'), '{\n  "a": 1,\n  "b": 2\n}\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  git(seed, 'push', '-q', '-u', 'origin', 'main');
  const a = join(root, 'a'), b = join(root, 'b');
  git(root, 'clone', '-q', origin, a); setId(a);
  git(root, 'clone', '-q', origin, b); setId(b);
  return { root, origin, a, b };
}
function setId(dir) {
  git(dir, 'config', 'user.name', 'Sync Test');
  git(dir, 'config', 'user.email', 'sync-test@example.invalid');
}
const count = (dir, ref = 'HEAD') => Number(git(dir, 'rev-list', '--count', ref));
const make = (dir, extra = {}) => createSync({ dir, env: { ...env, ...extra }, delayMs: 30, log: quiet, host: 'test-host' });

describe('scripts/sync.mjs', () => {
  let w;
  beforeEach(() => { w = world(); });

  it('commits only when something changed, then pushes', async () => {
    const s = make(w.a);
    await s.start();
    expect(s.state().state).toBe('synced');
    expect(count(w.a)).toBe(1); // nothing to commit at startup

    await s.syncNow();
    expect(count(w.a)).toBe(1);

    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 9,\n  "b": 2\n}\n');
    const st = await s.syncNow();
    expect(st.state).toBe('synced');
    expect(st.unpushed).toBe(0);
    expect(count(w.a)).toBe(2);
    expect(git(w.a, 'log', '-1', '--format=%s')).toMatch(/^Layout \d{4}-\d\d-\d\dT[\d:.]+Z from test-host$/);
    expect(count(w.origin, 'main')).toBe(2);
  });

  it('leaves nothing staged when the tree is clean', async () => {
    const s = make(w.a);
    await s.start();
    await s.syncNow();
    expect(git(w.a, 'diff', '--cached', '--name-only')).toBe('');
    expect(git(w.a, 'status', '--porcelain')).toBe('');
  });

  it('never stages a file whose name contains prices', async () => {
    writeFileSync(join(w.a, 'x.prices.txt'), 'never\n');
    mkdirSync(join(w.a, 'images'), { recursive: true });
    writeFileSync(join(w.a, 'images', 'Old-Prices.png'), 'never\n');
    writeFileSync(join(w.a, 'images', 'shirt.png'), 'ok\n');
    writeFileSync(join(w.a, 'inventory.json.tmp'), 'half written\n');
    writeFileSync(join(w.a, 'images', 'shirt.png.tmp'), 'half written\n');
    const s = make(w.a);
    await s.start();
    expect(s.state().state).toBe('synced');
    const tracked = git(w.a, 'ls-files');
    expect(tracked).toContain('images/shirt.png');
    expect(tracked).not.toMatch(/prices/i);
    expect(tracked).not.toMatch(/\.tmp$/m); // the servers' write-then-rename files
    expect(git(w.origin, 'ls-tree', '-r', '--name-only', 'main')).not.toMatch(/prices/i);
    expect(existsSync(join(w.a, 'x.prices.txt'))).toBe(true); // left in place, untracked
  });

  it('pulls a remote commit with rebase before pushing', async () => {
    writeFileSync(join(w.b, 'other.txt'), 'from b\n');
    git(w.b, 'add', '-A'); git(w.b, 'commit', '-q', '-m', 'b'); git(w.b, 'push', '-q');

    const s = make(w.a);
    await s.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n');
    const st = await s.syncNow();
    expect(st.state).toBe('synced');
    expect(readFileSync(join(w.a, 'other.txt'), 'utf8')).toBe('from b\n');
    expect(count(w.origin, 'main')).toBe(3);
    expect(git(w.a, 'rev-parse', 'HEAD')).toBe(git(w.origin, 'rev-parse', 'main'));
  });

  it('a conflicting remote change ends in error with the rebase aborted and the tree intact', async () => {
    const s = make(w.a);
    await s.start();
    writeFileSync(join(w.b, 'inventory.json'), '{\n  "a": "b side",\n  "b": 2\n}\n');
    git(w.b, 'add', '-A'); git(w.b, 'commit', '-q', '-m', 'b'); git(w.b, 'push', '-q');

    const mine = '{\n  "a": "a side",\n  "b": 2\n}\n';
    writeFileSync(join(w.a, 'inventory.json'), mine);
    const st = await s.syncNow();
    expect(st.state).toBe('error');
    expect(st.message).toBe('conflict: pull by hand');
    expect(st.unpushed).toBe(1); // the local commit stays
    expect(existsSync(join(w.a, '.git', 'rebase-merge'))).toBe(false);
    expect(existsSync(join(w.a, '.git', 'rebase-apply'))).toBe(false);
    expect(readFileSync(join(w.a, 'inventory.json'), 'utf8')).toBe(mine);
    expect(git(w.a, 'status', '--porcelain')).toBe('');
    expect(count(w.origin, 'main')).toBe(2); // nothing pushed

    // no further automatic syncs
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": "again",\n  "b": 2\n}\n');
    s.notifySaved();
    expect(s.state().state).toBe('error');
    await new Promise((r) => setTimeout(r, 120));
    expect(s.state().message).toBe('conflict: pull by hand');
    expect(count(w.a)).toBe(2);
    s.stop();
  });

  it('an unreachable remote ends in error and keeps the local commit', async () => {
    const s = make(w.a);
    await s.start();
    git(w.a, 'remote', 'set-url', 'origin', join(w.root, 'missing.git'));
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 5,\n  "b": 2\n}\n');
    const st = await s.syncNow();
    expect(st.state).toBe('error');
    expect(st.message).toMatch(/^pull: /);
    expect(count(w.a)).toBe(2);
    // a later save tries again
    s.notifySaved();
    expect(s.state().state).toBe('pending');
    s.stop();
  });

  it('a save schedules one sync after the quiet period', async () => {
    const s = make(w.a);
    await s.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 7,\n  "b": 2\n}\n');
    s.notifySaved(); s.notifySaved(); s.notifySaved();
    expect(s.state().state).toBe('pending');
    await new Promise((r) => setTimeout(r, 60));
    await s.idle();
    expect(s.state().state).toBe('synced');
    expect(count(w.origin, 'main')).toBe(2);
  });

  it('is off with RAGMAN_SYNC=0, outside a git repo, or without an upstream', async () => {
    writeFileSync(join(w.a, 'inventory.json'), 'changed\n');
    const off = make(w.a, { RAGMAN_SYNC: '0' });
    await off.start();
    expect(off.state().state).toBe('off');
    off.notifySaved();
    expect(off.state().state).toBe('off');
    expect(count(w.a)).toBe(1);
    expect(git(w.a, 'status', '--porcelain')).toBe('M inventory.json');

    const plain = join(w.root, 'plain');
    mkdirSync(plain);
    const notRepo = make(plain);
    await notRepo.start();
    expect(notRepo.state().state).toBe('off');

    const sub = join(w.a, 'images');
    mkdirSync(sub, { recursive: true });
    const inside = make(sub); // a folder inside a repo is not the repo
    await inside.start();
    expect(inside.state().state).toBe('off');

    const lone = join(w.root, 'lone');
    git(w.root, 'init', '-q', '-b', 'main', lone);
    const noUp = make(lone);
    await noUp.start();
    expect(noUp.state().state).toBe('off');
  });

  it('a pull that changes inventory.json marks it stale until a page reads it', async () => {
    const s = make(w.a);
    await s.start();
    expect(s.state().stale).toBe(false);

    // B changes only an image: the open page's copy of inventory.json is still current
    mkdirSync(join(w.b, 'images'), { recursive: true });
    writeFileSync(join(w.b, 'images', 'hat.png'), 'b\n');
    git(w.b, 'add', '-A'); git(w.b, 'commit', '-q', '-m', 'b image'); git(w.b, 'push', '-q');
    await s.syncNow();
    expect(s.state().stale).toBe(false);
    expect(s.refusesWrite()).toBe(false);

    // B changes the layout: A's open page is now old, and its next save would write over B's layout
    writeFileSync(join(w.b, 'inventory.json'), '{\n  "a": 1,\n  "b": "b side"\n}\n');
    git(w.b, 'add', '-A'); git(w.b, 'commit', '-q', '-m', 'b layout'); git(w.b, 'push', '-q');
    mkdirSync(join(w.a, 'images'), { recursive: true });
    writeFileSync(join(w.a, 'images', 'shoe.png'), 'a\n'); // A's save that starts the sync
    const st = await s.syncNow();
    expect(st.state).toBe('synced');
    expect(st.stale).toBe(true);
    expect(readFileSync(join(w.a, 'inventory.json'), 'utf8')).toContain('b side');

    // the server refuses the old page's PUT of inventory.json, and lets images through
    const answered = [];
    const req = (method) => ({ method, resume() {} });
    const res = () => ({ statusCode: 0, body: '', setHeader() {}, end(b) { this.body = b; answered.push(this); } });
    expect(guardDataRequest(s, 'images/x.png', req('PUT'), res())).toBe(false);
    const refused = res();
    expect(guardDataRequest(s, 'inventory.json', req('PUT'), refused)).toBe(true);
    expect(refused.statusCode).toBe(409);
    expect(JSON.parse(refused.body).stale).toBe(true);

    // a GET of inventory.json (the reload) clears it
    expect(guardDataRequest(s, 'inventory.json', req('GET'), res())).toBe(false);
    expect(s.state().stale).toBe(false);
    expect(guardDataRequest(s, 'inventory.json', req('PUT'), res())).toBe(false);
    expect(answered).toHaveLength(1);
  });

  it('a save that arrives during a running sync schedules one more sync after it', async () => {
    const s = make(w.a);
    await s.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 11,\n  "b": 2\n}\n');
    const first = s.syncNow();
    while (s.state().state !== 'syncing') await new Promise((r) => setTimeout(r, 1));
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 12,\n  "b": 2\n}\n');
    s.notifySaved(); // must not start a second git run beside the first
    expect(s.state().state).toBe('syncing');
    await first;
    expect(s.state().state).toBe('pending');
    await new Promise((r) => setTimeout(r, 80));
    await s.idle();
    expect(s.state().state).toBe('synced');
    // the second write is pushed, whether the first sync's add caught it or the second sync did
    expect(git(w.a, 'show', 'HEAD:inventory.json')).toContain('12');
    expect(git(w.a, 'rev-parse', 'HEAD')).toBe(git(w.origin, 'rev-parse', 'main'));
  });

  it('reads the quiet period from RAGMAN_SYNC_DELAY_MS, and ignores a value that is not a number', async () => {
    const fast = createSync({ dir: w.a, env: { ...env, RAGMAN_SYNC_DELAY_MS: '40' }, log: quiet, host: 'test-host' });
    await fast.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 21,\n  "b": 2\n}\n');
    fast.notifySaved();
    await new Promise((r) => setTimeout(r, 120));
    await fast.idle();
    expect(fast.state().state).toBe('synced');
    expect(count(w.origin, 'main')).toBe(2);
    fast.stop();

    const bad = createSync({ dir: w.a, env: { ...env, RAGMAN_SYNC_DELAY_MS: 'soon' }, log: quiet, host: 'test-host' });
    await bad.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 22,\n  "b": 2\n}\n');
    bad.notifySaved();
    await new Promise((r) => setTimeout(r, 120));
    expect(bad.state().state).toBe('pending'); // the 20 s default, not 0
    bad.stop();
    expect(bad.state().state).toBe('idle');
    expect(count(w.origin, 'main')).toBe(2);
  });

  it('stop cancels a pending sync (a dev-server restart)', async () => {
    const s = make(w.a);
    await s.start();
    writeFileSync(join(w.a, 'inventory.json'), '{\n  "a": 31,\n  "b": 2\n}\n');
    s.notifySaved();
    s.stop();
    await new Promise((r) => setTimeout(r, 80));
    await s.idle();
    expect(count(w.a)).toBe(1);
    s.notifySaved();
    expect(s.state().state).toBe('idle');
  });
});
