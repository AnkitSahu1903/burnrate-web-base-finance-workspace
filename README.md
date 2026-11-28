# BurnRate

BurnRate is a MERN app for tracking company expenses and income, monitoring monthly burn, and forecasting cash runway. It uses React and Recharts for the interface, Express and Node.js for the REST API, and MongoDB with Mongoose for account and ledger storage.

## Run locally

Use Node.js 22.13 or later and a running MongoDB instance. With MongoDB available on port 27017, the defaults are sufficient.

```sh
npm ci
npm run dev
```

Open [BurnRate](http://127.0.0.1:5173/). The home page includes the product overview, a runway calculator, and common questions. The navigation links to detailed Features, Runway calculator, and FAQ pages, plus Contact. Use **Sign up** to create a workspace, or choose **Sign in** and **Explore sample workspace** to open a private demo backed by MongoDB. Copy `.env.example` to `.env` to change the defaults or connect a MongoDB Atlas database. Keep `APP_URL` aligned with the address you open in your browser.

Run commands from the project root. To run the two parts in separate terminals, use `npm run dev:backend` for Express and `npm run dev:frontend` for Vite. Vite forwards `/api` requests to Express on port 4000 by default.

## Android and iOS development

Capacitor packages the same React screens, design tokens, fonts, charts, and motion styles used on the website. The mobile builds add safe-area handling, Android Back, secure device sessions, and native report sharing. A fresh app installation opens the BurnRate sign-in screen. The website can also be installed from a supported browser’s menu.

Android uses JDK 21, Android Studio, Android SDK Platform 36, and the checked-in Gradle wrapper. iOS uses Xcode 26 or later and Swift Package Manager. Both native targets use `in.burnrate.app` as the proposed release identifier.

1. Run a staging Express service with its own MongoDB database. Set `BURNRATE_NATIVE_ENABLED=true` on the service. Set `APP_URL` to the HTTPS origin serving the website and API.
2. Run `npm ci` and `VITE_BURNRATE_API_URL=https://your-staging-origin.example npm run mobile:sync` from the repository root. This builds `frontend/dist-native` and copies the assets into both native projects. `npm run build` writes the browser build to `frontend/dist`.
3. Use `npm run mobile:android` or `npm run mobile:ios` to open the native project. Select a device or simulator and run a debug build. Sign in with the same staging account on all three platforms to check that workspace changes appear across them.

For emulator-only development, run Express on `127.0.0.1` with `BURNRATE_NATIVE_ENABLED=true`, the corresponding `APP_URL`, and a separate test database. For example, with port `4117`, run `adb reverse tcp:4117 tcp:4117` for Android and build using `VITE_BURNRATE_API_URL=http://127.0.0.1:4117 VITE_BURNRATE_LOCAL_API=true npm run mobile:sync`. Sync with the HTTPS endpoint for release builds.

The first mobile builds support email accounts and viewing an existing workspace subscription. Google sign-in, production email app links, and mobile purchase flows require provider or store configuration before release.

## Project layout

| Path | Contents |
| --- | --- |
| `frontend/` | React screens and styles, Vite configuration, and the downloadable CSV template |
| `frontend/src/marketing/` | Home, Features, Runway calculator, FAQ, and Contact pages with their shared layout and styles |
| `backend/src/` | Express API, MongoDB models, authentication, analytics, and report generation |
| `backend/test/` | API integration and forecast tests |
| `shared/` | Categories, currencies, and roles used by both sides |
| `android/`, `ios/` | Capacitor native projects and platform resources |
| `scripts/` | Development launcher for both processes |

The project root holds the npm manifest and lockfile, local environment configuration, and Render deployment configuration.

## Using the app

- In **Transactions**, use **Funding / Loan** for financing and **Internal transfers** for moves between your own accounts. Select **Exclude from operating burn and runway** for other non-operating transactions. These transactions still count toward cash movement. **Activity** shows who added, edited, imported, or deleted entries. Records created before activity tracking may have no recorded author.
- **Import CSV** accepts up to 1,000 transactions with `description,category,date,amount` and optional `type,notes,excludeFromBurn`. Use ISO dates and positive amounts. Type defaults to `expense`. Every row is validated before writing, and identical rows within a file are preserved. Retrying a file skips rows already imported for that batch. Choose **Import as a new batch** for another file with intentionally identical contents. Files imported before batch tracking may be imported again.
- **Import bank file** reads bank CSV, XLSX, and text-based PDF statements in the browser (up to 5 MB and 1,000 transactions). Select a bank account, review the suggested categories and statement dates, and optionally confirm the closing balance. BurnRate compares against that account’s ledger, flags overlapping rows, and lets you resolve a duplicate, add a separate payment, or leave a row pending. The review shows the cash and runway implications, with a combined range for up to eight unresolved rows. Account history shows statement coverage and gaps. Use an Excel or CSV export for scanned PDFs and summary-only statements.
- **Overview** and **Analytics** show cash inflows and outflows by category across all recorded transactions. **Insights and suggestions** shows the recorded amounts behind each finding and links to the relevant ledger rows. Month-to-date comparisons use equal numbers of days. A positive expansion signal requires a recent confirmed cash balance and sustained operating surpluses. The monthly operating charts continue to use the periods shown on each chart. Overview shows up to three short suggestions. Analytics shows up to five detailed findings.
- In **Settings**, enter a closing cash balance using the statement date. You can also set the business time zone, runway threshold, and runway email preference. INR workspaces default to India Standard Time and use lakh/crore digit grouping in the app and PDF. The PDF supports Hindi in workspace names and ledger text.
- Admins manage settings, access, and transactions. Finance members manage transactions and can view analytics and reports. Viewers have read access. The owner can grant admin access and transfer ownership to an active admin. The previous owner remains an admin. Each email address belongs to one workspace.
- **Runway forecast** offers 15% higher and lower expense presets and a custom recurring expense adjustment and income percentage. On Growth and Team, **13-week forecast** shows dated scheduled payments, the projected minimum, and the effect of linking an actual payment. **Saved scenarios** compare added, rescheduled, or skipped payments. **Weekly history** compares the current forecast with saved cash, income, expense, and planning assumptions. **Alerts** flags short runway and unusually high month-to-date spending. When runway emails are enabled, the owner gets an email once per low-runway episode. Checks run after relevant updates and periodically while the service is running.
- In **Reports**, choose a month count based on the workspace's recorded history or select **All history**. Monthly ranges include the current workspace month and end on the workspace's current date. Choose **All transactions**, **Credited Transaction**, or **Debited Transactions**, and preview the dates, count, and amount before downloading PDF or Excel. The all-transactions report includes the workspace cash and runway snapshot, operating totals, and expenses by category. Filtered reports contain the matching ledger and monthly totals. Choose **Password-protect PDF** to generate an eight-character password shown after the download starts.
- Sign in with your email and password or Google. For email registration, open the verification link and choose a password to enter your workspace. Use **Forgot password** for a one-time recovery link that expires after 30 minutes and ends existing sessions when used. Development exposes local verification and recovery links when email is unconfigured. Admins can create shareable invitations or send them by email when configured.
- Click your name or avatar to open **Profile**. Update your display name or photo, or connect Google using the same email as your BurnRate account. Accept pending team invitations before connecting a provider.

## How the numbers are calculated

Net operating cash flow is operating income minus operating expenses. A positive result shows cash profit, a negative result shows cash loss, and zero is break-even when there is operating activity. Net cash burn is the operating deficit. The overview's operating metrics use the workspace's current month.

An unconfirmed cash estimate uses recorded cash movement through today. A workspace-wide closing balance adds only later transactions. With confirmed account balances selected, each account adds only activity after its own closing date. Unconfirmed accounts and unassigned transactions contribute to operating history and are excluded from the confirmed account cash estimate.

The **Estimated cash on hand** card uses the same balance as the runway estimate, including funding and other cash movements excluded from operating burn. The cash settings also show net recorded cash movement across the ledger. **Settings** shows the totals, the last reconciled balance, and the statement-adjusted estimate used for runway and reports. That estimate adds activity dated after the closing date to the closing balance. Month-to-date operating burn is shown as a negative amount when operating expenses exceed operating income.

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

Vite builds into `frontend/dist/`, and Express serves that output and the API from one origin. For cloud deployment, use the included [Render Blueprint](render.yaml) or an equivalent Node service. Set `NODE_ENV=production`, `HOST=0.0.0.0`, an HTTPS `APP_URL` matching the live hostname, and `MONGODB_URI` for the database that holds your existing data. For a new deployment, name a dedicated database in the URI, use TLS, and give the service account read/write access to that database. BurnRate waits for MongoDB and the application indexes before listening. Use MongoDB Atlas or a replica set for atomic creation of a workspace and its verified owner account. A standalone MongoDB instance also works for local development. Set `RESEND_API_KEY` and `MAIL_FROM` with a Resend-verified sender for registration, recovery, and alert emails. Production sessions use secure cookies and the demo is disabled. The Render Blueprint sets `TRUST_PROXY=1`. For other deployments, configure trusted proxy addresses or a verified hop count. Periodic alert checks pause while a hosting instance is asleep and resume at startup.

Run `npm test` with a local MongoDB server (or set `TEST_MONGODB_URI` to a test server). Tests create and remove a uniquely named temporary database.

### Enable Google sign-in

1. Configure the consent screen and create a **Web application** OAuth client in [Google Cloud](https://developers.google.com/identity/openid-connect/openid-connect).
2. Add the exact callback URL for each environment. For local development with the default `APP_URL`, use `http://127.0.0.1:5173/api/auth/google/callback`. In production, append `/api/auth/google/callback` to the canonical `APP_URL` origin.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the backend, then restart it. Keep the secret in the environment.

Once configured, the Google option is enabled on the sign-in and registration screens. New Gmail and Google Workspace users choose their workspace name and currency after Google sign-in. For an existing verified Gmail account, the first Google sign-in connects the matching address. Other existing accounts can sign in with their BurnRate password and use **Connect Google** in Profile. Invited users first accept their email invitation.

### Integration API setup

Keep a persistent `INTEGRATION_ENCRYPTION_KEY` in backend secrets. The Render Blueprint generates a 32-byte Base64 key. For a service configured in the Render dashboard, add the variable under **Environment** and use **Generate**. BurnRate derives an encryption key from the dashboard's generated hex seed. Use `openssl rand -hex 32` for local development or other hosts. The key encrypts Google refresh tokens, AI keys, and MCP bearer tokens. Changing the key requires reconnecting existing credentials.

- **Google Workspace.** Create a Web application OAuth client in a dedicated Google Cloud project so Workspace access can be revoked independently of Google sign-in. Set `GOOGLE_WORKSPACE_CLIENT_ID` and `GOOGLE_WORKSPACE_CLIENT_SECRET` and register `/api/integrations/google/callback` on the canonical `APP_URL` origin. Enable the Gmail, Sheets, Calendar, Drive, Docs, Slides, Forms, and People APIs. Configure the OAuth consent screen for the scopes in [google-integrations.js](backend/src/google-integrations.js), add test users during development, and complete the [verification Google requires](https://developers.google.com/workspace/guides/configure-oauth-consent) for your production audience.
- **AI model providers.** Workspace admins can add an OpenAI, Anthropic, or Gemini API key with permission to list models. BurnRate verifies the key before saving it and returns the available model IDs.
- **BurnRate MCP.** Workspace admins can generate and revoke access tokens through the provider’s MCP endpoint. The client can read the workspace’s cash balance, month-to-date operating totals, and runway forecast. BurnRate stores only token hashes, so generating MCP access needs neither an AI provider key nor `INTEGRATION_ENCRYPTION_KEY`.
- **Remote MCP server API.** The existing API can discover tools from the public OpenAI Docs MCP server or trusted Streamable HTTP URLs configured through the comma-separated `MCP_SERVER_URLS` variable. Use exact HTTPS URLs without credentials, query strings, or fragments. Private server bearer tokens require encrypted storage.

## Trials and subscription billing

BurnRate's React application and Express API share one origin. Each organization has a primary workspace and one subscription managed by its owner. Purchased workspaces have separate ledgers and team access under that subscription. Existing workspaces keep their access until the owner enrolls in subscription billing.

### Trial to paid workspace

1. Choose Starter, Growth, or Team and a billing period on Pricing. **Start with the Free Trial** carries that selection through signup or sign-in.
2. Register with a name, email, phone number, and password. Verify the email, then enter organization details including company name, industry, country, and base currency.
3. Creating the workspace starts the seven-day trial immediately. Users can open their workspace and use the selected plan. Locked features stay visible and link to the relevant upgrade.
4. Open **Profile → Plan and Billing → Checkout**. Choose Starter, Growth, or Team, then set the billing period, users per workspace, and workspaces. Select **Review order** to add an optional promo code and check the total. **Edit** returns to the package choices with your selections intact.
5. Select **Pay** to open Razorpay and choose a payment method. If you leave Razorpay before paying, you can return to the order summary and review or edit your package. BurnRate starts the selected package for one billing period after verifying the full payment.
6. To buy another period or change packages, return to **Checkout**. Owners can create additional workspaces from the workspace switcher after payment clears.

The plan catalog in [shared/billing.js](shared/billing.js) drives both pricing and server entitlements. Starter, Growth, and Team retain their listed rates and limits of 1, 3, and 10 users per workspace including the owner. The subscription subtotal multiplies the selected period’s per-user rate by users per workspace and the number of workspaces. Checkout availability depends on the payment method’s amount limit. Pending invitations reserve a seat. Growth permits finance invites. Team adds admin and viewer roles, ownership transfer, activity history, and encrypted PDF exports.

### Storage and migration

Deploy against MongoDB Atlas, a replica set, or a sharded cluster. Startup initializes the new Mongoose collections and indexes. Existing records require no backfill. Keep existing account, company, session, ledger, and integration collections intact.

| Collection | Purpose |
| --- | --- |
| `billingdrafts` | One account-specific plan and onboarding draft with the current checkout reference |
| `billingmandates` | Cashfree subscription reference, merchant customer reference, any customer ID returned by Cashfree, authorization state, confirmed payment rail and optional masked card suffix |
| `billingsubscriptions` | One subscription per organization, entitled and upcoming plan terms, trial dates, access dates, and unique trial eligibility key |
| `billingpayments` | Durable renewal attempts with unique merchant IDs, idempotency keys, quoted amounts, and verified settlement |
| `billingevents` | Billing and webhook audit events with deduplication keys |
| `billingnotifications` | Trial and payment messages with send leases and idempotency keys |

`PendingSignup` and Google sign-in can carry the selection into a verified draft. Verified accounts can sign in and resume onboarding before their workspace exists. The company, owner assignment, trial, and first notification schedule are written atomically. Existing categories are shared defaults and the workspace uses its configured currency, time zone, and financial-year start month.

### Billing API

| Method and path | Purpose |
| --- | --- |
| `GET /api/billing/quote?plan=…&billing=…&seats=…&workspaces=…` | Quote the selected billing period and quantities |
| `GET /api/auth/options` | Report whether trial enrollment is available and whether new accounts should select a plan first |
| `POST /api/auth/register`, `POST /api/auth/verify`, `POST /api/auth/login`, `GET /api/auth/me` | Support pre-workspace accounts, verification, and selected plans alongside the original signup flow |
| `POST /api/auth/google/start`, Google callback and setup endpoints | Carry trial selection through Google sign-in and setup |
| `GET /api/billing` | Return billing status, quotes, the account draft, and owner-only payment history |
| `POST /api/billing/onboarding` | Create the primary workspace and start the trial |
| `POST /api/billing/trial` | Enroll an existing workspace in a trial |
| `GET /api/workspaces`, `POST /api/workspaces` | List accessible workspaces or create a workspace within paid capacity |
| `POST /api/billing/checkout` | Validate the displayed quote and create or resume the hosted AutoPay checkout |
| `POST /api/billing/checkout/resume` | Resume a pending authorization with the saved plan and payment details |
| `POST /api/billing/upgrade` | Create or resume a Razorpay Payment Link for a higher plan |
| `POST /api/billing/one-time-payment` | Create or resume a Razorpay Payment Link to restore an expired plan for one period |
| `POST /api/billing/promo` | Verify a promo code for the workspace owner and quote the discounted package |
| `POST /api/billing/create-order` | Validate the package, quantities, optional promo code, and GST-inclusive amount, then return the Razorpay order and public key ID |
| `POST /api/billing/verify-payment` | Verify the Razorpay Checkout signature and confirm the captured payment |
| `POST /api/billing/plan-payment` | Open a one-time Razorpay Payment Link for a validated package and optional promo code |
| `GET /api/billing/upgrade/:id` | Retrieve the saved order summary for the workspace owner |
| `POST /api/billing/upgrade/:id/resume` | Reopen a saved Razorpay checkout for the workspace owner |
| `DELETE /api/billing/checkout` | Abandon pending authorization |
| `POST /api/billing/reconcile` | Retrieve mandate status directly from the payment gateway |
| `POST /api/billing/cancel` | Stop renewal and retain access through the current trial or paid period |
| `POST /api/billing/retry` | Request another attempt after a confirmed failure |
| `POST /api/billing/cashfree/webhook` | Verify Cashfree HMAC over the raw request and reconcile billing state |
| `GET/POST /api/billing/cashfree/return` | Return the browser to BurnRate for server-side reconciliation |

The analytics, ledger, alerts, team, report, integration, and workspace MCP routes enforce access on the server. Starter receives baseline analytics only. Auth and billing remain accessible after a managed subscription loses financial workspace access. Billing mutations require the workspace owner, except for setup of the authenticated account's own draft.

Set `BILLING_PROMO_CODES` on the backend to a JSON object such as `{"WELCOME10":{"percent":10},"SAVE250":{"amountPaise":25000}}`. Code names use uppercase letters, digits, and hyphens, with a maximum of 32 characters. Customers can enter codes in either case. Give each code a percentage from 0.01 to 99.99 with up to two decimal places, or a fixed amount in whole paise. A discount applies to the selected package subtotal before GST and must leave at least ₹1 payable. The server checks the code and the amount again when creating the order. Codes are reusable while configured, and saved orders keep their original quoted price. Each discount applies to that payment only.

### Gateway and charge timing

The trial lasts 168 hours from workspace creation. The package picker collects a one-time payment. Payment confirmation starts the selected paid term. `BILLING_GRACE_HOURS` applies to existing recurring agreements.

Package payments use hosted Razorpay Payment Links and begin a new paid term after the full displayed total is captured. Any previous AutoPay mandate retires after the payment clears. Reduced workspace capacity pauses the workspaces outside the new limit and preserves their data. Existing team members must fit within the selected package before checkout. A debit already submitted must settle before another payment can be started. [Razorpay Payment Links](https://razorpay.com/docs/api/payments/payment-links/create-standard)

Cashfree remains supported for deployments with an existing Cashfree integration. The Cashfree worker schedules the debit 48 hours ahead for bank pre-debit timing. [Cashfree charge timing](https://www.cashfree.com/docs/payments/subscription/charge)

### Configure and deploy on Render

1. Deploy with the existing Render build and start commands, HTTPS `APP_URL` and a replica-set `MONGODB_URI`. Use `BILLING_MODE=disabled` to open trial enrollment while payment authorization is disabled. Follow the Razorpay setup below to enable AutoPay. Vercel continues to redirect to the Render origin.
2. For Cashfree staging, use a separate service and database. Set `BILLING_PROVIDER=cashfree`, `BILLING_MODE=sandbox`, `CASHFREE_CLIENT_ID` and `CASHFREE_CLIENT_SECRET` to the Cashfree sandbox credentials, and set `CASHFREE_ZERO_AUTH_METHODS` to the supported rails that have been confirmed to authorize at ₹0. Supported adapter values are `upi`, `card` and `enach`. Checkout fails closed when a plan total exceeds all enabled payment limits. `CASHFREE_UPI_LIMIT_INR` defaults to 15000. Check Team yearly with tax in particular.
3. Add the exact staging origin to any required Cashfree domain allowlist. In Cashfree's sandbox dashboard, set the subscription webhook URL to `APP_URL/api/billing/cashfree/webhook` and select the 2026-01-01 events `SUBSCRIPTION_AUTH_STATUS`, `SUBSCRIPTION_STATUS_CHANGED`, `SUBSCRIPTION_PAYMENT_SUCCESS`, `SUBSCRIPTION_PAYMENT_FAILED`, and `SUBSCRIPTION_PAYMENT_CANCELLED`. Webhook signatures use the matching Cashfree PG secret.
4. Set `RESEND_API_KEY` and `MAIL_FROM` for verification and the billing emails. Razorpay INR quotes default to 18% GST, and `BILLING_TAX_BPS` overrides that rate. Cashfree live quotes require an explicit rate. Configure `BILLING_GRACE_HOURS` for the grace period and `BILLING_TRIAL_POLICY` to `account` or `business`. Business policy uses country plus tax ID or a normalized company name and can match businesses with identical names. Choose the policy before opening enrollment, since it defines how future eligibility keys are calculated.
5. Keep an always-on Render web service for the in-process worker, or create a Render Cron Job using the same source branch and database with build command `npm ci --omit=dev`, schedule `* * * * *`, and command `node scripts/billing-worker.js`. Share the billing, MongoDB, and email environment settings with the cron service. Set `BILLING_WEB_WORKER=false` on the web service when using the cron job. [Render Cron Jobs](https://render.com/docs/cronjobs)
6. For Cashfree deployments, exercise all plans, cycles and enabled rails in the real Cashfree sandbox, including bank pre-debit timing, rescheduling, failure, cancellation, and webhook delivery. Confirm the available rail and maximum amount for every checkout total. After Cashfree merchant approval, configure the live origin, credentials, webhook and worker, then set `BILLING_MODE=production` and `BILLING_LIVE_CONFIRMED=true`. Do not switch an existing sandbox billing database to production.

Run `npm test` with `TEST_MONGODB_URI` pointing to a local replica set. The billing suite uses deterministic Cashfree and Razorpay HTTP fixtures to verify signup, checkout, the trial cutoff, settlement, and workspace limits. A real sandbox walkthrough requires merchant credentials and a reachable callback URL.

### Implementation files

| Area | Added | Updated |
| --- | --- | --- |
| Catalog and setup fields | `shared/billing.js`, `shared/onboarding.js` | `frontend/src/marketing/PricingPage.jsx`, `pricing.js`, `pricing.css`, `HomePage.jsx`, `MarketingLayout.jsx`, `MarketingFooter.jsx` in the marketing directory |
| Billing backend | `backend/src/billing-models.js`, `billing-config.js`, `billing-access.js`, `billing-subscriptions.js`, `billing-lifecycle.js`, `billing-routes.js`, `cashfree.js`, `onboarding.js` in the backend source directory | `backend/src/app.js`, `auth.js`, `database.js`, `google-auth.js`, `google-integrations.js`, `index.js`, `models.js`, `notifications.js`, `workspace-mcp.js` in the backend source directory |
| User experience | `frontend/src/billing.jsx`, `billing.css`, `trial-intent.js` in the frontend source directory | `frontend/src/auth.jsx`, `dashboard.jsx`, `google.jsx`, `main.jsx`, `pages.jsx`, `reports.jsx`, `transactions.jsx`, `workspace.jsx` in the frontend source directory |
| Verification and operations | `backend/test/billing.test.js`, `scripts/billing-worker.js` | `.env.example`, `render.yaml`, `README.md` |

### Use Razorpay for one-time package payments

BurnRate creates a hosted payment link with the server-calculated total. A retry with the same total reuses the link while it is open. A changed quote replaces the link after Razorpay confirms that the old link was cancelled or expired. The worker, signed webhooks, and browser return verify the full captured amount before applying the package. [Razorpay payment-link cancellation](https://razorpay.com/docs/api/payments/payment-links/cancel-standard)

When an owner selects **Pay** on a package saved on Standard Checkout, BurnRate checks the earlier order automatically. It opens a hosted checkout when the earlier order is unused or every attempt failed. A capture on a replaced order appears as **Needs review** in Payments. [Razorpay order states](https://razorpay.com/docs/api/orders/)

1. In the ignored local `.env`, set `BILLING_PROVIDER=razorpay`, `BILLING_MODE=sandbox`, and set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` from Razorpay Test Mode. Point `MONGODB_URI` at an isolated MongoDB replica set. Run `npm run dev`, sign in as a workspace owner, and open **Profile → Plan and Billing → Checkout**. Choose a package, select **Pay**, and use Razorpay test details. Review payment history and the selected plan after the return.
2. Set a dedicated `RAZORPAY_WEBHOOK_SECRET` in the backend and in the matching Razorpay environment. Configure `POST /api/billing/razorpay/webhook` on the BurnRate origin for `invoice.paid`, `invoice.expired`, `payment.captured`, `payment.failed`, `order.paid`, `token.confirmed`, `token.rejected`, `token.cancelled`, `token.paused`, `payment_link.paid`, `payment_link.expired`, and `payment_link.cancelled`. The app validates the raw webhook body, then confirms the records directly with Razorpay. [Razorpay recurring webhooks](https://razorpay.com/docs/api/payments/recurring-payments/webhooks/) · [Payment Link webhooks](https://razorpay.com/docs/payments/payment-links/subscribe-to-webhooks/)
3. On the live Render service, save the live key pair in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Use an HTTPS `APP_URL`, the configured GST rate, and the dedicated webhook signing secret. Enable automatic payment capture in the Razorpay Dashboard and set `BILLING_PROVIDER=razorpay`, `BILLING_MODE=production`, and `BILLING_LIVE_CONFIRMED=true` after staging verification. Keep legacy bank mandates in their original provider and payment environment. [Razorpay capture settings](https://razorpay.com/docs/payments/payments/capture-settings/)
