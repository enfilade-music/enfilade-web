export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code: string;
  request_id?: string;
  retryable?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(problem: ProblemDetails) {
    super(problem.detail || problem.title || problem.code);
    this.status = problem.status;
    this.code = problem.code;
    this.retryable = Boolean(problem.retryable);
  }
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in_seconds: number;
  device_id: string;
}

export interface Artist {
  id: string;
  name: string;
  sort_name: string;
}

export interface Album {
  id: string;
  title: string;
  sort_title: string;
  artist_name?: string;
  original_year?: number;
  artwork_id?: string;
  track_count?: number;
}

export interface MusicFile {
  id: string;
  codec: string;
  container: string;
  bitrate_kbps: number;
  sample_rate_hz: number;
  bit_depth?: number;
  channels: number;
  size_bytes: number;
  status: string;
}

export interface Track {
  id: string;
  title: string;
  album_id?: string;
  album_title?: string;
  artists?: string[];
  artwork_id?: string;
  disc_number: number;
  track_number: number;
  duration_ms: number;
  year?: number;
  files?: MusicFile[];
}

export interface Page<T> {
  items: T[];
  next_cursor?: string;
  has_more: boolean;
}

export interface SearchResult {
  query: string;
  artists: Artist[];
  albums: Album[];
  tracks: Track[];
}

export interface PlaylistItem {
  id: string;
  playlist_id: string;
  track_id: string;
  position: number;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  visibility: string;
  item_count: number;
  items?: PlaylistItem[];
}

export interface StorageLocation {
  id: string;
  name: string;
  provider_type: string;
  config_json: string;
  health_status: string;
  last_scan_at?: string;
  last_error?: string;
}

export interface ScanJob {
  id: string;
  storage_location_id: string;
  status: string;
  files_scanned: number;
  files_added: number;
  files_updated: number;
  files_skipped: number;
  files_missing: number;
  unsupported_files?: Array<{ object_key: string; reason: string }>;
  error?: string;
}

export interface ServerInfo {
  name: string;
  version: string;
  api_versions: string[];
  features: Record<string, boolean>;
}

export interface UserProfile {
  id: string;
  username: string;
  role: string;
}

export class EnfiladeClient {
  private baseUrl: string;
  private accessToken = "";
  private refreshToken = "";
  private onTokensChanged?: (tokens: { accessToken: string; refreshToken: string }) => void;

  constructor(baseUrl = "", onTokensChanged?: (tokens: { accessToken: string; refreshToken: string }) => void) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.onTokensChanged = onTokensChanged;
  }

  setBaseUrl(url: string) {
    this.baseUrl = url.replace(/\/+$/, "");
  }

  setTokens(accessToken: string, refreshToken: string) {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  clearTokens() {
    this.accessToken = "";
    this.refreshToken = "";
  }

  hasSession(): boolean {
    return this.accessToken !== "";
  }

  getServerInfo(): Promise<ServerInfo> {
    return this.request<ServerInfo>("GET", "/api/v1/server/info", undefined, false);
  }

  getMe(): Promise<UserProfile> {
    return this.request<UserProfile>("GET", "/api/v1/users/me");
  }

  createUser(username: string, password: string, role: "member" | "admin"): Promise<UserProfile> {
    return this.request<UserProfile>("POST", "/api/v1/users", { username, password, role });
  }

  testStorageLocation(id: string): Promise<unknown> {
    return this.request("POST", `/api/v1/storage-locations/${encodeURIComponent(id)}/test`);
  }

  async login(username: string, password: string): Promise<TokenResponse> {
    const res = await this.request<TokenResponse>(
      "POST",
      "/api/v1/auth/login",
      {
        username,
        password,
        device_name: "enfilade-web",
        platform: "browser",
        client_name: "enfilade-web",
        client_version: "0.1.0",
      },
      false,
    );
    this.accessToken = res.access_token;
    this.refreshToken = res.refresh_token;
    this.onTokensChanged?.({ accessToken: this.accessToken, refreshToken: this.refreshToken });
    return res;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>("POST", "/api/v1/auth/logout");
    } finally {
      this.clearTokens();
      this.onTokensChanged?.({ accessToken: "", refreshToken: "" });
    }
  }

  listArtists(limit = 100): Promise<Page<Artist>> {
    return this.request<Page<Artist>>("GET", `/api/v1/artists?limit=${limit}`);
  }

  listAlbums(limit = 100, cursor?: string): Promise<Page<Album>> {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set("cursor", cursor);
    return this.request<Page<Album>>("GET", `/api/v1/albums?${q.toString()}`);
  }

  async listAllAlbums(): Promise<Album[]> {
    const seen = new Set<string>();
    const out: Album[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await this.listAlbums(200, cursor);
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
      if (!page.has_more || !page.next_cursor || page.next_cursor === cursor) break;
      cursor = page.next_cursor;
    }
    return out;
  }

  getAlbum(id: string): Promise<{ album: Album; tracks: Track[] }> {
    return this.request<{ album: Album; tracks: Track[] }>("GET", `/api/v1/albums/${encodeURIComponent(id)}`);
  }

  fetchAlbumArtwork(id: string): Promise<{ artwork_id: string; mbid: string; source: string }> {
    return this.request("POST", `/api/v1/albums/${encodeURIComponent(id)}/fetch-artwork`);
  }

  async uploadAlbumArtwork(id: string, file: File): Promise<{ artwork_id: string; source: string }> {
    const headers: Record<string, string> = { "Content-Type": file.type || "image/jpeg" };
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    const resp = await fetch(`${this.baseUrl}/api/v1/albums/${encodeURIComponent(id)}/artwork`, {
      method: "POST",
      headers,
      body: await file.arrayBuffer(),
    });
    if (!resp.ok) {
      throw new Error(`Upload failed (HTTP ${resp.status})`);
    }
    return resp.json();
  }

  listTracks(limit = 100, cursor?: string): Promise<Page<Track>> {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set("cursor", cursor);
    return this.request<Page<Track>>("GET", `/api/v1/tracks?${q.toString()}`);
  }

  async listAllTracks(): Promise<Track[]> {
    const seen = new Set<string>();
    const out: Track[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await this.listTracks(200, cursor);
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
      if (!page.has_more || !page.next_cursor || page.next_cursor === cursor) break;
      cursor = page.next_cursor;
    }
    return out;
  }

  private artworkCache = new Map<string, string>();
  private artworkInFlight = new Map<string, Promise<string | null>>();

  async fetchArtworkObjectUrl(artworkId: string): Promise<string | null> {
    if (!artworkId) return null;
    const cached = this.artworkCache.get(artworkId);
    if (cached) return cached;
    const pending = this.artworkInFlight.get(artworkId);
    if (pending) return pending;

    const task = (async () => {
      try {
        const headers: Record<string, string> = {};
        if (this.accessToken) headers["Authorization"] = `Bearer ${this.accessToken}`;
        let resp = await fetch(`${this.baseUrl}/api/v1/artwork/${encodeURIComponent(artworkId)}`, { headers });
        if (resp.status === 401 && (await this.tryRefresh())) {
          const retryHeaders: Record<string, string> = {};
          if (this.accessToken) retryHeaders["Authorization"] = `Bearer ${this.accessToken}`;
          resp = await fetch(`${this.baseUrl}/api/v1/artwork/${encodeURIComponent(artworkId)}`, { headers: retryHeaders });
        }
        if (!resp.ok) return null;
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        this.artworkCache.set(artworkId, url);
        return url;
      } catch {
        return null;
      } finally {
        this.artworkInFlight.delete(artworkId);
      }
    })();

    this.artworkInFlight.set(artworkId, task);
    return task;
  }

  search(query: string, limit = 50): Promise<SearchResult> {
    return this.request<SearchResult>("GET", `/api/v1/search?q=${encodeURIComponent(query)}&limit=${limit}`);
  }

  async issueStreamToken(trackId: string): Promise<{ stream_token: string; expires_at: string }> {
    return this.request("POST", `/api/v1/tracks/${encodeURIComponent(trackId)}/stream-token`);
  }

  streamUrl(trackId: string, streamToken: string, mode: "direct" | "transcode" = "direct", codec?: string): string {
    const params = new URLSearchParams({ st: streamToken, mode });
    if (mode === "transcode" && codec) {
      params.set("codec", codec);
    }
    return `${this.baseUrl}/api/v1/tracks/${encodeURIComponent(trackId)}/stream?${params.toString()}`;
  }

  listPlaylists(): Promise<{ items: Playlist[] }> {
    return this.request("GET", "/api/v1/playlists");
  }

  createPlaylist(name: string, description = ""): Promise<Playlist> {
    return this.request("POST", "/api/v1/playlists", { name, description, visibility: "private" });
  }

  getPlaylist(id: string): Promise<Playlist> {
    return this.request("GET", `/api/v1/playlists/${encodeURIComponent(id)}`);
  }

  replacePlaylistItems(id: string, trackIds: string[]): Promise<Playlist> {
    return this.request("PUT", `/api/v1/playlists/${encodeURIComponent(id)}/items`, { track_ids: trackIds });
  }

  deletePlaylist(id: string): Promise<void> {
    return this.request("DELETE", `/api/v1/playlists/${encodeURIComponent(id)}`);
  }

  recordPlaybackEvent(trackId: string, playedMs: number, positionMs: number, completed: boolean, startedAt?: string): Promise<unknown> {
    const payload: Record<string, unknown> = {
      track_id: trackId,
      played_ms: Math.round(playedMs),
      position_ms: Math.round(positionMs),
      completed,
    };
    if (startedAt) payload.started_at = startedAt;
    return this.request("POST", "/api/v1/playback/events", payload);
  }

  listStorageLocations(): Promise<{ items: StorageLocation[] }> {
    return this.request("GET", "/api/v1/storage-locations");
  }

  createStorageLocation(name: string, path: string): Promise<StorageLocation> {
    return this.request("POST", "/api/v1/storage-locations", {
      name,
      provider_type: "local",
      path,
    });
  }

  scanStorageLocation(id: string): Promise<ScanJob> {
    return this.request("POST", `/api/v1/storage-locations/${encodeURIComponent(id)}/scan`);
  }

  getScanJob(id: string): Promise<ScanJob> {
    return this.request("GET", `/api/v1/jobs/${encodeURIComponent(id)}`);
  }

  private refreshInFlight: Promise<boolean> | null = null;

  private tryRefresh(): Promise<boolean> {
    if (!this.refreshToken) return Promise.resolve(false);
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = (async () => {
      try {
        const resp = await fetch(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: this.refreshToken }),
        });
        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403) {
            this.clearTokens();
            this.onTokensChanged?.({ accessToken: "", refreshToken: "" });
          }
          return false;
        }
        const data = (await resp.json()) as TokenResponse;
        this.accessToken = data.access_token;
        this.refreshToken = data.refresh_token;
        this.onTokensChanged?.({ accessToken: this.accessToken, refreshToken: this.refreshToken });
        return true;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  private async request<T>(method: string, path: string, body?: unknown, auth = true, retried = false): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (auth && this.accessToken) {
      headers["Authorization"] = `Bearer ${this.accessToken}`;
    }

    const resp = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (resp.status === 401 && auth && !retried && (await this.tryRefresh())) {
      return this.request<T>(method, path, body, auth, true);
    }

    if (!resp.ok) {
      let problem: ProblemDetails = {
        type: "about:blank",
        title: resp.statusText || `HTTP ${resp.status}`,
        status: resp.status,
        code: `HTTP_${resp.status}`,
      };
      try {
        problem = (await resp.json()) as ProblemDetails;
      } catch {
        // Keep fallback problem object.
      }
      throw new ApiError(problem);
    }

    if (resp.status === 204) {
      return undefined as T;
    }
    return (await resp.json()) as T;
  }
}
