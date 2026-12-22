# RELIZIFY MUSIC 🎧

Telegram Mini App for discovering recent singles and albums and following artists.

## Status
First working MVP: Telegram-authenticated artist subscriptions, MusicBrainz release lookup, responsive Mini App, and Telegram bot webhook. Spotify playlist import and OAuth are **not implemented yet**; Spotify's Personal tier requires the app owner to maintain Premium and limits authorized users. We will add Spotify as an optional integration, not a core dependency.

## Setup on PythonAnywhere
1. Create a Python 3.10+ Flask web app; clone this repo or upload the files.
2. Install `pip install -r requirements.txt` in a virtual environment.
3. Set `TELEGRAM_BOT_TOKEN`, `PUBLIC_BASE_URL` (e.g. `https://yourname.pythonanywhere.com`), `APP_SECRET` (long random string), `DATABASE_PATH` (absolute writable path), and `WEBHOOK_SECRET` (random string) in your WSGI configuration **outside this repository**. Set `APP_ENV=production`.
4. Point WSGI to `from app import app as application` and reload.
5. In a terminal, register the bot webhook: `python manage.py webhook` (reads the same environment variables). Then set the bot's menu button URL with `python manage.py menu`.
6. Open @RelizifyMusicBot and send `/start`. Open the Mini App using its menu button.

For local UI development, `python app.py` and visit `http://127.0.0.1:5000/?demo=1` with `APP_ENV=development`. Demo mode is disabled in production.

## Important
- Never commit tokens or keys. `.env` is gitignored.
- The MusicBrainz API has rate limits and release metadata may be incomplete or delayed. This is not a guaranteed real-time release tracker.
- PythonAnywhere free plans may restrict outbound network access. Check whether MusicBrainz and Telegram endpoints are reachable before relying on live discovery or notifications.
- This MVP stores data in SQLite on the Flask server. Scheduled notifications are not enabled yet; GitHub Actions cannot safely read this SQLite file directly. A secured sync mechanism is needed first.
- Telegram authentication uses validated Mini App `initData`, not client-provided user IDs.

## License
MIT
