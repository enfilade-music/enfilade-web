# enfilade-web

Browser-based music player for **enfilade** (TypeScript + React + Vite).

## License

Apache-2.0 — see [LICENSE](LICENSE).

## Architecture
- `src/api/client.ts` — Typed `/api/v1` client (consumes the `enfilade-spec` contract; automatic token refresh and RFC 9457 error handling).
- `src/player/engine.ts` — **Framework-independent** queue and playback state machine (testable without React).
- `src/player/audioAdapter.ts` — Thin HTML `<audio>` binding using short-lived `?st=` signed stream tokens.
- `src/app/` — React UI (server connection & login, library browse, FTS5 search, queue, playlists, scan diagnostics).

## Development

```bash
npm install
npm run dev       # Vite dev server (proxies /api and /health to http://127.0.0.1:8080)
npm test          # Unit tests for player engine
npm run build     # TypeScript check + production bundle in dist/
```
