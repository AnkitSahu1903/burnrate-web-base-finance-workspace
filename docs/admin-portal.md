# BurnRate Super Admin Portal

## Run locally

With Node.js 22.13 or later, the repository dependencies, and MongoDB binaries installed, run `npm run admin:preview` and open [BurnRate Admin](http://127.0.0.1:4173/admin). Select **Open local preview** to use the seeded Master Super Admin. The launcher binds to loopback and creates an isolated MongoDB replica set with example customer records. The preview database is temporary. Public analytics starts empty and populates when a preview visitor chooses **Allow analytics**.

Use the avatar to edit the master profile. Use **Search** for modules and secondary screens such as Subscriptions, Payments, Enquiry inbox, Users & workspaces, Feature flags, and Service health. The public website button opens the published site in a separate tab.

## Run an editing workflow

1. Pick a module in the sidebar and edit its validated fields.
2. Work on the page canvas. Click an element for its properties, double-click editable text to type in place, and use the device buttons to check desktop, tablet, and phone layouts.
3. Use **Add element** for sections, headings, text, buttons, images, dividers, or spacers. Choose placement and appearance in the properties panel. Upload image and WOFF2 files via **Media**.
4. Choose **Save draft** to store the shared revision. The canvas previews edits as you make them. The public site serves the last published revision.
5. Choose **Publish** and verify with the master password and a fresh authenticator code. **Versions** contains scheduling, comparisons, and restore actions. A scheduled release captures the saved revision at the time it is scheduled.
6. Use **Technical controls → More settings → Download published JSON** for a structured CMS backup.

## Module coverage

| Module | Implemented workflows | Remaining scope or deployment dependency |
|---|---|---|
| Pages | Existing pages, copy and SEO settings, protected routes, article and campaign pages, duplication, archive and restore, date windows, sitemap, draft preview, and immutable revisions | Existing page URLs are fixed. Custom pages use `/p/`. Visual elements use responsive placement slots and supported style controls. |
| Homepage | Hero copy, two CTAs, image or MP4, appearance, visibility and order for existing sections, and reusable highlight cards | Product demonstrations and statistics use supplied media or structured copy. The canvas supports reusable content elements. |
| Branding | Logos, favicon, social image, public colours with contrast checks, radius, spacing, content width, fonts, appearance preference, motion, and responsive preview | Uploads are application-served raster images, MP4, PDFs, and WOFF2 fonts up to 6 MB. Large video, external storage, and production malware scanning require infrastructure. |
| Navigation | Header, mobile, and footer links, dropdowns, ordering, visibility, sticky setting, account labels, public legal links, and copyright | Mobile shares the header tree. Newsletter subscription requires an approved provider and workflow. |
| Products & features | Categories, ordered feature cards, icons, media, status, marketing-only plan associations, and public rendering | The current release uses a feature catalogue. Independent product records and a configurable matrix of backend entitlements require further work. |
| Pricing & subscriptions | Versioned INR prices for current plans, presentation copy and recommendations, availability for new purchases, scheduled releases, backend quotes, customer subscription search, payment history, safeguarded cancellation, and existing trial extension | The current provider and billing model use Starter, Growth, Team, INR, and established limits. New paid plan types, currencies, arbitrary entitlements, custom trial policy, refund operations, and contract migrations require dedicated implementation and provider validation. |
| Promotions | Custom or generated codes, drafts, pausing, editing, archive, dates, plan and cycle eligibility, first-purchase and existing-customer filters, organization targeting, payout subtotal limits, discount caps, order reservations, and redeemed revenue | Codes discount a package checkout. Recurring discount streams, referral attribution, trial-credit promotions, and attempt-level campaign analytics require further work. |
| Contact & leads | Configurable form, consent, secure storage, duplicate keys, contact fields, status, notes, filters, archive, audited CSV exports, and optional mail notifications | Real email uses the configured Resend account. Contact records expire after 365 days in this implementation. |
| Announcements | Bars, banners and delayed modal popups, priority, date windows, page or audience targeting, promo linking, and consented impression, click and dismissal counts | Popup dismissal is scoped to the browser session. Visitor segments depend on available browser state. Scroll-triggered rules and confirmed conversion attribution require further work. |
| Website analytics | Opt-in events, traffic counts, unique browsers, devices, browser and OS groups, channels, popular, entry and exit pages, engagement, custom ranges, time grouping, prior-period view comparison, and CSV | Website visitors are pseudonymous. Geography, raw UTM collection, and person-level website-to-payment attribution are outside the implemented dataset. Product enrollment and paid milestones use separate operational records. |
| Legal & compliance | Draft legal documents, publication and date windows, effective dates, PDF attachments, immutable CMS snapshots, optional signed-in version acceptance and withdrawal, and analytics preferences | The portal records consent but does not impose a workspace-wide reacceptance gate. Company policies require qualified review before publication. |
| Technical controls | Public maintenance, registration controls, approved internal redirects, SEO fallback, public settings, MFA-protected feature flags, error and health views, scheduled publishing, release restore, and JSON export | Published CMS reads are uncached. Provider availability, shared WAF/rate limiting, infrastructure backups, and disaster recovery are deployment operations. |
| Admin security | One designated master account, invite bootstrap, password plus TOTP, secure sessions, server-side permissions, password change, authenticator replacement, revocation, recovery codes, sign-in audit, and optional login email | Recovery codes recover access after losing the authenticator while retaining the password. Loss of all authentication factors requires an operational identity-verification and database recovery process. |

## Provision and deploy

1. Back up the target MongoDB replica set with the existing approved backup workflow. Confirm you can restore it to an isolated replica before a production change. Use staging for gateway integration and email delivery checks.
2. Set an HTTPS `APP_URL`, `MONGODB_URI`, `INTEGRATION_ENCRYPTION_KEY`, `RESEND_API_KEY`, and `MAIL_FROM` through the deployment secret manager. Set `ADMIN_PORTAL_ENABLED=true` and `ADMIN_SINGLE_MASTER=true`. In this mode, production accepts the designated master and staff who have completed invitation enrollment. `ADMIN_LOGIN_NOTIFICATIONS=true` sends successful staff sign-in notifications through the configured mail provider.
3. Run `npm ci` and `npm run build`, then start the existing Express entry point with `npm start`. The public CMS uses the same origin as the API. The web service checks the publishing queue every 30 seconds, and public reads also activate due releases.
4. If this is a fresh staff database, run `node scripts/manage-admin-staff.js invite EMAIL` from a trusted terminal connected to it. For services without shell access, set `ADMIN_BOOTSTRAP_EMAIL` in the service environment and deploy. Production sends one invitation and skips repeat deployments after it is sent. Remove the variable after delivery. The bootstrap invitation expires in 24 hours and the recipient chooses their password and enrolls an authenticator. If an existing enrolled super admin is the approved master, use `node scripts/manage-admin-staff.js adopt EMAIL`. This reserves the master slot and revokes other staff sessions. The command refuses to replace an existing master.
5. From **Admin security**, generate recovery codes and store them in a company password manager. Confirm that the master can sign in, can open each authorised module, and can use a fresh code for publication and technical changes.
6. Configure the approved production reverse proxy for HTTPS and rate limiting, backup schedules, incident escalation, and live provider monitoring. Test the gateway with its sandbox before activating production billing.

Open **Invitations** as the Master Super Admin to send a single-use invitation to an email address. The recipient must set a password and verify an authenticator within 24 hours. The role selected on the invitation governs what the recipient can access. In the local preview, the portal shows an enrollment link for sample invitations. In production, the configured mail provider delivers the link to the recipient.

Staff accounts use scrypt password hashing and separately encrypted TOTP secrets. Single-master mode requires an enrollment record for additional staff, and preserves website publishing, pricing, security controls, and invitation management for the designated master.

## Database migration and recovery

The installed database is MongoDB, with schemas and indexes managed by Mongoose. Startup registers the additional CMS asset, contact, consent, traffic, and staff indexes. Website records created before the CMS fields existed load merged defaults. Existing order and subscription records keep their stored terms. Publish or restore creates a new version. There is no database replacement, wholesale backfill, or destructive schema migration in this change.

For a website content rollback, open Version history, select a published version, and verify the restore with the master password and authenticator. For infrastructure recovery, use the existing approved MongoDB restore procedure in an isolated environment first and validate indexes, media, payment state, and protected routes before changing the live endpoint. CMS JSON exports contain structured settings and references, so retain the corresponding media collection and immutable versions in the database backup. Handle contact data exports and backups as privileged data.

## Verification

With `TEST_MONGODB_URI` set to a local replica set, run `npm test` and `npm run build`. The suite uses disposable test databases. Built-in cases cover the master account gate, visitor draft denial, media scoping, scheduled activation, published checkout pricing, safe URL validation, enquiry deduplication, CSV handling, consented analytics, and recovery-code replay protection. Existing billing tests use provider fixtures.

## Main source files

- `shared/cms.js` and `shared/website.js` define structured content and compatible defaults.
- `backend/src/cms-models.js`, `cms-validation.js`, `site-content.js`, `site-publishing.js`, `website-http.js`, and `website-operations.js` handle storage, validation, publication, public content, enquiries, analytics, and consent.
- `backend/src/admin-auth.js`, `admin-security.js), `admin-commercial.js`, `admin-dash-metrics.js`, `admin-routes.js`, and the existing admin modules provide staff access, administrative operations, and reporting.
- `frontend/src/admin/` contains the grouped portal and capability-aware editors. `frontend/src/marketing/` renders published content and visitors' contact and consent controls.
- `backend/test/cms.test.js`, `scripts/admin-preview.js`, and `scripts/manage-admin-staff.js` provide regression coverage, local preview, and administrator setup.

The Render production configuration uses Node.js 24. An operator can provision the first master using the CLI in the service shell.
