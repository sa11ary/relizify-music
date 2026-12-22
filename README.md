# Spotify migration — IMPORTANT (2026-12-22)

The Worker and Mini App now use the **Spotify Web API**, not MusicBrainz. **Before redeploying**, open Cloudflare D1 → relizify-db → Console and execute the full contents of [spotify-migration.sql](spotify-migration.sql). The old MusicBrainz tables and subscriptions are preserved but **cannot be automatically converted** to Spotify artist IDs: follow artists again in the Mini App or via /follow.

In Cloudflare Workers → relizify-music → Settings → Variables and Secrets, add encrypted secrets **SPOTIFY_CLIENT_ID** and **SPOTIFY_CLIENT_SECRET** from your own [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). Never post secrets in chat or GitHub. Spotify API access is subject to Spotify's current development-mode eligibility, app access restrictions, quotas and policies; credentials alone do not guarantee access. After adding secrets and running SQL migration, deploy latest GitHub commit and test /follow and Mini App search. Existing Telegram BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET must remain unchanged.

Spotify notifications now include **Spotify album/single artwork and a direct Spotify album/single URL**, not a search URL. Detection remains limited to the release window, up to 50 latest artist releases per scan and one artist per minute. This detects **albums and singles**, not individual tracks on albums. Some Spotify endpoints may be restricted depending on your developer app. There is no Spotify login or playlist import yet.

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

## Telegram Mini App (new)

The Worker now serves the Mini App at its root URL, e.g. `https://relizify-music.<your-subdomain>.workers.dev/`. Use the **actual** Worker URL from the Cloudflare dashboard. It includes a dark interface, artist search, follow/unfollow, and subscription list. The Mini App verifies Telegram `initData` with a server-side HMAC using `BOT_TOKEN`; opening the URL outside Telegram shows the UI but disables authenticated actions.

1. Redeploy the latest GitHub commit in **Cloudflare Workers & Pages → relizify-music → Deployments** (or wait for Git integration to finish).
2. Open the Worker root URL in a browser and confirm the interface loads. The webhook stays at `/telegram`.
3. Open **@BotFather → /mybots → @RelizifyMusicBot → Bot Settings → Menu Button → Configure menu button** (labels may vary). Set the URL to the Worker root HTTPS URL and button title to **🎵 Музыка**. Alternatively use BotFather's Web App configuration. Do not paste your bot token into chat.
4. Open the bot, tap **🎵 Музыка**, search for an artist and subscribe. `/list` in Telegram should show the same artists.

**Current limitations:** No Spotify OAuth or playlist import yet, no recommendation engine yet, and the Spotify button in notifications currently goes to search rather than a specific track. This is a working *Mini App MVP* after successful deployment, not the complete planned product.
