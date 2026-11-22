# BurnRate

BurnRate is a MERN app for tracking company expenses and income, monitoring monthly burn, and forecasting cash runway. It uses React and Recharts for the interface, Express and Node.js for the REST API, and MongoDB with Mongoose for account and ledger storage.

## Run locally

Use Node.js 22.12 or later and a running MongoDB instance. With MongoDB available on port 27017, the defaults are sufficient.

```sh
npm ci
npm run dev
```

Open [BurnRate](http://127.0.0.1:5173/). The first visit opens a private sample workspace backed by MongoDB. Use **Create workspace** to set up a new company. Copy `.env.example` to `.env` to change the defaults or connect a MongoDB Atlas database. Keep `APP_URL` aligned with the address you open in your browser.

Run commands from the project root. To run the two parts in separate terminals, use `npm run dev:backend` for Express and `npm run dev:frontend` for Vite. Vite forwards `/api` requests to Express on port 4000 by default.

## Project layout

| Path | Contents |
| --- | --- |
| `frontend/` | React screens and styles, Vite configuration, and the downloadable CSV template |
| `backend/src/` | Express API, MongoDB models, authentication, analytics, and report generation |
| `backend/test/` | API integration and forecast tests |
| `shared/` | Categories, currencies, and roles used by both sides |
| `scripts/` | Development launcher for both processes |

The project root holds the npm manifest and lockfile, local environment configuration, and Render deployment configuration.

## Using the app

- Open **Transactions** to add, edit, delete, and search expenses and income. Select **Import CSV** to download a template and upload up to 1,000 records. Use `description,category,date,amount` with optional `type,notes`. Use ISO dates and positive amounts. The type defaults to `expense`. Each file is fully validated before writes, and identical imported rows are skipped on subsequent uploads.
- Open **Settings** to record the current cash balance and the date it was checked, adjust the runway alert threshold, and invite team members. The selected currency applies to all entries in that workspace. The cash balance is maintained separately from the ledger so it can be reconciled against the company’s cash accounts.
- An **Admin** manages settings, access, and transactions. The **Finance team** manages transactions and can view analytics and reports. A **Viewer** can read transactions, analytics and reports. Each email address belongs to one workspace.
- Open **Analytics** for monthly and quarterly cash flow and a category breakdown. **Runway forecast** compares the current plan with 15% higher and lower expenses at the same projected income. **Alerts** flags a short runway and unusually high month-to-date spending. **Reports** exports a PDF or an Excel workbook.
- Registration with no email settings exposes a local verification link in development. To send real verification emails, set `RESEND_API_KEY` and `MAIL_FROM` to an authorized sender on a Resend-verified domain. An admin can create a shareable team invite or choose email delivery when configured.

## How the numbers are calculated

Gross burn is recorded expenditure. Net burn is expenditure minus income. Headline metrics use the current UTC month and compare with the equivalent period in the previous month when there is a nonzero comparison.

Forecasts use up to three completed calendar months. The latest month receives the most weight. Estimated runway is the entered cash balance divided by forecast monthly net burn. If forecast income covers spending and cash is available, the result is cash-positive. The projected depletion date assumes the current cash balance is up to date and the projected cash flow continues at a constant rate. Alerts are recomputed when the dashboard loads or company figures change.

## API

The frontend calls same-origin JSON REST endpoints with an HttpOnly session cookie. The server scopes protected reads and writes to the authenticated workspace.

| Methods | Paths | Purpose |
| --- | --- | --- |
| GET | `/api/health`, `/api/auth/options`, `/api/auth/me` | Readiness, verification configuration, current session |
| POST | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | Account and session lifecycle |
| POST | `/api/auth/verify`, `/api/auth/resend`, `/api/auth/invitation`, `/api/auth/demo` | Verification, invitation acceptance, and local demo |
| GET, POST | `/api/transactions` | Filtered ledger and transaction creation |
| PATCH, DELETE | `/api/transactions/:id` | Update and delete a transaction |
| POST | `/api/transactions/import` | Import a CSV as `{ "csv": "..." }` |
| GET | `/api/analytics?months=6`, `/api/alerts` | Metrics, historical trends, forecasts, and active alerts |
| GET | `/api/reports/pdf`, `/api/reports/xlsx` | Binary report downloads, with optional `months` |
| PATCH | `/api/company` | Company name, cash balance, and alert threshold |
| GET, POST | `/api/team`, `/api/team/invite` | Team list and invitations |
| PATCH, DELETE | `/api/team/:id` | Change permissions or revoke access |

## Build and deploy

```sh
npm run build
npm start
```

Vite builds into `frontend/dist/`, and Express serves that output and the API from one origin. For cloud deployment, use the included [Render Blueprint](render.yaml) or an equivalent Node service. Set `NODE_ENV=production`, `HOST=0.0.0.0`, an HTTPS `APP_URL` matching the live hostname, and a dedicated `MONGODB_URI`. Set the two Resend values to enable production registrations. Production sessions use secure cookies and sample workspaces are disabled. If the service runs behind a reverse proxy, set `TRUST_PROXY` only to the proxy’s trusted IPs or subnets.

Run `npm test` with a local MongoDB server (or set `TEST_MONGODB_URI` to a test server). Tests create and remove a uniquely named temporary database.
