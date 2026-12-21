# Fin web app

The React client uses React Router, TanStack Query, Vite, Tailwind and shared API contracts. Open [the root README](../../README.md) for the local launcher and [the hosted runbook](../../docs/DEPLOYMENT.md) for Supabase and Plaid.

- Run `pnpm local` from the repository root for a complete local stack. Nest serves `dist-local` on loopback. The frontend uses a per-tab session and the same-origin `/api` endpoint. Only the opt-in connected launcher enables Plaid. Its SDK runs in a separate temporary loopback origin. See the [credential guide](../../docs/CREDENTIALS.md).
- For hosted development, copy `.env.example` to the ignored `.env`, build `@fin/shared`, run the configured API on port 3000, then use `pnpm --filter @fin/web dev` from the root. The development server proxies `/api`.
- Run `pnpm web:build` for the hosted bundle. The root `pnpm lint` checks TypeScript and frontend lint. `pnpm test:local` exercises the UI against the API and PostgreSQL.

Routes are lazy-loaded in `src/App.tsx`. The app shell and navigation live under `src/components/layout`. Financial calculations and authorization live in the API. The assistant renders links and values returned by verified read operations. Keep browser-visible configuration free of secrets.
