# KADA Studio

Commercial Photography AI & Darkroom Studio (`Next.js 16` + `React 19` + `Three.js` + `CIE Lab` lossless color engine).

## Local Development

```bash
cp .env.example .env.local
# Fill in OPENAI_BASE_URL and OPENAI_API_KEY in .env.local
pnpm install
pnpm dev -p 3200
```

## Production & Access Gate

- **Healthcheck**: `GET /api/health` -> `200 {"ok":true,"service":"kada-studio"}`
- **Built-in Quota Gate (`KADA_ACCESS_CODE`)**:
  - When `KADA_ACCESS_CODE` is set on the server, callers without their own `apiKey` (BYOK) must provide the team access code via Settings (`⌘,`) or a one-time `#unlock=<code>` URL hash (saved locally and scrubbed from the URL bar on load).
  - Callers supplying their own `apiKey` (BYOK) always work without the server access code.
- **Railway Auto-Deploy**: Pushing to `main` triggers [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) using GitHub repository secret `RAILWAY_TOKEN`.
