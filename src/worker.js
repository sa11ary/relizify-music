import miniappHtml from "./miniapp.html";

const authError = (message, status = 401) => json({ error: message }, status);
async function verifyTelegramInitData(request, env) {
  const raw = request.headers.get("X-Telegram-Init-Data");
  if (!raw || raw.length > 8192 || !env.BOT_TOKEN) throw Error("Telegram authentication required");
  const params = new URLSearchParams(raw);
  const hash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash) || !Number.isFinite(authDate) || Math.abs(Date.now()/1000-authDate)>86400) throw Error("Invalid or expired Telegram session");
  const check = [...params.entries()].filter(([k])=>k!=="hash").sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
  const enc = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw",enc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const derived = await crypto.subtle.sign("HMAC",secret,enc.encode(env.BOT_TOKEN));
  const key = await crypto.subtle.importKey("raw",derived,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(check)));
  const supplied = Uint8Array.from(hash.match(/../g),x=>parseInt(x,16));
  if(signature.length!==supplied.length)throw Error("Invalid Telegram signature");
  let diff=0;for(let i=0;i<signature.length;i++)diff|=signature[i]^supplied[i];
  if(diff!==0)throw Error("Invalid Telegram signature");
  const user=JSON.parse(params.get("user")||"null");
  if(!user || !Number.isSafeInteger(user.id) || user.id<=0)throw Error("Telegram user missing");
  return String(user.id);
}
async function miniappApi(request,env,url){
  let chatId;
  try{chatId=await verifyTelegramInitData(request,env)}catch(err){return authError(String(err.message||err))}
  if(url.pathname==="/api/subscriptions" && request.method==="GET"){
    const data=await env.DB.prepare("SELECT a.mbid,a.name FROM subscriptions s JOIN artists a ON a.mbid=s.artist_mbid WHERE s.chat_id=? ORDER BY a.name").bind(chatId).all();
    return json({artists:data.results||[]});
  }
  if(url.pathname==="/api/search" && request.method==="GET"){
    const q=(url.searchParams.get("q")||"").trim().slice(0,100);
    if(q.length<2)return authError("Enter at least 2 characters",400);
    const data=await musicbrainz("artist?query="+encodeURIComponent('artist:"'+q.replaceAll('"','')+'"')+"&limit=8&fmt=json");
    return json({artists:(data.artists||[]).map(a=>({id:a.id,name:a.name,disambiguation:a.disambiguation||""}))});
  }
  if(url.pathname==="/api/subscriptions" && ["POST","DELETE"].includes(request.method)){
    const body=await request.json();
    const mbid=String(body.mbid||"");
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mbid))return authError("Invalid artist ID",400);
    if(request.method==="DELETE"){
      await env.DB.prepare("DELETE FROM subscriptions WHERE chat_id=? AND artist_mbid=?").bind(chatId,mbid).run();
    }else{
      const name=String(body.name||"").trim().slice(0,200);
      if(!name)return authError("Artist name required",400);
      await env.DB.prepare("INSERT OR IGNORE INTO users(chat_id) VALUES (?)").bind(chatId).run();
      await env.DB.prepare("INSERT OR IGNORE INTO artists(mbid,name) VALUES (?,?)").bind(mbid,name).run();
      await env.DB.prepare("INSERT OR IGNORE INTO subscriptions(chat_id,artist_mbid) VALUES (?,?)").bind(chatId,mbid).run();
    }
    return json({ok:true});
  }
  return authError("Not found",404);
}
// RELIZIFY MUSIC — Cloudflare Worker + D1 + Telegram Bot API
// Secrets: BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET; never put them in wrangler.toml.
const TG = (env, method) => `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
async function telegram(env, method, payload) {
  const res = await fetch(TG(env, method), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}
function localParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function isReleaseWindow() {
  const p = localParts();
  const mins = Number(p.hour) * 60 + Number(p.minute);
  // Thu 22:55–23:59 and Fri 00:00–01:59 Kyiv time.
  return (p.weekday === "Thu" && mins >= 22 * 60 + 55) || (p.weekday === "Fri" && mins < 120);
}
function kyivDate(d = new Date()) {
  const p = localParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}
async function musicbrainz(path) {
  const response = await fetch(`https://musicbrainz.org/ws/2/${path}`, { headers: { "User-Agent": "RelizifyMusic/1.0 (https://github.com/sa11ary/relizify-music)", "Accept": "application/json" } });
  if (!response.ok) throw new Error(`MusicBrainz HTTP ${response.status}`);
  return response.json();
}
function spotifySearch(artist, release) {
  return `https://open.spotify.com/search/${encodeURIComponent(artist + " " + release)}`;
}
function safeText(value) {
  return String(value || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
async function sendRelease(env, chatId, artist, release) {
  const title = release.title || "Новый релиз";
  const type = release["primary-type"] || "Релиз";
  const caption = `🎵 <b>Новый релиз!</b>\n\n<b>${safeText(artist.name)}</b> — ${safeText(title)}\n💿 ${safeText(type)}`;
  const keyboard = { inline_keyboard: [[{ text: "▶ Слушать в Spotify", url: spotifySearch(artist.name, title) }]] };
  // Cover Art Archive artwork is optional; a missing image must never block notification.
  const cover = `https://coverartarchive.org/release-group/${encodeURIComponent(release.id)}/front-500`;
  try {
    await telegram(env, "sendPhoto", { chat_id: chatId, photo: cover, caption, parse_mode: "HTML", reply_markup: keyboard });
  } catch (_) {
    await telegram(env, "sendMessage", { chat_id: chatId, text: caption, parse_mode: "HTML", reply_markup: keyboard });
  }
}
async function checkReleases(env) {
  if (!isReleaseWindow()) return { skipped: "outside release window" };
  // One artist per minute to respect MusicBrainz's ~1 request/sec policy.
  const artist = await env.DB.prepare("SELECT a.mbid, a.name FROM artists a WHERE EXISTS (SELECT 1 FROM subscriptions s WHERE s.artist_mbid = a.mbid) ORDER BY COALESCE(a.last_checked, '1970-01-01') ASC LIMIT 1").first();
  if (!artist) return { checked: 0 };
  const data = await musicbrainz(`release-group?artist=${encodeURIComponent(artist.mbid)}&type=album|single|ep&limit=100&fmt=json`);
  const releases = data["release-groups"] || [];
  const today = kyivDate();
  // Only releases dated today or tomorrow; never alert for an old catalog.
  const tomorrow = kyivDate(new Date(Date.now() + 86400000));
  const eligible = releases.filter(r => r.id && r["first-release-date"] && r["first-release-date"] >= today && r["first-release-date"] <= tomorrow);
  const subs = await env.DB.prepare("SELECT chat_id, created_at FROM subscriptions WHERE artist_mbid = ?").bind(artist.mbid).all();
  let sent = 0;
  for (const release of eligible) {
    for (const sub of subs.results || []) {
      const already = await env.DB.prepare("SELECT 1 FROM notifications WHERE chat_id = ? AND release_mbid = ?").bind(sub.chat_id, release.id).first();
      if (already) continue;
      try {
        await sendRelease(env, sub.chat_id, artist, release);
        await env.DB.prepare("INSERT OR IGNORE INTO notifications(chat_id, release_mbid) VALUES (?, ?)").bind(sub.chat_id, release.id).run();
        sent++;
      } catch (err) { console.error("Notify failed", sub.chat_id, String(err)); }
    }
  }
  await env.DB.prepare("UPDATE artists SET last_checked = CURRENT_TIMESTAMP WHERE mbid = ?").bind(artist.mbid).run();
  return { checked: 1, releases: eligible.length, sent };
}
async function reply(env, chatId, text) {
  return telegram(env, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
}
async function handleUpdate(env, update) {
  const msg = update.message;
  if (!msg?.chat || msg.chat.type !== "private" || typeof msg.text !== "string") return;
  const chatId = String(msg.chat.id);
  const input = msg.text.trim();
  const command = input.split(/\s+/)[0].split("@")[0].toLowerCase();
  if (command === "/start") {
    await env.DB.prepare("INSERT OR IGNORE INTO users(chat_id, first_name) VALUES (?, ?)").bind(chatId, msg.from?.first_name || "").run();
    await reply(env, chatId, "🎧 RELIZIFY MUSIC\n\nПодпишись на артиста: /follow Имя артиста\nМои подписки: /list\nОтписаться: /unfollow Имя артиста\n\nПроверки релизов: четверг 22:55 — пятница 02:00 по Киеву. Уведомления приходят после обнаружения релиза.");
    return;
  }
  if (command === "/list") {
    const rows = await env.DB.prepare("SELECT a.name FROM subscriptions s JOIN artists a ON a.mbid = s.artist_mbid WHERE s.chat_id = ? ORDER BY a.name").bind(chatId).all();
    await reply(env, chatId, rows.results?.length ? "🎵 Подписки:\n" + rows.results.map(r => "• " + r.name).join("\n") : "Пока нет подписок. Напиши /follow Имя артиста");
    return;
  }
  if (command === "/follow" || command === "/unfollow") {
    const name = input.slice(input.indexOf(" ") + 1).trim();
    if (!input.includes(" ") || !name) { await reply(env, chatId, `Используй: ${command} Имя артиста`); return; }
    if (command === "/unfollow") {
      const row = await env.DB.prepare("SELECT a.mbid, a.name FROM artists a JOIN subscriptions s ON s.artist_mbid = a.mbid WHERE s.chat_id = ? AND lower(a.name) = lower(?) LIMIT 1").bind(chatId, name).first();
      if (!row) { await reply(env, chatId, "Не нашёл такую подписку. Проверь /list"); return; }
      await env.DB.prepare("DELETE FROM subscriptions WHERE chat_id = ? AND artist_mbid = ?").bind(chatId, row.mbid).run();
      await reply(env, chatId, `Отписался от ${row.name}`); return;
    }
    const data = await musicbrainz(`artist?query=${encodeURIComponent('artist:"' + name.replaceAll('"', '') + '"')}&limit=5&fmt=json`);
    const match = data.artists?.[0];
    if (!match) { await reply(env, chatId, "Артист не найден в MusicBrainz. Попробуй другое написание."); return; }
    await env.DB.prepare("INSERT OR IGNORE INTO users(chat_id, first_name) VALUES (?, ?)").bind(chatId, msg.from?.first_name || "").run();
    await env.DB.prepare("INSERT OR IGNORE INTO artists(mbid, name) VALUES (?, ?)").bind(match.id, match.name).run();
    await env.DB.prepare("INSERT OR IGNORE INTO subscriptions(chat_id, artist_mbid) VALUES (?, ?)").bind(chatId, match.id).run();
    await reply(env, chatId, `✅ Подписка оформлена: ${match.name}\nНовые релизы буду присылать в этот чат. Если нашёл не того артиста, используй /unfollow ${match.name}`);
    return;
  }
  await reply(env, chatId, "Команды: /start, /follow Имя, /list, /unfollow Имя");
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true, service: "relizify-music" });
    if (url.pathname === "/" && request.method === "GET") return new Response(miniappHtml, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (url.pathname.startsWith("/api/")) { try { return await miniappApi(request,env,url); } catch(err) { console.error("Mini App API error",String(err));return authError("Request failed",500); } }
    if (url.pathname !== "/telegram" || request.method !== "POST") return new Response("Not found", { status: 404 });
    if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) return new Response("Forbidden", { status: 403 });
    try {
      const update = await request.json();
      // Telegram may retry webhook deliveries. Commands are idempotent via INSERT OR IGNORE.
      await handleUpdate(env, update);
      return json({ ok: true });
    } catch (err) {
      console.error("Webhook error", String(err));
      return json({ error: "Processing failed" }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkReleases(env).then(result => console.log("Release scan", JSON.stringify(result))).catch(err => console.error("Release scan failed", String(err))));
  }
};
