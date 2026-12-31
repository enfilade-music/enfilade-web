import { describe, expect, it } from "vitest";
import { OfflineScrobbleQueue, type StorageLike } from "../src/player/scrobbleQueue";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe("OfflineScrobbleQueue", () => {
  it("enqueues with original timestamp and preserves remaining events on failure", async () => {
    const q = new OfflineScrobbleQueue(memoryStorage());
    q.enqueue({ track_id: "t1", played_ms: 90_000, position_ms: 90_000, completed: false, started_at: "2026-12-31T10:00:00.000Z" });
    q.enqueue({ track_id: "t2", played_ms: 120_000, position_ms: 120_000, completed: true, started_at: "2026-12-31T10:03:00.000Z" });

    let calls = 0;
    const res = await q.flush(async () => {
      calls += 1;
      if (calls === 2) throw new Error("offline");
    });

    expect(res).toEqual({ sent: 1, remaining: 1 });
    expect(q.list()[0].track_id).toBe("t2");
    expect(q.list()[0].started_at).toBe("2026-12-31T10:03:00.000Z");
  });
});
