export {MusicBrainzGate} from "./musicbrainz-gate.js";
import miniappHtml from "./miniapp.html";
import {releaseFeed,CURATED_ARTISTS,artistArtwork} from "./releases.js";
import {musicbrainz,searchArtists,CatalogUnavailable} from "./catalog.js";
import {musicBrainzFeed} from "./musicbrainz-feed.js";
const authError=(message,status=401)=>json({error:message},status);
async function telegramUser(request,env){
 const raw=request.headers.get("X-Telegram-Init-Data");
 if(!raw||raw.length>8192||!env.BOT_TOKEN)throw Error("Open Mini App from Telegram");
 const p=new URLSearchParams(raw),hash=p.get("hash"),date=Number(p.get("auth_date"));
 if(!hash||!/^[0-9a-f]{64}$/i.test(hash)||!Number.isFinite(date)||Math.abs(Date.now()/1000-date)>86400)throw Error("Invalid or expired Telegram session");
 const check=[...p.entries()].filter(([k])=>k!=="hash").sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const enc=new TextEncoder(),seed=await crypto.subtle.importKey("raw",enc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const derived=await crypto.subtle.sign("HMAC",seed,enc.encode(env.BOT_TOKEN));
 const key=await crypto.subtle.importKey("raw",derived,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(check)));
 let diff=0;for(let i=0;i<32;i++)diff|=bytes[i]^parseInt(hash.slice(i*2,i*2+2),16);
 if(diff)throw Error("Invalid Telegram signature");
 const user=JSON.parse(p.get("user")||"null");
 if(!user||!Number.isSafeInteger(user.id)||user.id<=0)throw Error("Telegram user missing");
 return String(user.id);
}
async function miniappApi(request,env,url){
 let chatId;try{chatId=await telegramUser(request,env)}catch(e){return authError(e.message)}
 if(url.pathname==="/api/subscriptions"&&request.method==="GET"){
  const r=await env.DB.prepare("SELECT a.mbid,a.name FROM subscriptions s JOIN artists a ON a.mbid=s.artist_mbid WHERE s.chat_id=? ORDER BY a.name").bind(chatId).all();
  return json({artists:r.results||[]});
 }
 if(url.pathname==="/api/releases"&&request.method==="GET"){
  const mode=url.searchParams.get("mode");
  if(mode!=="following"&&mode!=="curated")return authError("Invalid feed mode",400);
  let names,feed;
  if(mode==="following"){
   const r=await env.DB.prepare("SELECT a.mbid,a.name FROM subscriptions s JOIN artists a ON a.mbid=s.artist_mbid WHERE s.chat_id=? ORDER BY a.name LIMIT 6").bind(chatId).all();
   const artists=r.results||[];
   names=artists.map(a=>a.name);
   // Use the user's verified MusicBrainz artist IDs instead of ambiguous
   // string matching. Keep iTunes as a fallback if the catalog is unavailable.
   const mb=await musicBrainzFeed(artists,{env});
   if(artists.length&&["unavailable","partial","empty"].includes(mb.status)){
    const apple=await releaseFeed(names);
    const seen=new Set();
    const combined=[...mb.releases,...apple.releases].filter(item=>{
     const key=[item.artist,item.title,item.date].map(v=>String(v||"").normalize("NFKC").trim().toLocaleLowerCase()).join("|");
     if(seen.has(key))return false;
     seen.add(key);return true;
    }).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,36);
    const bothUnavailable=mb.status==="unavailable"&&apple.status==="unavailable";
    feed={...mb,releases:combined,status:bothUnavailable?"unavailable":mb.failed||apple.failed?"partial":combined.length?"results":"empty",partial:mb.failed>0||apple.failed>0,source:"MusicBrainz + Apple iTunes (independent catalogs; not exhaustive)",appleStatus:apple.status,appleChecked:apple.checked,appleSucceeded:apple.succeeded,appleFailed:apple.failed,appleFailureTypes:apple.failureTypes,musicbrainzFailureTypes:mb.failureTypes};
   }else feed=mb;
  }else{
   names=CURATED_ARTISTS;
   feed=await releaseFeed(names);
   // The six curated artists can genuinely have zero releases in 45 days.
   // Show their last verified catalog entries separately, never label old music new.
   if(feed.status==="empty"){
    const archive=await releaseFeed(names,{windowDays:365});
    if(archive.releases.length){
     feed={...archive,status:"archive",recentWindowDays:45,archiveWindowDays:365,
      source:"Apple iTunes verified catalog (historical fallback; not new releases)"};
    }else if(archive.status==="unavailable"||archive.status==="partial"){
     feed={...archive,status:"partial",recentWindowDays:45,archiveWindowDays:365};
    }
   }
  }
  return new Response(JSON.stringify({...feed,mode,limited:names.length===6}),{headers:{"content-type":"application/json","cache-control":"private, max-age=300"}});
 }
 if(url.pathname==="/api/artist-artwork"&&request.method==="GET"){
  const name=(url.searchParams.get("name")||"").trim().slice(0,100);
  if(name.length<2)return authError("Artist name required",400);
  try{return new Response(JSON.stringify({artwork:await artistArtwork(name)}),{headers:{"content-type":"application/json","cache-control":"private, max-age=3600"}})}
  catch(_){return json({artwork:null})}
 }
 if(url.pathname==="/api/search"&&request.method==="GET"){
  const q=(url.searchParams.get("q")||"").trim();
  if(q.length<2)return authError("Введите минимум 2 символа",400);
  try{return json({artists:await searchArtists(env,q)})}
  catch(e){if(e instanceof CatalogUnavailable)return authError(e.message,503);throw e}
 }
 if(url.pathname==="/api/subscriptions"&&["POST","DELETE"].includes(request.method)){
  const body=await request.json(),mbid=String(body.mbid||"");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mbid))return authError("Invalid MusicBrainz ID",400);
  if(request.method==="DELETE")await env.DB.prepare("DELETE FROM subscriptions WHERE chat_id=? AND artist_mbid=?").bind(chatId,mbid).run();
  else{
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
  const data = await musicbrainz(`release-group?artist=${encodeURIComponent(artist.mbid)}&type=album|single|ep&limit=100&fmt=json`,{cacheSeconds:120,env});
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
    let matches;
    try { matches = await searchArtists(env,name); } catch(err) { if(err instanceof CatalogUnavailable){await reply(env,chatId,err.message);return}throw err }
    const exact = matches.filter(a=>String(a.name).normalize("NFKC").trim().toLocaleLowerCase()===name.normalize("NFKC").trim().toLocaleLowerCase());
    if(exact.length>1){await reply(env,chatId,"Найдено несколько исполнителей с таким именем. Открой Mini App и выбери нужного по описанию.");return;}
    const match = exact[0];
    if (!match) { await reply(env, chatId, "Не удалось однозначно определить исполнителя. Попробуй точное имя или выбери результат в Mini App."); return; }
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
    if (env.TEST_MODE === "true" && url.pathname === "/telegram") return json({error:"webhook disabled in test mode"},403);
    if (url.pathname === "/" && request.method === "GET") return new Response(miniappHtml,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
    if (url.pathname.startsWith("/api/")) {try{return await miniappApi(request,env,url)}catch(err){console.error("Mini App API",String(err));return authError("Сервис временно недоступен",500)}}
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
    if (env.TEST_MODE === "true") return;
    ctx.waitUntil(checkReleases(env).then(result => console.log("Release scan", JSON.stringify(result))).catch(err => console.error("Release scan failed", String(err))));
  }
};
