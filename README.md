Cloudflare production builds currently track `miniapp-releases-ui`; pushes to this branch can deploy to the existing Worker. Verify the commit and bindings before pushing.

## New artist search fallback during MusicBrainz 503

When MusicBrainz returns 503, the Mini App now tries (1) the existing D1 artist catalog and (2) **Wikidata API** `wbsearchentities` + `wbgetentities`. It accepts only an **exact normalized artist label** and a Wikidata **P434 MusicBrainz artist ID** with valid UUID syntax. Entities with zero or multiple P434 values are rejected; IDs are never generated from iTunes or Spotify identifiers. The user must choose among disambiguated search results. Telegram `/follow` refuses fuzzy matches or multiple exact matches. Existing D1 subscriptions are untouched.

This is a **best-effort backup**, not a guaranteed live search: Wikidata can be unavailable, labels may differ from stage names, and Wikidata P434 mappings can be incomplete or inaccurate. P434 is a referenced cross-database identifier, not proof of current MusicBrainz availability. New subscriptions with a valid MBID are compatible with the existing MusicBrainz release scan, but release notifications still depend on MusicBrainz availability. The 503 in the *currently deployed production* will remain until an explicitly approved deployment; this branch does not alter production.

Tests use mocked Wikidata responses; they do not prove live endpoint accessibility. Check actual `The Weeknd` and `Big Baby Tape` from a test Worker and test bot before production.

---

## Release candidate checklist (do not deploy automatically)

- UI listening links are **Spotify SEARCH links** built from artist and release title; they are not verified direct Spotify track/album links. iTunes remains metadata-only. No Premium or Spotify API credentials.
- MusicBrainz traffic now goes through a single-name SQLite Durable Object `MB_GATE` with 1150ms spacing and persisted last-request timestamp. The Durable Object binding is mandatory for live artist searches and scheduled checks; missing binding fails closed. This controls Worker-originated MusicBrainz traffic **within this Cloudflare account/namespace**, not requests made by unrelated services. MusicBrainz can still return 503.
- Wrangler `[env.preview]` and Workers Builds top-level `[previews]` are separate. Both have TEST_MODE and a **deliberately invalid placeholder D1 ID**. For a working preview, create a separate TEST D1 and replace the placeholder in both preview bindings; do not copy production D1 ID. Preview secrets must be separate and fake. Cloudflare previews may trigger automatic builds on branch pushes; review branch controls.
- D1 tables are unchanged: `users`, `artists`, `subscriptions`, `notifications`. No migration of D1 is required. The new `[[migrations]]` stanza is a **Durable Object class migration**, not a D1 table migration.
- **Do not merge `main` into this branch blindly.** `main` is Spotify-only and has diverged from the legacy-MusicBrainz base. Resolve `src/worker.js`, `wrangler.toml`, `src/miniapp.html`, and README conflicts deliberately. Use this branch's D1 schema and MusicBrainz/Apple metadata implementation if the goal is no-Premium operation; preserve main-only features separately if required.
- Before deploying production, back up/export the D1 database and record the current production Worker version. Confirm Cloudflare Worker `DB` points to the existing D1 database ID and `BOT_TOKEN`/`TELEGRAM_WEBHOOK_SECRET` remain present as secrets in the existing Worker. **Do not run `db:init`, migrations against D1, delete tables, reset the bot token, or call Telegram `setWebhook`** when replacing code on the same Worker URL. Existing Telegram webhook continues pointing to the same `/telegram` URL.
- If Cloudflare Git integration deploys `main`, merging a tested conflict-resolved release commit into `main` is the normal production path. First validate a separate isolated Worker with a TEST database and TEST bot; then review merge and CI. Directly deploying this diverged branch to the production Worker can be overwritten by the next automatic main build and is **not** recommended.
- Verify `npm ci` (if lockfile consistent), `npm test`, `npm run check:syntax`, and `npm run build:preview` at the exact final SHA. A successful dry-run is not an end-to-end Telegram test. Confirm health, signed Mini App auth, search 503 fallback, subscription list and Telegram /start /list on a non-production test bot before switching production.

---

## Mini App release UI experiment (not deployed)

- **Following** shows the existing D1 subscriptions and up to six artists' recent releases; **New releases** is a **fixed editorial list of six well-known artists**, not a measured popularity ranking.
- Release cards are populated only by successful **Apple iTunes Search API** album metadata responses (US storefront). The 45-day filter uses published release dates; future and older records are discarded. This is neither a comprehensive catalog nor a real-time Spotify release feed. Availability and dates may differ by country, release type, and ingestion delay. Some artists/releases will be missing. No Spotify Premium, Spotify API key, or user Spotify login required.
- Artwork uses the iTunes artwork URL when supplied; a visible music-note tile is **only an image placeholder**, never a fabricated release. Missing or failing artwork never creates a release.
- API failures are surfaced as partial results (or an empty feed with an explicit partial warning); the UI does not invent release records. This release feed does **not** call MusicBrainz.
- MusicBrainz remains used for artist search and scheduled Telegram alerts. The per-isolate 1100ms gate is **not a global rate limiter** across Cloudflare isolates; do **not** treat it as production-safe compliance. Before shipping MusicBrainz traffic at scale, add a shared coordinator or move all MusicBrainz calls behind a single queue. MusicBrainz 503 returns local D1 search results when possible.
- No schema changes or deletes. Existing `subscriptions` and `artists` tables remain in use.
- The Cloudflare Workers Builds **top-level previews configuration is still unresolved**. `[env.preview]` is for Wrangler's named environment, not proof that Cloudflare Builds' separate preview feature is configured. The test workflow only runs `wrangler deploy --env preview --dry-run`, never deploys.
- Playlist import and Spotify sign-in are out of scope.
- Offline tests: `npm test`, syntax `npm run check:syntax`, bundle `npm run build:preview`. Tests use fake fixtures and mock network calls; they do not validate the live Apple or MusicBrainz services or actual Telegram Mini App rendering.

---

# Experimental hybrid Mini App branch

**Branch: `miniapp-releases-ui` — DO NOT deploy to production yet.** Production is intentionally left on its manually selected rollback; `main` has not been modified by this work.

- MusicBrainz remains the release catalog; **no Spotify Premium or Spotify credentials are required** for artist search, follow/unfollow or release notifications.
- MusicBrainz requests now have bounded retry, a short timeout and edge caching. Artist search falls back to existing artist names in the **original D1 `artists` table** if MusicBrainz is busy (503). When no cached/local result exists, Mini App returns a clear Russian 503 message instead of generic 500.
- Mini App is served at `/`; `/api/search`, `/api/subscriptions` use Telegram initData signature verification. `/telegram` webhook remains intact.
- **No D1 migration or destructive SQL required.** Tables `users`, `artists`, `subscriptions`, `notifications` remain unchanged. Existing subscriptions remain visible.
- Spotify playlist import is **not implemented in this branch**. A public playlist URL alone is not proof the Spotify Web API allows reading its tracks without developer-app restrictions. Import needs a separately verified data source or eligible API access; no scraping or credential bypass is assumed.
- The Spotify listen button is a **Spotify search URL**, not a verified album deep link.

## Safe validation plan

1. Do not switch production to this branch. Deploy to a separate staging Worker name and staging URL; **do not configure the live bot webhook or live cron** in staging.
2. Verify build and `GET /`, `GET /health`.
3. In a Telegram Web App staging context, test `Big Baby Tape` and `The Weeknd` search. For 503, confirm either D1 fallback results or a clear temporary-unavailable message.
4. Verify `/api/subscriptions` displays existing records using a **copy** of the database, or read-only access to the live database. Avoid mutating production D1 while testing.
5. Review logs, then decide whether to merge and deploy. No automatic production deploy is part of this change.

---

# RELIZIFY MUSIC 🎵

Telegram bot: [@RelizifyMusicBot](https://t.me/RelizifyMusicBot)

## Cloudflare MVP (new implementation)

This repository now contains a **Cloudflare Worker + D1** backend in `src/worker.js`. The old `app.py`, `manage.py` and `templates/index.html` are **legacy Flask files** and are **not deployed** by Cloudflare. Spotify playlist import, Mini App, and direct Spotify track IDs are **not yet implemented**. The current button opens a **Spotify search** for the artist and release; it is not a guaranteed direct-track deep link.

### Setup (no VPS, no Oracle)

1. Sign in at [Cloudflare Dashboard](https://dash.cloudflare.com/). Open **Workers & Pages → D1 SQL Database** (the navigation wording may vary). Create a database named **`relizify-db`**.
2. Copy its **Database ID**. In the GitHub repository edit `wrangler.toml` and replace `REPLACE_WITH_D1_DATABASE_ID` with the ID. Database IDs are not secret.
3. On your computer install [Node.js LTS](https://nodejs.org/). Clone this repository and run:
   ```bash
   npm install
   npx wrangler login
   npx wrangler d1 execute relizify-db --remote --file=./schema.sql
   ```
4. Create a Worker using `npx wrangler deploy`. The command prints your Worker URL, usually `https://relizify-music.<your-subdomain>.workers.dev`. Do **not** assume this URL until deployment succeeds.
5. In the same terminal add **two secrets** (do not commit them, share them in chat, or put them in `wrangler.toml`):
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   ```
   `BOT_TOKEN` is the bot token from @BotFather. For `TELEGRAM_WEBHOOK_SECRET`, create a random string of 32+ characters using only letters, digits, `_` and `-`. Save it temporarily in a password manager.
6. Configure the Telegram webhook using **your actual URL and secret**, locally. For example in a terminal with curl (do not paste the token into public chats):
   ```bash
   curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" \
     --data-urlencode "url=https://<YOUR_WORKER_URL>/telegram" \
     --data-urlencode "secret_token=<YOUR_WEBHOOK_SECRET>"
   ```
   Replace the angle-bracket placeholders locally. Telegram must return `"ok":true`. Check `https://<YOUR_WORKER_URL>/health` in a browser.
7. Open the bot in Telegram, send `/start`, then `/follow Artist Name` and `/list`. **The bot cannot send messages until you start it.**

### Optional GitHub auto-deploy

GitHub Actions workflow `.github/workflows/deploy.yml` deploys on pushes to `main`. To enable it, add GitHub repository Actions secrets **`CLOUDFLARE_API_TOKEN`** (Cloudflare API token with Workers edit permissions) and **`CLOUDFLARE_ACCOUNT_ID`**. The workflow will fail until they are configured and the D1 database ID is replaced. The two Telegram secrets remain in Cloudflare, not GitHub. You can skip GitHub Actions and deploy manually with `npx wrangler deploy`.

### Schedule and limitations

Cloudflare Cron runs every minute in **UTC**. Code converts current time to **Europe/Kyiv**, scanning from **Thursday 22:55 through Friday 01:59** local time, including Thursday **23:00 in winter**. Cron execution and upstream MusicBrainz metadata are best-effort; **30–60 second delivery is a target, not a guarantee**. Only **one artist per minute** is checked to respect MusicBrainz rate limits. With many followed artists, coverage becomes slower. New releases are selected using MusicBrainz's first-release-date and may be missing, misdated, or appear late. This MVP tracks release groups (singles/EPs/albums), **not every individual track**.

Photo notifications use Cover Art Archive when available, falling back to text. Spotify button currently opens Spotify **search**, not a verified specific release link. The service must be tested with a real bot and Cloudflare account before calling it production-ready.

### Safety

Keep bot token, webhook secret, and Cloudflare API token private. The Telegram webhook validates the `X-Telegram-Bot-Api-Secret-Token` header. Database writes happen server-side. Never store credentials in the public GitHub repository.
