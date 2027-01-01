// Framework-independent playback and queue state machine.
// Zero React or DOM imports so it can be unit-tested in Node or reused across clients.

export interface QueueTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
  artworkId?: string;
  codec?: string;
}

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";
export type RepeatMode = "off" | "all" | "one";

export interface PlayerState {
  queue: QueueTrack[];
  currentIndex: number;
  status: PlaybackStatus;
  repeatMode: RepeatMode;
  positionMs: number;
  durationMs: number;
  volume: number; // 0..1
  error?: string;
}

type Listener = (state: PlayerState) => void;

export class PlayerEngine {
  private state: PlayerState = {
    queue: [],
    currentIndex: -1,
    status: "idle",
    repeatMode: "off",
    positionMs: 0,
    durationMs: 0,
    volume: 1,
  };

  private listeners = new Set<Listener>();

  getState(): PlayerState {
    return {
      ...this.state,
      queue: [...this.state.queue],
    };
  }

  getCurrentTrack(): QueueTrack | null {
    if (this.state.currentIndex < 0 || this.state.currentIndex >= this.state.queue.length) {
      return null;
    }
    return this.state.queue[this.state.currentIndex];
  }

  getNextTrack(): QueueTrack | null {
    if (this.state.queue.length === 0 || this.state.currentIndex < 0) return null;
    if (this.state.repeatMode === "one") {
      return this.state.queue[this.state.currentIndex];
    }
    const nextIdx = this.state.currentIndex + 1;
    if (nextIdx < this.state.queue.length) {
      return this.state.queue[nextIdx];
    }
    return this.state.repeatMode === "all" ? this.state.queue[0] : null;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getState();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  playQueue(tracks: QueueTrack[], startIndex = 0) {
    if (tracks.length === 0) {
      this.state = { ...this.state, queue: [], currentIndex: -1, status: "idle", positionMs: 0, durationMs: 0, error: undefined };
      this.emit();
      return;
    }
    const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
    this.state = {
      ...this.state,
      queue: [...tracks],
      currentIndex: idx,
      status: "loading",
      positionMs: 0,
      durationMs: tracks[idx].durationMs,
      error: undefined,
    };
    this.emit();
  }

  enqueue(track: QueueTrack) {
    const queue = [...this.state.queue, track];
    const shouldStart = this.state.currentIndex === -1;
    this.state = {
      ...this.state,
      queue,
      currentIndex: shouldStart ? 0 : this.state.currentIndex,
      status: shouldStart ? "loading" : this.state.status,
      durationMs: shouldStart ? track.durationMs : this.state.durationMs,
    };
    this.emit();
  }

  removeFromQueue(index: number) {
    if (index < 0 || index >= this.state.queue.length) return;
    const queue = this.state.queue.filter((_, i) => i !== index);
    let currentIndex = this.state.currentIndex;
    let status = this.state.status;
    let positionMs = this.state.positionMs;
    let durationMs = this.state.durationMs;

    if (queue.length === 0) {
      currentIndex = -1;
      status = "idle";
      positionMs = 0;
      durationMs = 0;
    } else if (index < currentIndex) {
      currentIndex -= 1;
    } else if (index === currentIndex) {
      currentIndex = Math.min(currentIndex, queue.length - 1);
      positionMs = 0;
      durationMs = queue[currentIndex].durationMs;
      status = "loading";
    }
    this.state = { ...this.state, queue, currentIndex, status, positionMs, durationMs };
    this.emit();
  }

  clearQueue() {
    this.state = { ...this.state, queue: [], currentIndex: -1, status: "idle", positionMs: 0, durationMs: 0, error: undefined };
    this.emit();
  }

  next(fromTrackEnd = false): boolean {
    if (this.state.queue.length === 0 || this.state.currentIndex < 0) return false;
    if (fromTrackEnd && this.state.repeatMode === "one") {
      this.state = { ...this.state, status: "loading", positionMs: 0, error: undefined };
      this.emit();
      return true;
    }
    if (this.state.currentIndex + 1 >= this.state.queue.length) {
      if (this.state.repeatMode === "all") {
        this.state = {
          ...this.state,
          currentIndex: 0,
          status: "loading",
          positionMs: 0,
          durationMs: this.state.queue[0].durationMs,
          error: undefined,
        };
        this.emit();
        return true;
      }
      this.state = { ...this.state, status: "paused", positionMs: 0 };
      this.emit();
      return false;
    }
    const nextIdx = this.state.currentIndex + 1;
    this.state = {
      ...this.state,
      currentIndex: nextIdx,
      status: "loading",
      positionMs: 0,
      durationMs: this.state.queue[nextIdx].durationMs,
      error: undefined,
    };
    this.emit();
    return true;
  }

  cycleRepeatMode() {
    const order: RepeatMode[] = ["off", "all", "one"];
    const next = order[(order.indexOf(this.state.repeatMode) + 1) % order.length];
    this.state = { ...this.state, repeatMode: next };
    this.emit();
  }

  previous() {
    if (this.state.currentIndex < 0) return;
    if (this.state.positionMs > 3000 || this.state.currentIndex === 0) {
      this.state = { ...this.state, positionMs: 0 };
      this.emit();
      return;
    }
    const prevIdx = this.state.currentIndex - 1;
    this.state = {
      ...this.state,
      currentIndex: prevIdx,
      status: "loading",
      positionMs: 0,
      durationMs: this.state.queue[prevIdx].durationMs,
      error: undefined,
    };
    this.emit();
  }

  setStatus(status: PlaybackStatus, error?: string) {
    this.state = { ...this.state, status, error };
    this.emit();
  }

  setProgress(positionMs: number, durationMs?: number) {
    this.state = {
      ...this.state,
      positionMs: Math.max(0, positionMs),
      durationMs: durationMs && durationMs > 0 ? durationMs : this.state.durationMs,
    };
    this.emit();
  }

  setVolume(volume: number) {
    this.state = { ...this.state, volume: Math.max(0, Math.min(1, volume)) };
    this.emit();
  }
}
