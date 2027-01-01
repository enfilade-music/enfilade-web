import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  type Album,
  type Artist,
  EnfiladeClient,
  type Playlist,
  type ScanJob,
  type ServerInfo,
  type StorageLocation,
  type Track,
  type UserProfile,
} from "../api/client";
import { PlayerEngine, type PlayerState, type QueueTrack } from "../player/engine";
import { OfflineScrobbleQueue } from "../player/scrobbleQueue";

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

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function primaryArtist(t: Track): string {
  return t.artists?.[0]?.trim() || "Unknown Artist";
}

function artistSortKey(name: string): string {
  return name.trim().replace(/^(the|a)\s+/i, "").toLowerCase();
}

function artistSortBucket(key: string): number {
  const ch = key.charAt(0);
  if (ch >= "0" && ch <= "9") return 0;
  if (ch >= "a" && ch <= "z") return 1;
  return 2;
}

function compareArtistNames(a: string, b: string): number {
  const ka = artistSortKey(a);
  const kb = artistSortKey(b);
  const ba = artistSortBucket(ka);
  const bb = artistSortBucket(kb);
  if (ba !== bb) return ba - bb;
  return ka.localeCompare(kb);
}

function Artwork({
  client,
  artworkId,
  className = "art-card",
}: {
  client: EnfiladeClient;
  artworkId?: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!artworkId) {
      setSrc(null);
      return;
    }
    void client.fetchArtworkObjectUrl(artworkId).then((url) => {
      if (active) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [client, artworkId]);

  if (!src) return <div className={`${className} art-placeholder`} aria-hidden="true">♪</div>;
  return <img src={src} alt="" className={className} />;
}

function scrobbleThresholdMs(durationMs: number): number {
  if (durationMs <= 0) return 240_000;
  return Math.min(Math.floor(durationMs / 2), 240_000);
}

type Tab = "artists" | "albums" | "tracks" | "search" | "playlists" | "library";
type SortMode = "artist" | "title" | "album";
type PlaySource =
  | { kind: "all_tracks" }
  | { kind: "album"; album: Album; artistName?: string }
  | { kind: "artist"; artistName: string }
  | { kind: "playlist"; playlist: Playlist };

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
  const scrobbleQueue = useMemo(() => new OfflineScrobbleQueue(), []);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preloadAudioRef = useRef<HTMLAudioElement | null>(null);
  const preloadedRef = useRef<{ trackId: string; url: string } | null>(null);
  const activeTrackRef = useRef<string | null>(null);
  const scrobbledRef = useRef<string | null>(null);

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

  const [tab, setTab] = useState<Tab>("artists");
  const [albums, setAlbums] = useState<Album[]>([]);
  const [, setArtists] = useState<Artist[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<{ album: Album; tracks: Track[] } | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("artist");
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [favoritePlaylistId, setFavoritePlaylistId] = useState<string | null>(null);
  const [favoriteTrackIds, setFavoriteTrackIds] = useState<Set<string>>(() => new Set());
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [pendingDeletePlaylist, setPendingDeletePlaylist] = useState<Playlist | null>(null);
  const [playSource, setPlaySource] = useState<PlaySource | null>(null);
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
  const [albumMenu, setAlbumMenu] = useState<{ album: Album; x: number; y: number } | null>(null);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [newUserName, setNewUserName] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [newUserRole, setNewUserRole] = useState<"member" | "admin">("member");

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
            const pre = preloadedRef.current;
            let srcUrl: string;
            if (pre && pre.trackId === current.id) {
              srcUrl = pre.url;
              preloadedRef.current = null;
            } else {
              const { stream_token } = await client.issueStreamToken(current.id);
              if (activeTrackRef.current !== current.id) return;
              srcUrl = client.streamUrl(current.id, stream_token, "direct");
            }
            audio.src = srcUrl;
            await audio.play();
            engine.setStatus("playing");
            const nextTrack = engine.getNextTrack();
            if (nextTrack && preloadedRef.current?.trackId !== nextTrack.id) {
              void client.issueStreamToken(nextTrack.id).then(({ stream_token }) => {
                if (activeTrackRef.current !== current.id) return;
                const nextUrl = client.streamUrl(nextTrack.id, stream_token, "direct");
                preloadedRef.current = { trackId: nextTrack.id, url: nextUrl };
                if (preloadAudioRef.current) {
                  preloadAudioRef.current.src = nextUrl;
                  preloadAudioRef.current.load();
                }
              }).catch(() => undefined);
            }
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
        client.listAllAlbums(),
        client.listArtists(),
        client.listAllTracks(),
        client.listPlaylists(),
        client.listStorageLocations(),
      ]);
      let fav = pl.items.find((p) => p.name.toLowerCase() === "favorites");
      let finalPlaylists = pl.items;
      if (!fav) {
        fav = await client.createPlaylist("Favorites");
        finalPlaylists = (await client.listPlaylists()).items;
      }
      finalPlaylists = [...finalPlaylists].sort((a, b) => {
        const af = a.name.toLowerCase() === "favorites" ? 0 : 1;
        const bf = b.name.toLowerCase() === "favorites" ? 0 : 1;
        return af !== bf ? af - bf : a.name.localeCompare(b.name);
      });
      const favDetail = await client.getPlaylist(fav.id);
      setAlbums(al);
      setArtists(ar.items);
      setTracks(tr);
      setPlaylists(finalPlaylists);
      setFavoritePlaylistId(fav.id);
      setFavoriteTrackIds(new Set((favDetail.items || []).map((i) => i.track_id)));
      setLocations(locs.items);
      const [profile, info] = await Promise.all([
        client.getMe().catch(() => null),
        client.getServerInfo().catch(() => null),
      ]);
      if (profile) setMe(profile);
      if (info) setServerInfo(info);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to load library");
    }
  };

  const sortedAlbums = useMemo(() => {
    const copy = [...albums];
    copy.sort((a, b) => {
      if (sortMode === "artist") {
        const c = compareArtistNames(a.artist_name || "Unknown Artist", b.artist_name || "Unknown Artist");
        if (c !== 0) return c;
      }
      return a.title.localeCompare(b.title);
    });
    return copy;
  }, [albums, sortMode]);

  const artistsSummary = useMemo(() => {
    const map = new Map<string, { name: string; trackCount: number; albums: Set<string>; artworkId?: string }>();
    for (const t of tracks) {
      const name = primaryArtist(t);
      const entry = map.get(name) || { name, trackCount: 0, albums: new Set<string>(), artworkId: t.artwork_id };
      entry.trackCount += 1;
      if (t.album_title) entry.albums.add(t.album_title);
      if (!entry.artworkId && t.artwork_id) entry.artworkId = t.artwork_id;
      map.set(name, entry);
    }
    return Array.from(map.values()).sort((a, b) => compareArtistNames(a.name, b.name));
  }, [tracks]);

  const selectedArtistTracks = useMemo(() => {
    if (!selectedArtist) return [];
    return tracks
      .filter((t) => primaryArtist(t) === selectedArtist)
      .sort((a, b) => (a.album_title || "").localeCompare(b.album_title || "") || (a.track_number || 0) - (b.track_number || 0) || a.title.localeCompare(b.title));
  }, [selectedArtist, tracks]);

  const selectedArtistAlbums = useMemo(() => {
    if (!selectedArtist) return [];
    const albumTitles = new Set(selectedArtistTracks.map((t) => t.album_title).filter(Boolean));
    return albums
      .filter((al) => (al.artist_name || "").trim() === selectedArtist || (albumTitles.has(al.title) && selectedArtistTracks.some((t) => t.album_title === al.title)))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [selectedArtist, albums, selectedArtistTracks]);

  const sortedTracks = useMemo(() => {
    const copy = [...tracks];
    copy.sort((a, b) => {
      if (sortMode === "artist") {
        const ac = compareArtistNames(primaryArtist(a), primaryArtist(b));
        if (ac !== 0) return ac;
        const alc = (a.album_title || "").localeCompare(b.album_title || "");
        if (alc !== 0) return alc;
        return (a.track_number || 0) - (b.track_number || 0) || a.title.localeCompare(b.title);
      }
      if (sortMode === "album") {
        const alc = (a.album_title || "").localeCompare(b.album_title || "");
        if (alc !== 0) return alc;
        return (a.track_number || 0) - (b.track_number || 0) || a.title.localeCompare(b.title);
      }
      return a.title.localeCompare(b.title);
    });
    return copy;
  }, [tracks, sortMode]);

  const recordOrQueuePlaybackEvent = (trackId: string, playedMs: number, positionMs: number, completed: boolean) => {
    const startedAt = new Date().toISOString();
    void client.recordPlaybackEvent(trackId, playedMs, positionMs, completed, startedAt).catch(() => {
      scrobbleQueue.enqueue({
        track_id: trackId,
        played_ms: Math.round(playedMs),
        position_ms: Math.round(positionMs),
        completed,
        started_at: startedAt,
      });
    });
  };

  useEffect(() => {
    if (!authenticated) return;
    const flush = () => {
      void scrobbleQueue.flush((ev) =>
        client.recordPlaybackEvent(ev.track_id, ev.played_ms, ev.position_ms, ev.completed, ev.started_at).then(() => undefined),
      );
    };
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [authenticated, client, scrobbleQueue]);

  useEffect(() => {
    if (!authenticated) return;
    void loadLibrary();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadLibrary();
      }
    }, 30_000);
    const onFocus = () => {
      void loadLibrary();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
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

  const openArtist = (name: string) => {
    setSelectedAlbum(null);
    setSelectedPlaylist(null);
    setSelectedArtist(name);
    setTab("artists");
  };

  const openAlbumByTrack = async (track: Track) => {
    const artistName = track.artists?.[0]?.trim() || "Unknown Artist";
    const match =
      albums.find((a) => a.title === track.album_title && (!a.artist_name || a.artist_name === artistName)) ||
      albums.find((a) => a.title === track.album_title);
    if (!match) return;
    const detail = await client.getAlbum(match.id);
    setSelectedArtist(null);
    setSelectedPlaylist(null);
    setSelectedAlbum(detail);
    setTab("albums");
  };

  const openPlaySource = async () => {
    if (!playSource) return;
    if (playSource.kind === "album") {
      const detail = await client.getAlbum(playSource.album.id);
      setSelectedArtist(playSource.artistName || null);
      setSelectedPlaylist(null);
      setSelectedAlbum(detail);
    } else if (playSource.kind === "artist") {
      openArtist(playSource.artistName);
    } else if (playSource.kind === "playlist") {
      const detail = await client.getPlaylist(playSource.playlist.id);
      setSelectedAlbum(null);
      setSelectedArtist(null);
      setSelectedPlaylist(detail);
      setTab("playlists");
    } else {
      setSelectedAlbum(null);
      setSelectedArtist(null);
      setSelectedPlaylist(null);
      setTab("tracks");
    }
  };

  const handleLogout = async () => {
    await client.logout().catch(() => undefined);
    engine.clearQueue();
    setAuthenticated(false);
  };

  const handleFetchArtwork = async (album: Album) => {
    setStatusMessage(`Fetching artwork for "${album.title}"...`);
    try {
      await client.fetchAlbumArtwork(album.id);
      await loadLibrary();
      setStatusMessage(`Artwork updated for "${album.title}"`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Artwork fetch failed");
    }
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

  const selectedPlaylistTracks = useMemo(() => {
    if (!selectedPlaylist?.items) return [];
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return selectedPlaylist.items.map((item) => byId.get(item.track_id)).filter((t): t is Track => Boolean(t));
  }, [selectedPlaylist, tracks]);

  const handleToggleFavorite = async (trackId: string) => {
    const wasFav = favoriteTrackIds.has(trackId);
    setFavoriteTrackIds((prev) => {
      const next = new Set(prev);
      if (wasFav) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
    const favId =
      favoritePlaylistId ||
      playlists.find((p) => p.name.toLowerCase() === "favorites")?.id ||
      (await client.createPlaylist("Favorites")).id;
    const pl = await client.getPlaylist(favId);
    const ids = (pl.items || []).map((i) => i.track_id);
    const nextIds = wasFav ? ids.filter((id) => id !== trackId) : ids.includes(trackId) ? ids : [...ids, trackId];
    const updated = await client.replacePlaylistItems(favId, nextIds);
    setFavoritePlaylistId(favId);
    setFavoriteTrackIds(new Set(nextIds));
    if (selectedPlaylist?.id === favId) setSelectedPlaylist(updated);
    const list = (await client.listPlaylists()).items.sort((a, b) => {
      const af = a.name.toLowerCase() === "favorites" ? 0 : 1;
      const bf = b.name.toLowerCase() === "favorites" ? 0 : 1;
      return af !== bf ? af - bf : a.name.localeCompare(b.name);
    });
    setPlaylists(list);
  };

  const handleAddToPlaylist = async (playlistId: string, trackId: string) => {
    const pl = await client.getPlaylist(playlistId);
    const ids = (pl.items || []).map((i) => i.track_id);
    if (!ids.includes(trackId)) {
      const updated = await client.replacePlaylistItems(playlistId, [...ids, trackId]);
      if (selectedPlaylist?.id === playlistId) setSelectedPlaylist(updated);
      const refreshed = await client.listPlaylists();
      setPlaylists(refreshed.items);
      setStatusMessage(`Added track to "${pl.name}"`);
    } else {
      setStatusMessage(`Already in "${pl.name}"`);
    }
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
      <audio ref={preloadAudioRef} preload="auto" style={{ display: "none" }} />
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const posMs = el.currentTime * 1000;
          const durMs = Number.isFinite(el.duration) ? el.duration * 1000 : undefined;
          engine.setProgress(posMs, durMs);
          if (currentTrack && scrobbledRef.current !== currentTrack.id) {
            const effectiveDur = durMs || currentTrack.durationMs;
            if (posMs >= scrobbleThresholdMs(effectiveDur)) {
              scrobbledRef.current = currentTrack.id;
              recordOrQueuePlaybackEvent(currentTrack.id, posMs, posMs, false);
            }
          }
        }}
        onEnded={() => {
          if (currentTrack) {
            scrobbledRef.current = null;
            recordOrQueuePlaybackEvent(currentTrack.id, currentTrack.durationMs, currentTrack.durationMs, true);
          }
          const repeatOne = player.repeatMode === "one";
          engine.next(true);
          if (repeatOne && audioRef.current) {
            audioRef.current.currentTime = 0;
            void audioRef.current.play().then(() => engine.setStatus("playing")).catch(() => undefined);
          }
        }}
        onError={() => engine.setStatus("error", "Audio playback error")}
      />

      <aside className="sidebar">
        <div className="brand">enfilade</div>
        <nav>
          {(["artists", "albums", "tracks", "search", "playlists", "library"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => { setTab(t); setSelectedAlbum(null); setSelectedArtist(null); }}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>
        <button className="shuffle-btn" disabled={tracks.length === 0} onClick={() => { setPlaySource({ kind: "all_tracks" }); engine.playQueue(shuffle(tracks).map(toQueueTrack), 0); }}>
          Shuffle All
        </button>
        <button className="ghost" onClick={() => void loadLibrary()}>
          Refresh
        </button>
        <div className="sidebar-footer">
          <button className="ghost" onClick={handleLogout}>Sign out</button>
        </div>
      </aside>

      <main className="main">
        {statusMessage && <div className="banner">{statusMessage}</div>}

        {selectedAlbum && (
          <section>
            <div className="toolbar">
              <div className="toolbar-left">
                <button className="ghost" onClick={() => setSelectedAlbum(null)}>
                  ← {selectedArtist || "Albums"}
                </button>
                <Artwork client={client} artworkId={selectedAlbum.album.artwork_id} className="art-sm" />
                <div>
                  <h2 style={{ margin: 0 }} title={selectedAlbum.album.title}>{selectedAlbum.album.title}</h2>
                  <div className="muted" title={selectedAlbum.album.artist_name || "Unknown Artist"}>{selectedAlbum.album.artist_name || "Unknown Artist"} · {selectedAlbum.tracks.length} tracks</div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => { setPlaySource({ kind: "album", album: selectedAlbum.album, artistName: selectedArtist || undefined }); engine.playQueue(selectedAlbum.tracks.map(toQueueTrack), 0); }}>
                  Play
                </button>
                <button className="ghost" onClick={() => { setPlaySource({ kind: "album", album: selectedAlbum.album, artistName: selectedArtist || undefined }); engine.playQueue(shuffle(selectedAlbum.tracks).map(toQueueTrack), 0); }}>
                  Shuffle Album
                </button>
              </div>
            </div>
            <TrackTable
              tracks={selectedAlbum.tracks}
              playlists={playlists}
              onPlay={(idx) => { setPlaySource({ kind: "album", album: selectedAlbum.album, artistName: selectedArtist || undefined }); engine.playQueue(selectedAlbum.tracks.map(toQueueTrack), idx); }}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
              favoriteTrackIds={favoriteTrackIds}
              onToggleFavorite={handleToggleFavorite}
            />
          </section>
        )}

        {!selectedAlbum && tab === "artists" && !selectedArtist && (
          <section>
            <h2>Artists ({artistsSummary.length})</h2>
            <div className="grid">
              {artistsSummary.map((ar) => (
                <button key={ar.name} className="card" onClick={() => setSelectedArtist(ar.name)}>
                  <Artwork client={client} artworkId={ar.artworkId} className="art-card" />
                  <div className="card-title" title={ar.name}>{ar.name}</div>
                  <div className="muted">{ar.albums.size} albums · {ar.trackCount} tracks</div>
                </button>
              ))}
              {artistsSummary.length === 0 && <p className="muted">No artists indexed yet. Add a folder in Library.</p>}
            </div>
          </section>
        )}

        {!selectedAlbum && tab === "artists" && selectedArtist && (
          <section>
            <div className="toolbar">
              <div className="toolbar-left">
                <button className="ghost" onClick={() => setSelectedArtist(null)}>← Artists</button>
                <div>
                  <h2 style={{ margin: 0 }} title={selectedArtist}>{selectedArtist}</h2>
                  <div className="muted">
                    {selectedArtistAlbums.length > 0 ? `${selectedArtistAlbums.length} albums · ` : ""}{selectedArtistTracks.length} tracks
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => { setPlaySource({ kind: "artist", artistName: selectedArtist }); engine.playQueue(selectedArtistTracks.map(toQueueTrack), 0); }}>
                  Play
                </button>
                <button className="ghost" onClick={() => { setPlaySource({ kind: "artist", artistName: selectedArtist }); engine.playQueue(shuffle(selectedArtistTracks).map(toQueueTrack), 0); }}>
                  Shuffle Artist
                </button>
              </div>
            </div>
            {selectedArtistAlbums.length > 1 && (
              <div style={{ marginBottom: 20 }}>
                <div className="muted" style={{ marginBottom: 8 }}>Albums</div>
                <div className="grid">
                  {selectedArtistAlbums.map((al) => (
                    <button
                      key={al.id}
                      className="card"
                      title={al.title}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setAlbumMenu({ album: al, x: e.clientX, y: e.clientY });
                      }}
                      onClick={async () => setSelectedAlbum(await client.getAlbum(al.id))}
                    >
                      <Artwork client={client} artworkId={al.artwork_id} className="art-card" />
                      <div className="card-title">{al.title}</div>
                      <div className="muted">{al.track_count || 0} tracks</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <TrackTable
              tracks={selectedArtistTracks}
              playlists={playlists}
              onPlay={(idx) => { setPlaySource({ kind: "artist", artistName: selectedArtist }); engine.playQueue(selectedArtistTracks.map(toQueueTrack), idx); }}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
              favoriteTrackIds={favoriteTrackIds}
              onToggleFavorite={handleToggleFavorite}
            />
          </section>
        )}

        {!selectedAlbum && tab === "albums" && (
          <section>
            <div className="toolbar">
              <h2 style={{ margin: 0 }}>Albums ({sortedAlbums.length})</h2>
              <div className="sort-group">
                <span className="muted">Sort:</span>
                <button className={sortMode === "artist" ? "chip active" : "chip"} onClick={() => setSortMode("artist")}>Artist</button>
                <button className={sortMode === "title" ? "chip active" : "chip"} onClick={() => setSortMode("title")}>Title</button>
              </div>
            </div>
            <div className="grid">
              {sortedAlbums.map((al) => (
                <button
                  key={al.id}
                  className="card"
                  title={al.title}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setAlbumMenu({ album: al, x: e.clientX, y: e.clientY });
                  }}
                  onClick={async () => setSelectedAlbum(await client.getAlbum(al.id))}
                >
                  <Artwork client={client} artworkId={al.artwork_id} className="art-card" />
                  <div className="card-title" title={al.title}>{al.title}</div>
                  <div className="muted" title={al.artist_name || "Unknown"}>{al.artist_name || "Unknown"} · {al.track_count || 0} tracks</div>
                </button>
              ))}
              {sortedAlbums.length === 0 && <p className="muted">No albums indexed yet. Add a folder in Library.</p>}
            </div>
          </section>
        )}

        {!selectedAlbum && tab === "tracks" && (
          <section>
            <div className="toolbar">
              <h2 style={{ margin: 0 }}>Tracks ({sortedTracks.length})</h2>
              <div className="sort-group">
                <span className="muted">Sort:</span>
                <button className={sortMode === "artist" ? "chip active" : "chip"} onClick={() => setSortMode("artist")}>Artist</button>
                <button className={sortMode === "title" ? "chip active" : "chip"} onClick={() => setSortMode("title")}>Title</button>
                <button className={sortMode === "album" ? "chip active" : "chip"} onClick={() => setSortMode("album")}>Album</button>
              </div>
            </div>
            <TrackTable
              tracks={sortedTracks}
              playlists={playlists}
              onPlay={(idx) => { setPlaySource({ kind: "all_tracks" }); engine.playQueue(sortedTracks.map(toQueueTrack), idx); }}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
              favoriteTrackIds={favoriteTrackIds}
              onToggleFavorite={handleToggleFavorite}
              onOpenArtist={openArtist}
              onOpenAlbum={(t) => void openAlbumByTrack(t)}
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
              favoriteTrackIds={favoriteTrackIds}
              onToggleFavorite={handleToggleFavorite}
              onOpenArtist={openArtist}
              onOpenAlbum={(t) => void openAlbumByTrack(t)}
            />
          </section>
        )}

        {tab === "playlists" && !selectedPlaylist && (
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
                  <button className="link" onClick={async () => setSelectedPlaylist(await client.getPlaylist(pl.id))}>
                    {pl.name} <span className="muted">({pl.item_count} tracks)</span>
                  </button>
                  {pl.name.toLowerCase() !== "favorites" && (
                    <button
                      className="ghost"
                      onClick={() => setPendingDeletePlaylist(pl)}
                    >
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === "playlists" && selectedPlaylist && (
          <section>
            <div className="toolbar">
              <div className="toolbar-left">
                <button className="ghost" onClick={() => setSelectedPlaylist(null)}>← Playlists</button>
                <div>
                  <h2 style={{ margin: 0 }}>{selectedPlaylist.name}</h2>
                  <div className="muted">{selectedPlaylistTracks.length} tracks</div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button disabled={selectedPlaylistTracks.length === 0} onClick={() => { setPlaySource({ kind: "playlist", playlist: selectedPlaylist }); engine.playQueue(selectedPlaylistTracks.map(toQueueTrack), 0); }}>
                  Play
                </button>
                <button className="ghost" disabled={selectedPlaylistTracks.length === 0} onClick={() => { setPlaySource({ kind: "playlist", playlist: selectedPlaylist }); engine.playQueue(shuffle(selectedPlaylistTracks).map(toQueueTrack), 0); }}>
                  Shuffle Playlist
                </button>
              </div>
            </div>
            <TrackTable
              tracks={selectedPlaylistTracks}
              playlists={playlists}
              onPlay={(idx) => { setPlaySource({ kind: "playlist", playlist: selectedPlaylist }); engine.playQueue(selectedPlaylistTracks.map(toQueueTrack), idx); }}
              onEnqueue={(t) => engine.enqueue(toQueueTrack(t))}
              onAddToPlaylist={handleAddToPlaylist}
              favoriteTrackIds={favoriteTrackIds}
              onToggleFavorite={handleToggleFavorite}
            />
          </section>
        )}

        {tab === "library" && (
          <section>
            <h2>Storage & Scanning</h2>
            {serverInfo && (
              <div className="job-box" style={{ marginTop: 0, marginBottom: 16 }}>
                <strong>{serverInfo.name} v{serverInfo.version}</strong>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                  {Object.entries(serverInfo.features).map(([k, v]) => (
                    <span key={k} className={v ? "chip active" : "chip"}>
                      {k}: {v ? "on" : "off"}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <form className="inline-form" onSubmit={handleAddLocation}>
              <input type="text" placeholder="Name" value={newLocName} onChange={(e) => setNewLocName(e.target.value)} />
              <input type="text" placeholder="/path/to/music" value={newLocPath} onChange={(e) => setNewLocPath(e.target.value)} />
              <button type="submit">Add & Scan</button>
            </form>
            <ul className="list">
              {locations.map((loc) => (
                <li key={loc.id} className="list-row">
                  <span><strong>{loc.name}</strong> <span className="muted">({loc.health_status})</span></span>
                  <div className="actions">
                    <button
                      className="ghost"
                      onClick={async () => {
                        try {
                          await client.testStorageLocation(loc.id);
                          setStatusMessage(`"${loc.name}" probe OK`);
                        } catch (err) {
                          setStatusMessage(err instanceof Error ? err.message : "Probe failed");
                        }
                      }}
                    >
                      Test
                    </button>
                    <button onClick={() => handleScan(loc.id)}>Rescan</button>
                  </div>
                </li>
              ))}
            </ul>
            {me?.role === "admin" && (
              <div style={{ marginTop: 20 }}>
                <h3>Create User</h3>
                <form
                  className="inline-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newUserName.trim() || newUserPass.length < 8) {
                      setStatusMessage("Username required and password must be at least 8 characters.");
                      return;
                    }
                    try {
                      const u = await client.createUser(newUserName.trim(), newUserPass, newUserRole);
                      setNewUserName("");
                      setNewUserPass("");
                      setStatusMessage(`Created user "${u.username}" (${u.role})`);
                    } catch (err) {
                      setStatusMessage(err instanceof Error ? err.message : "Failed to create user");
                    }
                  }}
                >
                  <input type="text" placeholder="Username" value={newUserName} onChange={(e) => setNewUserName(e.target.value)} required />
                  <input type="password" placeholder="Password (min 8 chars)" value={newUserPass} onChange={(e) => setNewUserPass(e.target.value)} required />
                  <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as "member" | "admin")}>
                    <option value="member">member</option>
                    <option value="admin">admin</option>
                  </select>
                  <button type="submit">Create User</button>
                </form>
              </div>
            )}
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
        <div className="now-playing np-wrap">
          <Artwork client={client} artworkId={currentTrack?.artworkId} className="art-sm" />
          <div className="np-text">
            {currentTrack ? (
              <>
                <button className="link np-title" title={currentTrack.title} onClick={() => void openPlaySource()}>
                  {currentTrack.title}
                </button>
                <button
                  className="link muted"
                  title={`${currentTrack.artist}${currentTrack.codec ? ` · ${currentTrack.codec.toUpperCase()}` : ""}`}
                  onClick={() => openArtist(currentTrack.artist.split(",")[0].trim() || "Unknown Artist")}
                >
                  {currentTrack.artist}{currentTrack.codec ? ` · ${currentTrack.codec.toUpperCase()}` : ""}
                </button>
                {player.error && <div className="error">{player.error}</div>}
              </>
            ) : (
              <span className="muted">Nothing playing</span>
            )}
          </div>
        </div>

        <div className="controls">
          <div className="buttons">
            {currentTrack && (
              <button className="ghost" onClick={() => void handleToggleFavorite(currentTrack.id)} aria-label="Toggle favorite">
                {favoriteTrackIds.has(currentTrack.id) ? "♥" : "♡"}
              </button>
            )}
            <button className={player.repeatMode !== "off" ? "chip active" : "chip"} onClick={() => engine.cycleRepeatMode()}>
              Repeat: {player.repeatMode === "off" ? "Off" : player.repeatMode === "all" ? "All" : "One"}
            </button>
            <button className="ghost" onClick={() => engine.previous()}>Prev</button>
            <button
              onClick={() => {
                if (player.status === "playing") {
                  engine.setStatus("paused");
                } else if (currentTrack) {
                  engine.setStatus("playing");
                } else if (selectedAlbum && selectedAlbum.tracks.length > 0) {
                  setPlaySource({ kind: "album", album: selectedAlbum.album, artistName: selectedArtist || undefined });
                  engine.playQueue(selectedAlbum.tracks.map(toQueueTrack), 0);
                } else if (tab === "artists" && selectedArtist && selectedArtistTracks.length > 0) {
                  setPlaySource({ kind: "artist", artistName: selectedArtist });
                  engine.playQueue(selectedArtistTracks.map(toQueueTrack), 0);
                } else if (tab === "playlists" && selectedPlaylist && selectedPlaylistTracks.length > 0) {
                  setPlaySource({ kind: "playlist", playlist: selectedPlaylist });
                  engine.playQueue(selectedPlaylistTracks.map(toQueueTrack), 0);
                } else if (sortedTracks.length > 0) {
                  setPlaySource({ kind: "all_tracks" });
                  engine.playQueue(sortedTracks.map(toQueueTrack), 0);
                }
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

      {albumMenu && (
        <div className="ctx-backdrop" onClick={() => setAlbumMenu(null)} onContextMenu={(e) => { e.preventDefault(); setAlbumMenu(null); }}>
          <div
            className="ctx-menu"
            style={{ top: Math.min(albumMenu.y, window.innerHeight - 160), left: Math.min(albumMenu.x, window.innerWidth - 200) }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="ctx-item"
              onClick={async () => {
                const target = albumMenu.album;
                setAlbumMenu(null);
                const detail = await client.getAlbum(target.id);
                setPlaySource({ kind: "album", album: detail.album || target, artistName: selectedArtist || undefined });
                engine.playQueue(detail.tracks.map(toQueueTrack), 0);
              }}
            >
              Play Album
            </button>
            <button
              className="ctx-item"
              onClick={async () => {
                const target = albumMenu.album;
                setAlbumMenu(null);
                const detail = await client.getAlbum(target.id);
                setPlaySource({ kind: "album", album: detail.album || target, artistName: selectedArtist || undefined });
                engine.playQueue(shuffle(detail.tracks).map(toQueueTrack), 0);
              }}
            >
              Shuffle Album
            </button>
            {me?.role === "admin" && !albumMenu.album.artwork_id && (
              <button
                className="ctx-item"
                onClick={() => {
                  const target = albumMenu.album;
                  setAlbumMenu(null);
                  void handleFetchArtwork(target);
                }}
              >
                Fetch Cover Art
              </button>
            )}
            {me?.role === "admin" && (
              <button
                className="ctx-item"
                onClick={() => {
                  const target = albumMenu.album;
                  setAlbumMenu(null);
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = "image/jpeg,image/png,image/webp";
                  input.onchange = async () => {
                    const file = input.files?.[0];
                    if (!file) return;
                    setStatusMessage(`Uploading cover for "${target.title}"...`);
                    try {
                      await client.uploadAlbumArtwork(target.id, file);
                      await loadLibrary();
                      setStatusMessage(`Cover uploaded for "${target.title}"`);
                    } catch (err) {
                      setStatusMessage(err instanceof Error ? err.message : "Upload failed");
                    }
                  };
                  input.click();
                }}
              >
                Upload Cover Art
              </button>
            )}
          </div>
        </div>
      )}

      {pendingDeletePlaylist && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="del-pl-title">
          <div className="modal-card">
            <h3 id="del-pl-title" style={{ margin: 0 }}>Delete playlist?</h3>
            <p className="muted" style={{ margin: 0 }}>
              Delete &ldquo;{pendingDeletePlaylist.name}&rdquo; ({pendingDeletePlaylist.item_count} tracks)?
            </p>
            <div className="modal-actions">
              <button className="ghost" onClick={() => setPendingDeletePlaylist(null)}>Cancel</button>
              <button
                className="danger-btn"
                onClick={async () => {
                  const target = pendingDeletePlaylist;
                  setPendingDeletePlaylist(null);
                  await client.deletePlaylist(target.id);
                  const refreshed = (await client.listPlaylists()).items.sort((a, b) => {
                    const af = a.name.toLowerCase() === "favorites" ? 0 : 1;
                    const bf = b.name.toLowerCase() === "favorites" ? 0 : 1;
                    return af !== bf ? af - bf : a.name.localeCompare(b.name);
                  });
                  setPlaylists(refreshed);
                  setStatusMessage(`Deleted playlist "${target.name}"`);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TrackTable({
  tracks,
  playlists,
  favoriteTrackIds,
  onToggleFavorite,
  onPlay,
  onEnqueue,
  onAddToPlaylist,
  onOpenArtist,
  onOpenAlbum,
}: {
  tracks: Track[];
  playlists: Playlist[];
  favoriteTrackIds: Set<string>;
  onToggleFavorite: (trackId: string) => void;
  onPlay: (index: number) => void;
  onEnqueue: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onOpenArtist?: (artistName: string) => void;
  onOpenAlbum?: (track: Track) => void;
}) {
  if (tracks.length === 0) return <p className="muted">No tracks.</p>;
  return (
    <table className="tracks">
      <thead>
        <tr>
          <th>#</th>
          <th>Title</th>
          <th>Artist</th>
          <th>Album</th>
          <th>Codec</th>
          <th>Time</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {tracks.map((t, i) => {
          const artistLabel = t.artists?.join(", ") || "—";
          const firstArtist = t.artists?.[0]?.trim() || "";
          return (
          <tr key={t.id}>
            <td>{t.track_number || i + 1}</td>
            <td><button className="link" title={t.title} onClick={() => onPlay(i)}>{t.title}</button></td>
            <td className="muted" title={artistLabel}>
              {onOpenArtist && firstArtist ? (
                <button className="link muted" title={artistLabel} onClick={() => onOpenArtist(firstArtist)}>{artistLabel}</button>
              ) : (
                artistLabel
              )}
            </td>
            <td className="muted" title={t.album_title || ""}>
              {onOpenAlbum && t.album_title ? (
                <button className="link muted" title={t.album_title} onClick={() => onOpenAlbum(t)}>{t.album_title}</button>
              ) : (
                t.album_title || "—"
              )}
            </td>
            <td className="muted">{t.files?.[0]?.codec?.toUpperCase() || "—"}</td>
            <td className="muted">{formatTime(t.duration_ms)}</td>
            <td className="actions">
              <button className="ghost" onClick={() => onToggleFavorite(t.id)} aria-label="Toggle favorite">
                {favoriteTrackIds.has(t.id) ? "♥" : "♡"}
              </button>
              <button className="ghost" onClick={() => onEnqueue(t)}>+ Queue</button>
              {playlists.length > 0 && (
                <select
                  defaultValue=""
                  aria-label="Add to playlist"
                  onChange={(e) => {
                    const pid = e.target.value;
                    e.target.value = "";
                    if (pid) onAddToPlaylist(pid, t.id);
                  }}
                >
                  <option value="">+ Playlist</option>
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>{pl.name}</option>
                  ))}
                </select>
              )}
            </td>
          </tr>
          );
        })}
      </tbody>
    </table>
  );
}
