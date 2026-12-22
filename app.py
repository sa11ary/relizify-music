import os, re, time, hmac, hashlib, json, sqlite3
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qsl
import requests
from flask import Flask, request, jsonify, render_template, abort

app = Flask(__name__)
TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
BASE_URL = os.environ.get("PUBLIC_BASE_URL", "").rstrip("/")
DB = os.environ.get("DATABASE_PATH", os.path.join(os.path.dirname(__file__), "relizify.db"))
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "")
DEMO = os.environ.get("APP_ENV") == "development"
MB = "https://musicbrainz.org/ws/2"
HEADERS = {"User-Agent": "RelizifyMusic/0.1 (https://github.com/sa11ary/relizify-music)", "Accept": "application/json"}

def conn():
    db = sqlite3.connect(DB, timeout=20)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE IF NOT EXISTS follows (user_id INTEGER NOT NULL, artist_id TEXT NOT NULL, artist_name TEXT NOT NULL, PRIMARY KEY(user_id, artist_id))")
    db.commit()
    return db

def telegram_user():
    raw = request.headers.get("X-Telegram-Init-Data", "")
    if DEMO and request.args.get("demo") == "1":
        return {"id": 123456, "first_name": "Demo"}
    if not TOKEN or not raw:
        abort(401, "Open this app inside Telegram")
    values = dict(parse_qsl(raw, keep_blank_values=True))
    their_hash = values.pop("hash", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", their_hash):
        abort(401)
    try:
        auth_date = int(values.get("auth_date", "0"))
    except ValueError:
        abort(401)
    if abs(time.time() - auth_date) > 86400:
        abort(401, "Expired Telegram authentication")
    check = "\n".join(f"{k}={v}" for k,v in sorted(values.items()))
    secret = hmac.new(b"WebAppData", TOKEN.encode(), hashlib.sha256).digest()
    expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(their_hash.lower(), expected):
        abort(401, "Invalid Telegram authentication")
    try:
        user = json.loads(values["user"])
        assert isinstance(user["id"], int) and user["id"] > 0
        return user
    except (KeyError, ValueError, TypeError, AssertionError):
        abort(401)

def mb_get(path, params):
    try:
        response = requests.get(MB + path, params={**params, "fmt":"json"}, headers=HEADERS, timeout=12)
        response.raise_for_status()
        return response.json()
    except (requests.RequestException, ValueError):
        abort(503, "Music catalog temporarily unavailable")

@app.get("/")
def home():
    return render_template("index.html", demo=DEMO)

@app.get("/health")
def health():
    return jsonify(status="ok")

@app.get("/api/artists/search")
def search():
    telegram_user()
    q = request.args.get("q", "").strip()
    if not 2 <= len(q) <= 80:
        return jsonify(artists=[])
    # MusicBrainz search syntax escaping
    safe = re.sub(r'[^\w\s\-]', ' ', q, flags=re.UNICODE).strip()
    data = mb_get("/artist/", {"query": f'artist:"{safe}"', "limit": 12})
    return jsonify(artists=[{"id": a["id"], "name":a["name"], "country":a.get("country",""), "type":a.get("type","")} for a in data.get("artists",[]) if a.get("id") and a.get("name")])

@app.route("/api/follows", methods=["GET","POST","DELETE"])
def follows():
    user = telegram_user()
    with conn() as db:
        if request.method == "GET":
            rows = db.execute("SELECT artist_id AS id, artist_name AS name FROM follows WHERE user_id=? ORDER BY artist_name", (user["id"],)).fetchall()
            return jsonify(artists=[dict(r) for r in rows])
        payload = request.get_json(silent=True) or {}
        artist_id = str(payload.get("id",""))
        if not re.fullmatch(r"[a-f0-9]{8}-[a-f0-9-]{27,}", artist_id):
            abort(400, "Invalid artist ID")
        if request.method == "DELETE":
            db.execute("DELETE FROM follows WHERE user_id=? AND artist_id=?", (user["id"],artist_id))
        else:
            name = str(payload.get("name","")).strip()[:120]
            if not name: abort(400, "Missing artist name")
            count = db.execute("SELECT COUNT(*) FROM follows WHERE user_id=?", (user["id"],)).fetchone()[0]
            if count >= 100: abort(400, "Maximum 100 followed artists")
            db.execute("INSERT OR REPLACE INTO follows VALUES (?,?,?)", (user["id"],artist_id,name))
        db.commit()
    return jsonify(ok=True)

@app.get("/api/releases")
def releases():
    user = telegram_user()
    with conn() as db:
        artists = db.execute("SELECT artist_id, artist_name FROM follows WHERE user_id=? ORDER BY artist_name LIMIT 20", (user["id"],)).fetchall()
    result = []
    cutoff = (datetime.now(timezone.utc) - timedelta(days=120)).date().isoformat()
    for artist in artists:
        # Limit request count for MusicBrainz public API; client requests only a few artists per page.
        try:
            data = mb_get("/release-group/", {"artist":artist["artist_id"], "limit":15, "offset":0})
        except Exception:
            continue
        for r in data.get("release-groups", []):
            kind = (r.get("primary-type") or "").lower()
            date = r.get("first-release-date","")
            if kind not in ("album","single") or len(date) < 10 or date < cutoff:
                continue
            result.append({"id":r["id"],"title":r.get("title","Untitled"),"artist":artist["artist_name"],"type":kind,"date":date,"url":"https://musicbrainz.org/release-group/"+r["id"]})
        time.sleep(1.05)
    result.sort(key=lambda x:x["date"],reverse=True)
    return jsonify(releases=result[:80], checked_artists=len(artists), source="MusicBrainz")

@app.post("/telegram/webhook")
def webhook():
    if not WEBHOOK_SECRET or not hmac.compare_digest(request.headers.get("X-Telegram-Bot-Api-Secret-Token",""), WEBHOOK_SECRET):
        abort(403)
    update = request.get_json(silent=True) or {}
    msg = update.get("message") or {}
    chat = msg.get("chat") or {}
    if str(msg.get("text","")).startswith("/start") and chat.get("id") and TOKEN and BASE_URL:
        requests.post(f"https://api.telegram.org/bot{TOKEN}/sendMessage",json={"chat_id":chat["id"],"text":"🎧 RELIZIFY MUSIC — следи за свежими синглами и альбомами!","reply_markup":{"inline_keyboard":[[{"text":"Открыть RELIZIFY","web_app":{"url":BASE_URL}}]]}},timeout=10)
    return jsonify(ok=True)

@app.errorhandler(400)
@app.errorhandler(401)
@app.errorhandler(403)
@app.errorhandler(503)
def error(e):
    return jsonify(error=getattr(e,"description","Request failed")), e.code

if __name__ == "__main__":
    app.run(debug=DEMO)
