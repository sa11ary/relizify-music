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
    const data=await env.DB.prepare("SELECT a.spotify_id AS mbid,a.name FROM spotify_subscriptions s JOIN spotify_artists a ON a.spotify_id=s.spotify_id WHERE s.chat_id=? ORDER BY a.name").bind(chatId).all();
    return json({artists:data.results||[]});
  }
  if(url.pathname==="/api/search" && request.method==="GET"){
    const q=(url.searchParams.get("q")||"").trim().slice(0,100);
    if(q.length<2)return authError("Enter at least 2 characters",400);
    const data=await spotify(env,"search?type=artist&limit=8&q="+encodeURIComponent(q));
    return json({artists:(data.artists?.items||[]).map(a=>({id:a.id,name:a.name,image_url:a.images?.[0]?.url||null}))});
  }
  if(url.pathname==="/api/subscriptions" && ["POST","DELETE"].includes(request.method)){
    const body=await request.json();
    const mbid=String(body.mbid||"");
    if(!/^[A-Za-z0-9]{22}$/.test(mbid))return authError("Invalid artist ID",400);
    if(request.method==="DELETE"){
      await env.DB.prepare("DELETE FROM spotify_subscriptions WHERE chat_id=? AND spotify_id=?").bind(chatId,mbid).run();
    }else{
      const name=String(body.name||"").trim().slice(0,200);
      if(!name)return authError("Artist name required",400);
      await env.DB.prepare("INSERT OR IGNORE INTO users(chat_id) VALUES (?)").bind(chatId).run();
      await env.DB.prepare("INSERT OR IGNORE INTO spotify_artists(spotify_id,name) VALUES (?,?)").bind(mbid,name).run();
      await env.DB.prepare("INSERT OR IGNORE INTO spotify_subscriptions(chat_id,spotify_id) VALUES (?,?)").bind(chatId,mbid).run();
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
let spotifyCache;
async function spotify(env,path){
 if(!env.SPOTIFY_CLIENT_ID||!env.SPOTIFY_CLIENT_SECRET)throw Error("Spotify credentials not configured");
 if(!spotifyCache||spotifyCache.exp<Date.now()){
  const res=await fetch("https://accounts.spotify.com/api/token",{method:"POST",headers:{"Authorization":"Basic "+btoa(env.SPOTIFY_CLIENT_ID+":"+env.SPOTIFY_CLIENT_SECRET),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});
  if(!res.ok)throw Error("Spotify token HTTP "+res.status);
  const d=await res.json();spotifyCache={token:d.access_token,exp:Date.now()+(d.expires_in-60)*1000};
 }
 const res=await fetch("https://api.spotify.com/v1/"+path,{headers:{Authorization:"Bearer "+spotifyCache.token}});
 if(!res.ok)throw Error("Spotify API HTTP "+res.status);
 return res.json();
}
function safeText(value) {
  return String(value || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
async function sendRelease(env,chatId,artist,album){
 const caption="🎵 <b>Новый релиз!</b>\n\n<b>"+safeText(artist.name)+"</b> — "+safeText(album.name)+"\n💿 "+safeText(album.album_type);
 const keyboard={inline_keyboard:[[{text:"▶ Слушать в Spotify",url:album.external_urls?.spotify||"https://open.spotify.com/album/"+album.id}]]};
 const photo=album.images?.[0]?.url;
 if(photo){try{await telegram(env,"sendPhoto",{chat_id:chatId,photo,caption,parse_mode:"HTML",reply_markup:keyboard});return}catch(e){console.warn("Photo failed",String(e))}}
 await telegram(env,"sendMessage",{chat_id:chatId,text:caption,parse_mode:"HTML",reply_markup:keyboard});
}
async function checkReleases(env){
 if(!isReleaseWindow())return {skipped:"outside release window"};
 const artist=await env.DB.prepare("SELECT a.spotify_id,a.name FROM spotify_artists a WHERE EXISTS(SELECT 1 FROM spotify_subscriptions s WHERE s.spotify_id=a.spotify_id) ORDER BY COALESCE(a.last_checked,'1970-01-01') LIMIT 1").first();
 if(!artist)return {checked:0};
 const data=await spotify(env,"artists/"+artist.spotify_id+"/albums?include_groups=album,single&limit=50");
 const today=kyivDate(),tomorrow=kyivDate(new Date(Date.now()+86400000));
 const releases=(data.items||[]).filter(a=>a.id&&a.release_date_precision==="day"&&a.release_date>=today&&a.release_date<=tomorrow);
 const subs=await env.DB.prepare("SELECT chat_id FROM spotify_subscriptions WHERE spotify_id=?").bind(artist.spotify_id).all();
 let sent=0;
 for(const album of releases)for(const sub of subs.results||[]){
  const old=await env.DB.prepare("SELECT 1 FROM spotify_notifications WHERE chat_id=? AND album_id=?").bind(sub.chat_id,album.id).first();
  if(old)continue;
  try{await sendRelease(env,sub.chat_id,artist,album);await env.DB.prepare("INSERT OR IGNORE INTO spotify_notifications(chat_id,album_id) VALUES(?,?)").bind(sub.chat_id,album.id).run();sent++}
  catch(e){console.error("Notification failed",String(e))}
 }
 await env.DB.prepare("UPDATE spotify_artists SET last_checked=CURRENT_TIMESTAMP WHERE spotify_id=?").bind(artist.spotify_id).run();
 return {checked:1,sent};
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
    const rows = await env.DB.prepare("SELECT a.name FROM spotify_subscriptions s JOIN spotify_artists a ON a.spotify_id = s.spotify_id WHERE s.chat_id = ? ORDER BY a.name").bind(chatId).all();
    await reply(env, chatId, rows.results?.length ? "🎵 Подписки:\n" + rows.results.map(r => "• " + r.name).join("\n") : "Пока нет подписок. Напиши /follow Имя артиста");
    return;
  }
  if (command === "/follow" || command === "/unfollow") {
    const name = input.slice(input.indexOf(" ") + 1).trim();
    if (!input.includes(" ") || !name) { await reply(env, chatId, `Используй: ${command} Имя артиста`); return; }
    if (command === "/unfollow") {
      const row = await env.DB.prepare("SELECT a.spotify_id, a.name FROM spotify_artists a JOIN spotify_subscriptions s ON s.spotify_id = a.spotify_id WHERE s.chat_id = ? AND lower(a.name) = lower(?) LIMIT 1").bind(chatId, name).first();
      if (!row) { await reply(env, chatId, "Не нашёл такую подписку. Проверь /list"); return; }
      await env.DB.prepare("DELETE FROM spotify_subscriptions WHERE chat_id = ? AND spotify_id = ?").bind(chatId, row.spotify_id).run();
      await reply(env, chatId, `Отписался от ${row.name}`); return;
    }
    const data = await spotify(env,"search?type=artist&limit=5&q="+encodeURIComponent(name));
    const match = data.artists?.items?.[0];
    if (!match) { await reply(env, chatId, "Артист не найден в Spotify. Попробуй другое написание."); return; }
    await env.DB.prepare("INSERT OR IGNORE INTO users(chat_id, first_name) VALUES (?, ?)").bind(chatId, msg.from?.first_name || "").run();
    await env.DB.prepare("INSERT OR IGNORE INTO spotify_artists(spotify_id, name) VALUES (?, ?)").bind(match.id, match.name).run();
    await env.DB.prepare("INSERT OR IGNORE INTO spotify_subscriptions(chat_id, spotify_id) VALUES (?, ?)").bind(chatId, match.id).run();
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
