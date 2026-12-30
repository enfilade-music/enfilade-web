# Contributing to enfilade-web

1. Keep `src/player/engine.ts` strictly independent of React and DOM globals.
2. Never import code from sibling repos via relative paths (`../`).
3. Run `npm test && npm run build` before opening a PR.
4. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
