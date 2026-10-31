import './SaveBadge.css';
/** Same values as SyncState in src/model/types.ts (primitives never import src/model). */
export type SyncBadgeState = 'off' | 'idle' | 'pending' | 'syncing' | 'synced' | 'error';

export interface SyncBadgeProps {
  state: SyncBadgeState;
  /** ISO time of the last successful sync. */
  at: string | null;
  message: string | null;
  /** A pull brought a newer inventory.json than the page has; saves are refused until a reload. */
  stale?: boolean;
  onRetry?: () => void;
  onReload?: () => void;
}

/** Local time as HH:MM, blank when there is no time. */
export function clockTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Local date and time in full, for the tooltip; blank when there is no time. */
export function fullTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

/**
 * Footer sync state, right of the save badge: nothing when off, idle or pending; SYNCED 12:04; PUSHING;
 * PUSH FAILED · RETRY on a git error; CONFLICT · PULL BY HAND when a pull hit a conflict (no retry: pull in
 * the data repo by hand, then restart the server and reload); NEWER LAYOUT · RELOAD when a pull changed
 * inventory.json under the open page (it takes the place of the others: the server refuses saves until then).
 */
export function SyncBadge({ state, at, message, stale, onRetry, onReload }: SyncBadgeProps) {
  if (stale) {
    return (
      <span className="rg-save rg-save--error" role="status" title="A pull brought a newer inventory.json from the other machine. Saves are refused until this page reloads.">
        Newer layout ·{' '}
        <button type="button" className="rg-save__retry" onClick={onReload}>Reload</button>
      </span>
    );
  }
  if (state === 'syncing') return <span className="rg-save rg-save--saving" role="status">Pushing</span>;
  if (state === 'synced') {
    const t = clockTime(at);
    return <span className="rg-save rg-save--saving" role="status" title={fullTime(at) || undefined}>Synced{t ? ` ${t}` : ''}</span>;
  }
  if (state === 'error') {
    if (message?.startsWith('conflict')) {
      return <span className="rg-save rg-save--error" role="status" title={message}>Conflict · pull by hand</span>;
    }
    return (
      <span className="rg-save rg-save--error" role="status" title={message ?? undefined}>
        Push failed ·{' '}
        <button type="button" className="rg-save__retry" onClick={onRetry}>Retry</button>
      </span>
    );
  }
  return null;
}
