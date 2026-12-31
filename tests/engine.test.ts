import { describe, expect, it } from "vitest";
import { PlayerEngine, type QueueTrack } from "../src/player/engine";

const tracks: QueueTrack[] = [
  { id: "t1", title: "So What", artist: "Miles Davis", durationMs: 545000 },
  { id: "t2", title: "Freddie Freeloader", artist: "Miles Davis", durationMs: 586000 },
  { id: "t3", title: "Blue in Green", artist: "Miles Davis", durationMs: 327000 },
];

describe("PlayerEngine", () => {
  it("loads a queue and advances through tracks", () => {
    const engine = new PlayerEngine();
    engine.playQueue(tracks, 0);
    expect(engine.getCurrentTrack()?.id).toBe("t1");
    expect(engine.getState().status).toBe("loading");

    expect(engine.next()).toBe(true);
    expect(engine.getCurrentTrack()?.id).toBe("t2");

    expect(engine.next()).toBe(true);
    expect(engine.getCurrentTrack()?.id).toBe("t3");

    expect(engine.next()).toBe(false);
    expect(engine.getState().status).toBe("paused");
  });

  it("handles previous restart vs jumping back", () => {
    const engine = new PlayerEngine();
    engine.playQueue(tracks, 1);
    engine.setProgress(5000);
    engine.previous();
    expect(engine.getCurrentTrack()?.id).toBe("t2");
    expect(engine.getState().positionMs).toBe(0);

    engine.previous();
    expect(engine.getCurrentTrack()?.id).toBe("t1");
  });

  it("keeps current track aligned when removing earlier queue items", () => {
    const engine = new PlayerEngine();
    engine.playQueue(tracks, 2);
    engine.removeFromQueue(0);
    expect(engine.getCurrentTrack()?.id).toBe("t3");
    expect(engine.getState().currentIndex).toBe(1);
  });

  it("clamps volume between 0 and 1", () => {
    const engine = new PlayerEngine();
    engine.setVolume(2.5);
    expect(engine.getState().volume).toBe(1);
    engine.setVolume(-1);
    expect(engine.getState().volume).toBe(0);
  });

  it("supports repeat off, all, and one modes", () => {
    const engine = new PlayerEngine();
    engine.playQueue(tracks, 2);
    expect(engine.getState().repeatMode).toBe("off");
    expect(engine.next(true)).toBe(false);

    engine.cycleRepeatMode();
    expect(engine.getState().repeatMode).toBe("all");
    expect(engine.next(true)).toBe(true);
    expect(engine.getCurrentTrack()?.id).toBe("t1");

    engine.cycleRepeatMode();
    expect(engine.getState().repeatMode).toBe("one");
    expect(engine.next(true)).toBe(true);
    expect(engine.getCurrentTrack()?.id).toBe("t1");
  });
});
