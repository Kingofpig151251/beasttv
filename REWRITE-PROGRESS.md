# Node.js／TypeScript toolchain

The project runtime and repository tools use Node.js and TypeScript:

- Vercel API functions are implemented in `api/` and use `pg` for PostgreSQL.
- Browser code is TypeScript, built with Vite.
- Unit/integration tests, CI checks, Playwright browser tests, and the bank CLI are Node.js tools.

The migration preserves the existing PostgreSQL schema, API routes, password hashes, and session token format. It does not migrate or modify production database records.

## Commands

```bash
npm ci
npm run check
npm run check:smoke
npm run test:smoke
npm run test:edge
npm run preview:result
```

API integration tests run when `TEST_DATABASE_URL` points to an isolated local PostgreSQL database. GitHub Actions provides a PostgreSQL service for CI.
