# AGENTS.md — enfilade-web

Browser music player for **enfilade** (`TypeScript`, `React`, `Vite`).

## Boundaries & Rules
- `src/player/engine.ts` must stay **framework-independent** (no React/DOM imports) so it can be reused and tested directly.
- `src/api/client.ts` follows the `enfilade-spec` `/api/v1` contract. Never import sibling repos via `../`.
- Prefer short-lived signed stream tokens (`?st=`) for `<audio src=...>` playback; never place long-lived access tokens in URLs or logs.
- Never log passwords or tokens in console output.

## Commands
```bash
npm test
npm run typecheck
npm run build
```

## Commits
Use Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
