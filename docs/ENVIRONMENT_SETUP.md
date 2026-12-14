# MetroPulse — Environment Setup Guide

## 1. Environment Files

Never commit `.env` files. Copy `.env.example` in each package for local development:
- `server/.env.example` -> `server/.env`
- `client/.env.example` -> `client/.env`
- `ml-service/.env.example` -> `ml-service/.env`

## 2. Required Backend Variables (`server/.env`)

| Variable | Dev Value / Notes | Production Requirement |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `production` |
| `PORT` | `5000` | Render assigned port |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/metropulse_dev` (or Atlas URI) | Required Atlas URI (`metropulse`) |
| `JWT_ACCESS_SECRET` | Random >=32-char string (ephemeral in dev if omitted) | **Required >=32 chars** |
| `JWT_REFRESH_SECRET` | Distinct random >=32-char string | **Required >=32 chars, distinct** |
| `STORAGE_SIGNING_SECRET` | Random >=32-char string | **Required >=32 chars** |
| `CLIENT_URL` | `http://localhost:5173` | Deployed frontend origin |
| `ML_SERVICE_URL` | `http://localhost:8000` | Internal ML service URL |
| `EMAIL_PROVIDER` | `disabled` (no external provider connected) | Future authorized SMTP/API provider |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Optional in dev (uses private local dev fallback) | Required for private KYC bucket |
| `ADMIN_BOOTSTRAP_TOKEN` | Required only if bootstrapping admin in production | Strong secret token |

## 3. Development Database Scripts (`server/`)

- **Seed fictional development accounts (`metropulse_dev` ONLY):**
  ```bash
  # Requires DEV_SEED_PASSWORD (>=10 chars) and MONGODB_URI pointing to metropulse_dev
  npm run seed:dev
  ```
- **Controlled administrator bootstrap:**
  ```bash
  # Requires BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (>=12 chars)
  npm run bootstrap:admin
  ```

## 4. Known External Integration Limitations (Current Session)

1. **MongoDB Atlas:** Atlas MCP/URI not configured; verified against local MongoDB `127.0.0.1:27017` (`metropulse_dev` and `metropulse_test`).
2. **Supabase Storage:** No Supabase project connected; private storage adapter defaults to `local_private_dev` in dev/test and fails safely in production.
3. **Email Provider:** `EMAIL_PROVIDER=disabled`; verification and password reset tokens are hashed and queued without external email delivery.
4. **GitHub Remote:** No `gh` CLI or GitHub MCP connected; changes are committed locally on `phase-2/auth-core-backend`.
