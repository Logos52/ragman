import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asSyncInfo, Saver, SyncWatcher } from './persist';
import { clockTime, fullTime } from '../ui/primitives/SyncBadge';
import { fixture } from './test/fixture';
import type { SaveState, SyncInfo } from './types';

describe('Saver', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('debounces 500 ms, coalesces, never has two writes in flight', async () => {
    const inv = fixture();
    const writes: string[] = [];
    let inFlight = 0, maxInFlight = 0;
    const release: (() => void)[] = [];
    const write = (t: string) => new Promise<void>((res) => {
      writes.push(t); inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      release.push(() => { inFlight--; res(); });
    });
    const states: SaveState[] = [];
    const s = new Saver(write, () => inv, (st) => states.push(st));

    s.schedule(); s.schedule(); s.schedule();
    await vi.advanceTimersByTimeAsync(499);
    expect(writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toHaveLength(1);
    expect(writes[0].endsWith('}\n')).toBe(true);

    s.schedule(); // during the write
    await vi.advanceTimersByTimeAsync(600);
    expect(writes).toHaveLength(1); // still waiting on the first
    release.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toHaveLength(2);
    release.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(maxInFlight).toBe(1);
    expect(states[0]).toBe('dirty');
    expect(states).toContain('saving');
    expect(states[states.length - 1]).toBe('saved');
  });

  it('error state, then retry with flush(true)', async () => {
    let fail = true;
    const states: SaveState[] = [];
    const s = new Saver(async () => { if (fail) throw new Error('boom'); }, () => fixture(), (st) => states.push(st));
    s.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(states[states.length - 1]).toBe('error');
    fail = false;
    await s.flush(true);
    expect(states[states.length - 1]).toBe('saved');
  });
});

describe('SyncWatcher', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const info = (state: SyncInfo['state']): SyncInfo => ({ state, lastAt: null, message: null, unpushed: 0 });

  it('reads every 5 s only while pending or syncing', async () => {
    const answers: SyncInfo[] = [info('syncing'), info('synced')];
    let reads = 0;
    const seen: string[] = [];
    const w = new SyncWatcher(async () => { reads++; return answers.shift() ?? info('synced'); }, (i) => seen.push(i.state));
    w.apply(info('pending'));
    await vi.advanceTimersByTimeAsync(4999);
    expect(reads).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(60000);
    expect(reads).toBe(2); // synced: no more polling
    expect(seen).toEqual(['pending', 'syncing', 'synced']);
  });

  it('reads once 25 s after the last save', async () => {
    let reads = 0;
    const w = new SyncWatcher(async () => { reads++; return info('synced'); }, () => {});
    w.afterSave();
    await vi.advanceTimersByTimeAsync(10000);
    w.afterSave();
    await vi.advanceTimersByTimeAsync(24999);
    expect(reads).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(reads).toBe(1);
  });

  it('accepts only a known sync state from the server', () => {
    expect(asSyncInfo({ state: 'synced', lastAt: '2026-10-31T05:04:00.000Z', message: null, unpushed: 0 }))
      .toEqual({ state: 'synced', lastAt: '2026-10-31T05:04:00.000Z', message: null, unpushed: 0, stale: false });
    expect(asSyncInfo({ state: 'synced', stale: true })?.stale).toBe(true);
    expect(asSyncInfo({ state: 'done' })).toBeNull();
    expect(asSyncInfo('<html>')).toBeNull();
    expect(asSyncInfo(null)).toBeNull();
  });
});

describe('clockTime', () => {
  it('shows local HH:MM and blank without a time', () => {
    const d = new Date(2026, 9, 31, 9, 4);
    expect(clockTime(d.toISOString())).toBe('09:04');
    expect(clockTime(null)).toBe('');
    expect(clockTime('not a time')).toBe('');
  });

  it('the tooltip time is local, not the UTC ISO string', () => {
    const d = new Date(2026, 9, 31, 9, 4);
    expect(fullTime(d.toISOString())).toBe(d.toLocaleString());
    expect(fullTime(null)).toBe('');
    expect(fullTime('not a time')).toBe('');
  });
});
