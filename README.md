# BurnRate

BurnRate is a MERN app for tracking company expenses and income, monitoring monthly burn, and forecasting cash runway. It uses React and Recharts for the interface, Express and Node.js for the REST API, and MongoDB with Mongoose for account and ledger storage.

## Run locally

Use Node.js 22.12 or later and a running MongoDB instance. With MongoDB available on port 27017, the defaults are sufficient.

```sh
npm ci
npm run dev
```

Open [BurnRate](http://127.0.0.1:5173/). The home page includes the product overview, a runway calculator, and common questions. The navigation links to detailed Features, Runway calculator, and FAQ pages, plus Contact. Use **Sign up** to create a workspace, or choose **Sign in** and **Explore sample workspace** to open a private demo backed by MongoDB. Copy `.env.example` to `.env` to change the defaults or connect a MongoDB Atlas database. Keep `APP_URL` aligned with the address you open in your browser.

Run commands from the project root. To run the two parts in separate terminals, use `npm run dev:backend` for Express and `npm run dev:frontend` for Vite. Vite forwards `/api` requests to Express on port 4000 by default.

## Project layout

| Path | Contents |
| --- | --- |
| `frontend/` | React screens and styles, Vite configuration, and the downloadable CSV template |
| `frontend/src/marketing/` | Home, Features, Runway calculator, FAQ, and Contact pages with their shared layout and styles |
| `backend/src/` | Express API, MongoDB models, authentication, analytics, and report generation |
| `backend/test/` | API integration and forecast tests |
| `shared/` | Categories, currencies, and roles used by both sides |
| `scripts/` | Development launcher for both processes |

The project root holds the npm manifest and lockfile, local environment configuration, and Render deployment configuration.

## Using the app

- In **Transactions**, use **Funding / Loan** for financing and **Internal transfers** for moves between your own accounts. Select **Exclude from operating burn and runway** for other non-operating transactions. These transactions still count toward cash movement. **Activity** shows who added, edited, imported, or deleted entries. Records created before activity tracking may have no recorded author.
- **Import CSV** accepts up to 1,000 transactions with `description,category,date,amount` and optional `type,notes,excludeFromBurn`. Use ISO dates and positive amounts. Type defaults to `expense`. Every row is validated before writing, and identical rows within a file are preserved. Retrying a file skips rows already imported for that batch. Choose **Import as a new batch** for another file with intentionally identical contents. Files imported before batch tracking may be imported again.
- **Import bank file** accepts bank CSVs, Excel workbooks (`.xlsx`), and PDFs with selectable text, up to 5 MB and 1,000 transactions. Upload a statement or balance sheet with dated descriptions and debit and credit columns or a signed amount. BurnRate checks the file on selection and lists errors by row and field. It suggests categories using descriptions, category and account labels, counterparties, and notes when available. Review or change categories and see the file’s cash movement by category before saving. Opening balances, closing balances, and totals are skipped. The browser reads the file and any PDF password locally. Reimporting the same set of rows in the same order skips it. For scanned PDFs and summary-only balance sheets, export the transaction detail from your bank.
- **Overview** and **Analytics** show cash inflows and outflows by category across all recorded transactions. The monthly operating charts continue to use the periods shown on each chart.
- In **Settings**, enter a closing cash balance using the statement date. You can also set the business time zone, runway threshold, and runway email preference. INR workspaces default to India Standard Time and use lakh/crore digit grouping in the app and PDF. The PDF supports Hindi in workspace names and ledger text.
- Admins manage settings, access, and transactions. Finance members manage transactions and can view analytics and reports. Viewers have read access. The owner can grant admin access and transfer ownership to an active admin. The previous owner remains an admin. Each email address belongs to one workspace.
- **Runway forecast** offers 15% higher and lower expense presets and a custom recurring expense adjustment and income percentage. **Alerts** flags short runway and unusually high month-to-date spending. When runway emails are enabled, the owner gets an email once per low-runway episode. Checks run after relevant updates and periodically while the service is running.
- In **Reports**, choose a month count based on the workspace's recorded history or select **All history**. Monthly ranges include the current workspace month and end on the workspace's current date. Choose **All transactions**, **Credited Transaction**, or **Debited Transactions**, and preview the dates, count, and amount before downloading PDF or Excel. The all-transactions report includes the workspace cash and runway snapshot, operating totals, and expenses by category. Filtered reports contain the matching ledger and monthly totals. Choose **Password-protect PDF** to generate an eight-character password shown after the download starts.
- Verify your email and choose your password to activate a registration. An unverified attempt does not reserve the address. Use **Forgot password** for a one-time recovery link that expires after 30 minutes and ends existing sessions when used. Development exposes local verification and recovery links when email is unconfigured. Admins can create shareable invitations or send them by email when configured.
- Click your name or avatar to open **Profile**. Update your display name or upload or remove your photo. Use **Connect Google** to add Google sign-in to an existing account. The Google account must use the same email address as your BurnRate account.

## How the numbers are calculated

Net operating cash flow is operating income minus operating expenses. A positive result shows cash profit, a negative result shows cash loss, and zero is break-even when there is operating activity. Net cash burn is the operating deficit. The overview's operating metrics use the workspace's current month.

Without a closing balance, the estimate starts at zero and includes all recorded transactions through today. Once a closing balance is saved, only later dates affect the current cash estimate. Earlier entries still appear in historical reports.

The **Bank cash reserve** on the overview is all recorded cash in minus all recorded cash out through today, including funding and other transactions excluded from operating burn. A negative amount is the cash shortfall. **Settings** shows the totals, the last reconciled balance, and the statement-adjusted estimate used for runway and reports. That estimate adds activity dated after the closing date to the closing balance. Month-to-date operating burn is shown as a negative amount when operating expenses exceed operating income.

Forecasts use up to three completed calendar months, with the latest receiving the most weight. With no completed month containing operating activity, the forecast projects the current month at its recorded pace and labels that estimate provisional. Estimated runway divides current cash by projected monthly net burn. Equal income and expenses project break-even. Income above expenses projects positive cash flow. The runway alert compares estimated months with the workspace’s threshold. The estimated depletion date assumes the projected pace continues.

## API

The frontend calls same-origin JSON REST endpoints with an HttpOnly session cookie. The server scopes protected reads and writes to the authenticated workspace.

| Methods | Paths | Purpose |
| --- | --- | --- |
| GET | `/api/health`, `/api/auth/options`, `/api/auth/me` | Readiness, verification configuration, current session |
| POST | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | Account and session lifecycle |
| POST | `/api/auth/verify`, `/api/auth/resend`, `/api/auth/invitation`, `/api/auth/demo` | Verification, invitation acceptance, and local demo |
| POST | `/api/auth/forgot`, `/api/auth/reset` | Request an email and reset a password |
| PATCH, GET | `/api/auth/profile`, `/api/auth/profile/photo` | Update your profile and retrieve your own photo |
| POST, GET | `/api/auth/google/start`, `/api/auth/google/link`, `/api/auth/google/callback`, `/api/auth/google/setup` | Google sign-in, account linking, and workspace setup |
| GET, POST | `/api/transactions` | Filtered ledger and transaction creation |
| GET | `/api/transactions/activity` | Recent transaction activity |
| PATCH, DELETE | `/api/transactions/:id` | Update and delete a transaction |
| POST | `/api/transactions/import` | Import a CSV with `csv` and optional `batchId` |
| POST | `/api/transactions/import/bank` | Import reviewed bank `records` containing date, description, type, amount, optional category, and optional notes |
| GET | `/api/analytics?months=6`, `/api/alerts` | Metrics, historical trends, forecasts, and active alerts |
| GET | `/api/reports/history` | Available months and transaction totals by month and scope for the export preview |
| GET | `/api/reports/pdf`, `/api/reports/xlsx` | Binary report downloads with optional positive `months` count or `months=all`. Set `scope` to `all`, `sales`, `income`, or `expense`. PDF supports `encrypted=true` and returns the generated password in `X-Report-Password`. |
| PATCH | `/api/company` | Company name, cash balance, time zone, and alert preferences |
| GET, POST | `/api/team`, `/api/team/invite` | Team list and invitations |
| PATCH, DELETE | `/api/team/:id` | Change permissions or revoke access |
| POST | `/api/team/:id/ownership` | Transfer ownership to an active administrator |
| GET | `/api/integrations` | Personal Google connection and workspace AI and MCP status |
| POST, GET, DELETE | `/api/integrations/google/:app/start`, `/api/integrations/google/:app/preview`, `/api/integrations/google/callback`, `/api/integrations/google` | Authorize Google apps (`all` starts consent for all eight), preview data, and disconnect the account |
| PUT, POST, DELETE | `/api/integrations/ai/:provider`, `/api/integrations/ai/:provider/check` | Verify, store, check, and remove AI provider keys |
| POST, DELETE | `/api/integrations/ai/:provider/mcp` | Generate or revoke a workspace MCP token for an AI client |
| POST | `/api/mcp/:provider` | Serve read-only BurnRate tools to authenticated Streamable HTTP MCP clients |
| PUT, POST, DELETE | `/api/integrations/mcp`, `/api/integrations/mcp/:id/check`, `/api/integrations/mcp/:id` | Connect, inspect, and remove remote MCP servers |

## Build and deploy

```sh
npm run build
npm start
```

Vite builds into `frontend/dist/`, and Express serves that output and the API from one origin. For cloud deployment, use the included [Render Blueprint](render.yaml) or an equivalent Node service. Set `NODE_ENV=production`, `HOST=0.0.0.0`, an HTTPS `APP_URL` matching the live hostname, and a dedicated `MONGODB_URI`. Set `RESEND_API_KEY` and `MAIL_FROM` with a Resend-verified sender for registration, recovery, and alert emails. Production sessions use secure cookies and the demo is disabled. The Render Blueprint sets `TRUST_PROXY=1`. For other deployments, configure trusted proxy addresses or a verified hop count. Periodic alert checks pause while a hosting instance is asleep and resume at startup.

Run `npm test` with a local MongoDB server (or set `TEST_MONGODB_URI` to a test server). Tests create and remove a uniquely named temporary database.

### Enable Google sign-in

1. Configure the consent screen and create a **Web application** OAuth client in [Google Cloud](https://developers.google.com/identity/openid-connect/openid-connect).
2. Add the exact callback URL for each environment. For local development with the default `APP_URL`, use `http://127.0.0.1:5173/api/auth/google/callback`. In production, append `/api/auth/google/callback` to the canonical `APP_URL` origin.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the backend, then restart it. Keep the secret in the environment.

When configured, **Continue with Google** appears on the sign-in and registration screens. New Gmail and Google Workspace users choose their workspace name and currency after Google sign-in. For an existing verified Gmail account, the first Google sign-in connects the matching address. Other existing accounts can sign in with their BurnRate password and use **Connect Google** in Profile. Invited users first accept their email invitation.

### Integration API setup

Keep a persistent `INTEGRATION_ENCRYPTION_KEY` in backend secrets. The Render Blueprint generates a 32-byte Base64 key. For a service configured in the Render dashboard, add the variable under **Environment** and use **Generate**. BurnRate derives an encryption key from the dashboard's generated hex seed. Use `openssl rand -hex 32` for local development or other hosts. The key encrypts Google refresh tokens, AI keys, and MCP bearer tokens. Changing the key requires reconnecting existing credentials.

- **Google Workspace.** Create a Web application OAuth client in a dedicated Google Cloud project so Workspace access can be revoked independently of Google sign-in. Set `GOOGLE_WORKSPACE_CLIENT_ID` and `GOOGLE_WORKSPACE_CLIENT_SECRET` and register `/api/integrations/google/callback` on the canonical `APP_URL` origin. Enable the Gmail, Sheets, Calendar, Drive, Docs, Slides, Forms, and People APIs. Configure the OAuth consent screen for the scopes in [google-integrations.js](backend/src/google-integrations.js), add test users during development, and complete the [verification Google requires](https://developers.google.com/workspace/guides/configure-oauth-consent) for your production audience.
- **AI model providers.** Workspace admins can add an OpenAI, Anthropic, or Gemini API key with permission to list models. BurnRate verifies the key before saving it and returns the available model IDs.
- **BurnRate MCP.** Workspace admins can generate and revoke access tokens through the provider’s MCP endpoint. The client can read the workspace’s cash balance, month-to-date operating totals, and runway forecast. BurnRate stores only token hashes, so generating MCP access needs neither an AI provider key nor `INTEGRATION_ENCRYPTION_KEY`.
- **Remote MCP server API.** The existing API can discover tools from the public OpenAI Docs MCP server or trusted Streamable HTTP URLs configured through the comma-separated `MCP_SERVER_URLS` variable. Use exact HTTPS URLs without credentials, query strings, or fragments. Private server bearer tokens require encrypted storage.
