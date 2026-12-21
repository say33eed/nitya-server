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

Run npm.cmd run lint, npm.cmd run typecheck, npm.cmd test and npm.cmd run build. Use npm.cmd start after building. Tests use Node 24 and the same test cases are configured for Vitest.

## Packages and layout

Express 5 and Zod. src/index.ts starts the listener, src/app.ts composes middleware and routes. src/config validates settings. tests exercises real ephemeral HTTP requests. TypeScript and ESLint are local dev tools. See package.json and package-lock.json for exact versions.

## Pending network setup

Prettier and Vitest are configured but missing from the offline installation. With registry access, install them locally and review the resulting manifest and lockfile changes.

```powershell
npm.cmd install -D -E --strict-peer-deps --engine-strict vitest@5 prettier@3
npm.cmd run test:vitest
npm.cmd run format:check
```

Never commit local environment files, generated builds or secrets. See AGENTS.md before editing.
