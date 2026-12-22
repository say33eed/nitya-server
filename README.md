# nitya server

everyday needs, simplified.

Express API for a Bangladesh-first grocery marketplace. This milestone supplies validated startup settings, error handling and process health only. Assignment 10 category 07 calls the project GreenBasket. The approved product name is nitya.

Live URL pending deployment approval.

## Local development

Use Node 24 and npm 11. On Windows open nitya.code-workspace to keep caches on D:. From this repository run the following commands, skipping npm ci when dependencies are already installed.

```powershell
npm.cmd ci
npm.cmd run dev
```

Check http://127.0.0.1:4000/health, /health/live or /health/ready. Readiness currently covers the process only. Copy .env.example to .env to override HOST or PORT. No credentials needed.

Run npm.cmd run lint, npm.cmd run typecheck, npm.cmd test and npm.cmd run build. For local production, set NODE_ENV=production and HOST=127.0.0.1 before npm.cmd start. Render requires HOST=0.0.0.0 and supplies PORT. After building run npm.cmd run test:production for isolated compiled probes. Linux also verifies SIGTERM. Shutdown allows five seconds to drain connections before forced cleanup. Tests use Node 24 and the same test cases are configured for Vitest.

## Packages and layout

Express 5 and Zod. src/index.ts starts the listener, src/app.ts composes middleware and routes. src/config validates settings. tests exercises real ephemeral HTTP requests. TypeScript and ESLint are local dev tools. See package.json and package-lock.json for exact versions.

## Quality checks

Run npm.cmd run test:vitest and npm.cmd run format:check after npm.cmd ci. Use npm.cmd run format to apply formatting.

Never commit local environment files, generated builds or secrets. See AGENTS.md before editing.

### Patch 002 authentication

Configure the commented variables in .env.example (never commit .env). BETTER_AUTH_URL is the frontend origin. Without auth configuration the health service remains available; auth returns 503. See shared docs/PATCH_002.md for local verification, Google OAuth and admin provisioning.
