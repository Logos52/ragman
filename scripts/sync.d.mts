// Types for scripts/sync.mjs (imported by vite.config.ts).
import type { IncomingMessage, ServerResponse } from 'node:http';

export type SyncStateName = 'off' | 'idle' | 'pending' | 'syncing' | 'synced' | 'error';
export interface SyncStatus { state: SyncStateName; lastAt: string | null; message: string | null; unpushed: number }
export interface Sync {
  start(): Promise<void>;
  notifySaved(): void;
  syncNow(): Promise<SyncStatus>;
  state(): SyncStatus;
  idle(): Promise<unknown>;
  stop(): void;
}
export function createSync(opts: {
  dir: string; env?: Record<string, string | undefined>; delayMs?: number; log?: (line: string) => void; host?: string;
}): Sync;
export function handleSyncRequest(sync: Sync, req: IncomingMessage, res: ServerResponse): void;
