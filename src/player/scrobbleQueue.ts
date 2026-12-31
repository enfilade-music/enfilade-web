// Offline queue for playback events so plays recorded without network are flushed later with their original timestamp.
export interface PendingPlaybackEvent {
  track_id: string;
  played_ms: number;
  position_ms: number;
  completed: boolean;
  started_at: string; // RFC3339
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const DEFAULT_KEY = "enfilade_pending_scrobbles";
const MAX_QUEUE_SIZE = 500;

export class OfflineScrobbleQueue {
  private readonly storage: StorageLike;
  private readonly key: string;

  constructor(storage: StorageLike = globalThis.localStorage, key = DEFAULT_KEY) {
    this.storage = storage;
    this.key = key;
  }

  list(): PendingPlaybackEvent[] {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as PendingPlaybackEvent[]) : [];
    } catch {
      return [];
    }
  }

  enqueue(event: Omit<PendingPlaybackEvent, "started_at"> & { started_at?: string }) {
    const item: PendingPlaybackEvent = {
      ...event,
      started_at: event.started_at || new Date().toISOString(),
    };
    const next = [...this.list(), item].slice(-MAX_QUEUE_SIZE);
    this.storage.setItem(this.key, JSON.stringify(next));
  }

  async flush(sender: (ev: PendingPlaybackEvent) => Promise<void>): Promise<{ sent: number; remaining: number }> {
    const pending = this.list();
    if (pending.length === 0) return { sent: 0, remaining: 0 };

    const remaining: PendingPlaybackEvent[] = [];
    let sent = 0;
    for (let i = 0; i < pending.length; i++) {
      try {
        await sender(pending[i]);
        sent += 1;
      } catch {
        remaining.push(...pending.slice(i));
        break;
      }
    }
    this.storage.setItem(this.key, JSON.stringify(remaining));
    return { sent, remaining: remaining.length };
  }
}
