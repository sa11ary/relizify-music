import os, sys, requests
token=os.environ.get("TELEGRAM_BOT_TOKEN")
base=os.environ.get("PUBLIC_BASE_URL","").rstrip("/")
secret=os.environ.get("WEBHOOK_SECRET")
if not token or not base or not base.startswith("https://"):
    sys.exit("Set TELEGRAM_BOT_TOKEN and HTTPS PUBLIC_BASE_URL first")
command=sys.argv[1] if len(sys.argv)>1 else ""
if command=="webhook":
    if not secret: sys.exit("Set WEBHOOK_SECRET")
    endpoint="setWebhook"
    payload={"url":base+"/telegram/webhook","secret_token":secret,"allowed_updates":["message"]}
elif command=="menu":
    endpoint="setChatMenuButton"
    payload={"menu_button":{"type":"web_app","text":"RELIZIFY","web_app":{"url":base}}}
else:
    sys.exit("Usage: python manage.py webhook|menu")
r=requests.post(f"https://api.telegram.org/bot{token}/{endpoint}",json=payload,timeout=15)
r.raise_for_status()
print(r.json())
