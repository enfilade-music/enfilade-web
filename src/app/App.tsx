import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  type Album,
  type Artist,
  EnfiladeClient,
  type Playlist,
  type ScanJob,
  type StorageLocation,
  type Track,
} from "../api/client";
import { PlayerEngine, type PlayerState, type QueueTrack } from "../player/engine";

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function toQueueTrack(t: Track): QueueTrack {
  return {
    id: t.id,
    title: t.title,
    artist: t.artists?.join(", ") || "Unknown Artist",
    album: t.album_title,
    durationMs: t.duration_ms,
    artworkId: t.artwork_id,
    codec: t.files?.[0]?.codec,
  };
}

type Tab = "albums" | "artists" | "tracks" | "search" | "playlists" | "library";

export function App() {
  const client = useMemo(
    () =>
      new EnfiladeClient(localStorage.getItem("enfilade_server_url") || "", (tokens) => {
        if (tokens.accessToken) {
          localStorage.setItem("enfilade_access", tokens.accessToken);
          localStorage.setItem("enfilade_refresh", tokens.refreshToken);
        } else {
          localStorage.removeItem("enfilade_access");
          localStorage.removeItem("enfilade_refresh");
        }
      }),
    [],
  );

  const engine = useMemo(() => new PlayerEngine(), []);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeTrackRef = useRef<string | null>(null);

  const [serverUrl, setServerUrl] = useState(() => localStorage.getItem("enfilade_server_url") || "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authenticated, setAuthenticated] = useState(() => {
    const a = localStorage.getItem("enfilade_access") || "";
    const r = localStorage.getItem("enfilade_refresh") || "";
    if (a) {
      client.setTokens(a, r);
      return true;
    }
    return false;
  });

  const [tab, setTab] = useState<Tab>("albums");
  const [albums, setAlbums] = useState<Album[]>([]);
  const [artists, setArtists] = useState<Artist[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<{ album: Album; tracks: Track[] } | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [locations, setLocations] = useState<StorageLocation[]>([]);
  const [newLocName, setNewLocName] = useState("Main Library");
  const [newLocPath, setNewLocPath] = useState("");
  const [lastJob, setLastJob] = useState<ScanJob | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchTracks, setSearchTracks] = useState<Track[]>([]);
  const [showQueue, setShowQueue] = useState(false);
  const [player, setPlayer] = useState<PlayerState>(() => engine.getState());
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    return engine.subscribe((state) => {
      setPlayer(state);
      const audio = audioRef.current;
      if (!audio) return;
      audio.volume = state.volume;

      const current = engine.getCurrentTrack();
      if (!current) {
        activeTrackRef.current = null;
        audio.pause();
        audio.removeAttribute("src");
        return;
      }

      if (state.status === "loading" && activeTrackRef.current !== current.id) {
        activeTrackRef.current = current.id;
        void (async () => {
          try {
            const { stream_token } = await client.issueStreamToken(current.id);
            if (activeTrackRef.current !== current.id) return;
            audio.src = client.streamUrl(current.id, stream_token, "direct");
            await audio.play();
            engine.setStatus("playing");
          } catch (err) {
            if (activeTrackRef.current !== current.id) return;
            engine.setStatus("error", err instanceof Error ? err.message : "Stream error");
          }
        })();
      } else if (state.status === "paused" && !audio.paused) {
        audio.pause();
      } else if (state.status === "playing" && audio.paused && activeTrackRef.current === current.id) {
        void audio.play().catch((err) => engine.setStatus("error", String(err)));
      }
    });
  }, [client, engine]);

  const loadLibrary = async () => {
    try {
      const [al, ar, tr, pl, locs] = await Promise.all([
        client.listAlbums(),
        client.listArtists(),
        client.listTracks(),
        client.listPlaylists(),
        client.listStorageLocations(),
      ]);
      setAlbums(al.items);
      setArtists(ar.items);
      setTracks(tr.items);
      setPlaylists(pl.items);
      setLocations(locs.items);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to load library");
    }
  };

  useEffect(() => {
    if (authenticated) {
      void loadLibrary();
    }
  }, [authenticated]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError("");
    const normalized = serverUrl.trim().replace(/\/+$/, "");
    client.setBaseUrl(normalized);
    localStorage.setItem("enfilade_server_url", normalized);
    try {
      await client.login(username, password);
      setPassword("");
      setAuthenticated(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Login failed");
    }
  };

  const handleLogout = async () => {
    await client.logout().catch(() => undefined);
    engine.clearQueue();
    setAuthenticated(false);
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await client.search(searchQuery.trim());
    setSearchTracks(res.tracks);
  };

  const handleCreatePlaylist = async (e: FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    await client.createPlaylist(newPlaylistName.trim());
    setNewPlaylistName("");
    const pl = await client.listPlaylists();
    setPlaylists(pl.items);
  };

  const handleAddToPlaylist = async (playlistId: string, trackId: string) => {
    const pl = await client.getPlaylist(playlistId);
    const ids = (pl.items || []).map((i) => i.track_id);
    await client.replacePlaylistItems(playlistId, [...ids, trackId]);
    const refreshed = await client.listPlaylists();
    setPlaylists(refreshed.items);
    setStatusMessage(`Added track to "${pl.name}"`);
  };

  const pollScanJob = async (initial: ScanJob): Promise<ScanJob> => {
    let job = initial;
    setLastJob(job);
    while (job.status === "running") {
      setStatusMessage(
        `Scanning... scanned ${job.files_scanned} (+${job.files_added} / skipped ${job.files_skipped})`
      );
      await new Promise((resolve) => setTimeout(resolve, 1000));
      job = await client.getScanJob(job.id);
      setLastJob(job);
    }
    return job;
  };

  const handleAddLocation = async (e: FormEvent) => {
    e.preventDefault();
    if (!newLocName.trim() || !newLocPath.trim()) return;
    const loc = await client.createStorageLocation(newLocName.trim(), newLocPath.trim());
    setNewLocPath("");
    const initial = await client.scanStorageLocation(loc.id);
    const job = await pollScanJob(initial);
    setStatusMessage(`Scan ${job.status}: +${job.files_added} / skipped ${job.files_skipped}`);
    await loadLibrary();
  };

  const handleScan = async (id: string) => {
    setStatusMessage("Scanning...");
    const initial = await client.scanStorageLocation(id);
    const job = await pollScanJob(initial);
    setStatusMessage(`Scan ${job.status}: +${job.files_added} / skipped ${job.files_skipped}`);
    await loadLibrary();
  };

  const handleSeek = (ms: number) => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = ms / 1000;
    }
    engine.setProgress(ms);
  };

  if (!authenticated) {
    return (
      <div className="login-shell">
        <form className="login-card" onSubmit={handleLogin}>
          <h1>enfilade</h1>
          <p className="muted">Connect to your self-hosted music server</p>
          <label>
            Server URL (blank uses same-origin / dev proxy)
            <input
              type="text"
              placeholder="http://127.0.0.1:8080"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
            />
          </label>
          <label>
            Username
            <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label>
            Password
            <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {authError && <p className="error">{authError}</p>}
          <button type="submit">Connect & Sign In</button>
        </form>
      </div>
    );
  }

  const currentTrack = engine.getCurrentTrack();

  return (
    <div className="app-shell">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const durMs = Number.isFinite(el.duration) ? el.duration * 1000 : undefined;
          engine.setProgress(el.currentTime * 1000, durMs);
        }}
        onEnded={() => {
          if (currentTrack) {
            void client.recordPlaybackEvent(currentTrack.id, currentTrack.durationMs, currentTrack.durationMs, true).catch(() => undefined);
          }
          engine.next();
        }}
        onError={() => engine.setStatus("error", "Audio playback error")}
      />

      <aside className="sidebar">
        <div className="brand">enfilade</div>
        <nav>
          {(["albums", "artists", "tracks", "search", "playlists", "library"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => { setTab(t); setSelectedAlbum(null); }}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button className="ghost" onClick={handleLogout}>Sign out</button>
        </div>
      </aside>

      <main className="main">
        {statusMessage && <div className="banner">{statusMessage}</div>}

        {tab === "albums" && !selectedAlbum && (
          <section>
            <h2>Albums</h2>
            <div className="grid">
              {albums.map((al) => (
                <button
                  key={al.id}
                  className="card"
                  onClick={async () => setSelectedAlbum(await client.getAlbum(al.id))}
                >
                  <div className="card-title">{al.title}</div>
                  <div className="muted">{al.artist_name || "Unknown"} · {al.track_count || 0} tracks</div>
                </button>
              ))}
              {albums.length === 0 && <p className="muted">No albums indexed yet. Add a folder in Library.</p>}
            </div>
          </section>
        )}

        {tab === "albums" && selectedAlbum && (
          <section>
            <button className="ghost" onClick={() => setSelectedAlbum(null)}>← Back to Albums</button>
            <h2>{selectedAlbum.album.title}</h2>
            <p className="muted">{selectedAlbum.album.artist_name}</p>
            <TrackTable
              tracks={selectedAlbum.tracks}
              playlists={playlists}
              onPlay={(idx) => engine.playQueue(selectedAlbum.tracks.map(toQueueTrack), idx)}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
            />
          </section>
        )}

        {tab === "artists" && (
          <section>
            <h2>Artists</h2>
            <ul className="list">
              {artists.map((a) => <li key={a.id}>{a.name}</li>)}
            </ul>
          </section>
        )}

        {tab === "tracks" && (
          <section>
            <h2>Tracks</h2>
            <TrackTable
              tracks={tracks}
              playlists={playlists}
              onPlay={(idx) => engine.playQueue(tracks.map(toQueueTrack), idx)}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
            />
          </section>
        )}

        {tab === "search" && (
          <section>
            <h2>Search</h2>
            <form className="inline-form" onSubmit={handleSearch}>
              <input
                type="text"
                placeholder="Track, album, artist, composer, genre..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <button type="submit">Search</button>
            </form>
            <TrackTable
              tracks={searchTracks}
              playlists={playlists}
              onPlay={(idx) => engine.playQueue(searchTracks.map(toQueueTrack), idx)}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
            />
          </section>
        )}

        {tab === "playlists" && (
          <section>
            <h2>Playlists</h2>
            <form className="inline-form" onSubmit={handleCreatePlaylist}>
              <input
                type="text"
                placeholder="New playlist name"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
              />
              <button type="submit">Create</button>
            </form>
            <ul className="list">
              {playlists.map((pl) => (
                <li key={pl.id} className="list-row">
                  <span>{pl.name} <span className="muted">({pl.item_count} tracks)</span></span>
                  <button
                    className="ghost"
                    onClick={async () => {
                      await client.deletePlaylist(pl.id);
                      setPlaylists((await client.listPlaylists()).items);
                    }}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === "library" && (
          <section>
            <h2>Storage & Scanning</h2>
            <form className="inline-form" onSubmit={handleAddLocation}>
              <input type="text" placeholder="Name" value={newLocName} onChange={(e) => setNewLocName(e.target.value)} />
              <input type="text" placeholder="/path/to/music" value={newLocPath} onChange={(e) => setNewLocPath(e.target.value)} />
              <button type="submit">Add & Scan</button>
            </form>
            <ul className="list">
              {locations.map((loc) => (
                <li key={loc.id} className="list-row">
                  <span><strong>{loc.name}</strong> <span className="muted">({loc.health_status})</span></span>
                  <button onClick={() => handleScan(loc.id)}>Rescan</button>
                </li>
              ))}
            </ul>
            {lastJob && (
              <div className="job-box">
                <strong>Last Scan ({lastJob.status}):</strong> scanned {lastJob.files_scanned}, added {lastJob.files_added}, skipped {lastJob.files_skipped}, missing {lastJob.files_missing}
                {lastJob.unsupported_files && lastJob.unsupported_files.length > 0 && (
                  <ul>
                    {lastJob.unsupported_files.map((u) => (
                      <li key={u.object_key}>{u.object_key} — {u.reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      {showQueue && (
        <aside className="queue-panel">
          <div className="list-row">
            <strong>Queue ({player.queue.length})</strong>
            <button className="ghost" onClick={() => engine.clearQueue()}>Clear</button>
          </div>
          <ul className="list">
            {player.queue.map((qt, i) => (
              <li key={`${qt.id}-${i}`} className={`list-row ${i === player.currentIndex ? "current" : ""}`}>
                <button className="link" onClick={() => engine.playQueue(player.queue, i)}>
                  {qt.title} <span className="muted">— {qt.artist}</span>
                </button>
                <button className="ghost" onClick={() => engine.removeFromQueue(i)}>×</button>
              </li>
            ))}
          </ul>
        </aside>
      )}

      <footer className="player-bar">
        <div className="now-playing">
          {currentTrack ? (
            <>
              <div className="np-title">{currentTrack.title}</div>
              <div className="muted">{currentTrack.artist}{currentTrack.codec ? ` · ${currentTrack.codec.toUpperCase()}` : ""}</div>
            </>
          ) : (
            <span className="muted">Nothing playing</span>
          )}
        </div>

        <div className="controls">
          <div className="buttons">
            <button className="ghost" onClick={() => engine.previous()}>Prev</button>
            <button
              onClick={() => {
                if (player.status === "playing") engine.setStatus("paused");
                else if (currentTrack) engine.setStatus("playing");
              }}
            >
              {player.status === "playing" ? "Pause" : "Play"}
            </button>
            <button className="ghost" onClick={() => engine.next()}>Next</button>
          </div>
          <div className="seek">
            <span className="muted">{formatTime(player.positionMs)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, player.durationMs)}
              value={Math.min(player.positionMs, player.durationMs || 0)}
              onChange={(e) => handleSeek(Number(e.target.value))}
            />
            <span className="muted">{formatTime(player.durationMs)}</span>
          </div>
        </div>

        <div className="right-controls">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={player.volume}
            onChange={(e) => engine.setVolume(Number(e.target.value))}
          />
          <button className="ghost" onClick={() => setShowQueue((v) => !v)}>
            Queue ({player.queue.length})
          </button>
        </div>
      </footer>
    </div>
  );
}

function TrackTable({
  tracks,
  playlists,
  onPlay,
  onEnqueue,
  onAddToPlaylist,
}: {
  tracks: Track[];
  playlists: Playlist[];
  onPlay: (index: number) => void;
  onEnqueue: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
}) {
  if (tracks.length === 0) return <p className="muted">No tracks.</p>;
  return (
    <table className="tracks">
      <thead>
        <tr>
          <th>#</th>
          <th>Title</th>
          <th>Artist</th>
          <th>Codec</th>
          <th>Time</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {tracks.map((t, i) => (
          <tr key={t.id}>
            <td>{t.track_number || i + 1}</td>
            <td><button className="link" onClick={() => onPlay(i)}>{t.title}</button></td>
            <td className="muted">{t.artists?.join(", ") || "—"}</td>
            <td className="muted">{t.files?.[0]?.codec?.toUpperCase() || "—"}</td>
            <td className="muted">{formatTime(t.duration_ms)}</td>
            <td className="actions">
              <button className="ghost" onClick={() => onEnqueue(t)}>+ Queue</button>
              {playlists[0] && (
                <button className="ghost" onClick={() => onAddToPlaylist(playlists[0].id, t.id)}>+ Playlist</button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
