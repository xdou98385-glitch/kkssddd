import { readFileSync } from "node:fs";
import { Hono, type Context } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import * as db from "./db.ts";
import { authEnabled, login, logout, requireLogin } from "./auth.ts";
import { buildHistory, buildSystem, DEFAULT_WINDOW, maybeSummarize, rebuildSummary, stripToolMarks, WINDOW_PRESETS } from "./context.ts";
import { isImageName, readImage, saveImage } from "./uploads.ts";
import { DEFAULT_SYSTEM } from "./persona.ts";
import { wereadStatus } from "./weread.ts";
import { CATS, addMemory, deleteMemory, listMemories, memoryMedia, memosEnabled, memosStatus, updateMemory } from "./memos.ts";
import { publicKey, rememberOrigin, sendPush } from "./push.ts";
import { checkDeviceToken, checkRawToken, deviceEnabled, recordEvent } from "./device.ts";
import { getProactive, heartbeat, startScheduler, updateProactive } from "./proactive.ts";
import { getListen, startListenScheduler, updateListen } from "./listen.ts";
import { startSchedulerTick } from "./scheduler.ts";
import { latestBackupPath, listBackups, runBackup, startBackups } from "./backup.ts";
import * as gm from "./gomoku.ts";
import { currentOrNew, generate, place, publicState, saveGame, type Difficulty } from "./sudoku.ts";
import { startPodcast } from "./podcast.ts";
import { PER_DAY_OPTIONS, getBrowseCfg, setBrowseCfg, startBrowse } from "./browse.ts";
import { getDreamCfg, setDreamCfg, startDream } from "./dream.ts";
import { emailLetter, getLetterCfg, setLetterCfg, startLetter } from "./letter.ts";
import { CallError, MAX_CALL_MIN, callEnabled, callTurn, transcribe } from "./call.ts";
import { xhsQrcode, xhsStatus } from "./xhs.ts";
import { recordShare } from "./share.ts";
import { douyinProbe, douyinStatus, runPending } from "./douyin.ts";
import { musicStatus } from "./music.ts";
import { weatherStatus } from "./weather.ts";
import { calendarStatus } from "./calendar.ts";
import { mailEnabled, mailStatus } from "./mail.ts";
import { xStatus } from "./twitter.ts";
import { biliStatus } from "./bilibili.ts";
import { startTaobao, taobaoStatus } from "./taobao.ts";
import { gate } from "./lock.ts";
import { walletAdd } from "./expense.ts";
import { usedToday as searchesToday, webSearchLimit, webSearchSwitch } from "./websearch.ts";
import { ConfigError, GROUPS, canReveal, cfg, describeGroups, notifyConfigChanged, setCfg } from "./config.ts";
import { TtsError, elevenQuota, podcastVoice, speechText, synthesize, synthesizeLong, ttsEnabled, voiceStatus } from "./tts.ts";
import { DEFAULT_MODEL, MODELS, describeError, findModel, streamChat } from "./claude.ts";

const app = new Hono();

// 访问日志：只记方法、路径（不含问号后面的参数，因为设备口令可能在那里）和状态码，不记请求头和内容
app.use("*", async (c, next) => {
  const p = c.req.path;
  const track = p.startsWith("/api/") || p === "/login";
  const t0 = Date.now();
  await next();
  if (track) console.log(`${c.req.method} ${p} ${c.res.status} ${Date.now() - t0}ms`);
});

app.use("*", secureHeaders());
// 每次都让浏览器回来问一遍服务器，保证登录检查不被缓存绕过
app.use("*", async (c, next) => {
  await next();
  if (/^\/(hero\.png|icon-)/.test(c.req.path)) c.header("Cache-Control", "public, max-age=604800");
  else if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-cache");
});

// 设了 APP_PASSWORD 就要先登录（放公网必须设）
app.get("/login", (c) => c.html(readFileSync("public/login.html", "utf8")));
app.post("/login", login);
app.use("*", requireLogin);
app.post("/logout", logout);
app.get("/api/session", (c) => c.json({ auth: authEnabled }));

// 前端依赖直接从 node_modules 提供，省掉构建步骤
app.get("/vendor/marked.js", serveStatic({ path: "node_modules/marked/lib/marked.umd.js" }));
app.get("/vendor/purify.js", serveStatic({ path: "node_modules/dompurify/dist/purify.min.js" }));

// ---- 数独 ----
app.get("/api/game/sudoku", (c) => c.json(publicState(currentOrNew())));

app.post("/api/game/sudoku/new", async (c) => {
  const { difficulty } = await c.req.json<{ difficulty?: string }>().catch(() => ({ difficulty: undefined }));
  if (difficulty !== "easy" && difficulty !== "medium" && difficulty !== "hard")
    return c.json({ error: "difficulty must be easy / medium / hard" }, 400);
  const g = generate(difficulty as Difficulty);
  saveGame(g);
  return c.json(publicState(g));
});

app.post("/api/game/sudoku/move", async (c) => {
  const { index, value } = await c.req.json<{ index?: number; value?: number }>();
  const g = currentOrNew();
  const err = place(g, Number(index), Number(value), "p");
  if (err) return c.json({ error: err }, 400);
  saveGame(g);
  return c.json(publicState(g));
});

// ---- 五子棋（程序下白棋，不调用 Claude）----
app.get("/api/game/gomoku", (c) => c.json(gm.publicState(gm.load())));
app.post("/api/game/gomoku/new", async (c) => {
  const b = await c.req.json<{ level?: string; first?: string }>().catch(() => ({} as { level?: string; first?: string }));
  return c.json(gm.publicState(gm.newGame(String(b.level ?? "normal"), String(b.first ?? "me"))));
});
app.post("/api/game/gomoku/move", async (c) => {
  const { index } = await c.req.json<{ index?: number }>();
  const err = gm.play(Number(index));
  return err ? c.json({ error: err }, 400) : c.json(gm.publicState(gm.load()));
});
app.post("/api/game/gomoku/undo", (c) => {
  const err = gm.undo();
  return err ? c.json({ error: err }, 400) : c.json(gm.publicState(gm.load()));
});

// ---- 通知与主动消息 ----
app.get("/api/push/key", (c) => c.json({ key: publicKey() }));

app.post("/api/push/subscribe", async (c) => {
  const { subscription, tz } = await c.req.json<{ subscription?: { endpoint?: string; keys?: unknown }; tz?: string }>();
  if (!subscription?.endpoint?.startsWith("https://") || !subscription.keys) return c.json({ error: "订阅信息不对" }, 400);
  db.savePushSub({ endpoint: subscription.endpoint, ...subscription });
  rememberOrigin(c.req.header("x-forwarded-host") ?? c.req.header("host"));
  if (tz) updateProactive({ tz });
  return c.json({ ok: true });
});

app.post("/api/push/unsubscribe", async (c) => {
  const { endpoint } = await c.req.json<{ endpoint?: string }>();
  if (endpoint) db.removePushSub(endpoint);
  return c.json({ ok: true });
});

app.post("/api/push/test", async (c) => c.json(await sendPush({ title: "Claude", body: "通知已经通了。", url: "/" })));

app.get("/api/proactive", (c) => c.json({ ...getProactive(), subscriptions: db.listPushSubs().length }));

// 备份：状态 / 立即备份 / 下载最新一份
app.post("/api/summary/rebuild", async (c) => {
  try { return c.json({ chars: await rebuildSummary(thread().id) }); } catch (err) { return c.json({ error: (err as Error).message }, 500); }
});
app.get("/api/backup", (c) => c.json({ backups: listBackups() }));
app.post("/api/backup", (c) => {
  try { return c.json({ name: runBackup(true), backups: listBackups() }); } catch (err) { return c.json({ error: (err as Error).message }, 500); }
});
app.get("/api/backup/download", (c) => {
  const p = latestBackupPath();
  if (!p) return c.json({ error: "还没有备份" }, 404);
  const name = p.split("/").pop()!;
  return new Response(readFileSync(p), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${name}"` } });
});

app.get("/api/listen", (c) => c.json(getListen()));
app.put("/api/listen", async (c) => {
  const r = updateListen(await c.req.json());
  return typeof r === "string" ? c.json({ error: r }, 400) : c.json(r);
});

app.put("/api/proactive", async (c) => {
  const r = updateProactive(await c.req.json());
  return typeof r === "string" ? c.json({ error: r }, 400) : c.json(r);
});

// 设置页上的「现在试一条」：跳过所有限制，让 Claude 马上写一条
app.post("/api/proactive/run", async (c) => c.json(await heartbeat({ force: true })));

// ---- 设备事件：快捷指令用 DEVICE_TOKEN 上报（不走登录 cookie）----
// POST：口令可以放在 Authorization 请求头里，也可以放在网址的 token 参数里；kind/app/detail 同理，请求体里的优先
// 分享入口：快捷指令把抖音/小红书的分享内容 POST 到这里。口令同设备事件。
// 请求体可以是 JSON {text, url}，也可以直接是一段纯文字（快捷指令里最省事）。
app.post("/api/share", async (c) => {
  const q = c.req.query();
  if (!checkDeviceToken(c.req.header("authorization")) && !checkRawToken(q.token)) return c.json({ error: "unauthorized" }, 401);
  const type = c.req.header("content-type") ?? "";
  let input: { text?: string; url?: string } = {};
  if (type.includes("json")) {
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === "object") input = body as { text?: string; url?: string };
  } else {
    input = { text: await c.req.text().catch(() => "") };
  }
  if (q.url && !input.url) input.url = q.url;
  try {
    const r = await recordShare(input);
    return c.json({ ok: true, ...r });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.post("/api/events", async (c) => {
  const q = c.req.query();
  if (!checkDeviceToken(c.req.header("authorization")) && !checkRawToken(q.token)) return c.json({ error: "unauthorized" }, 401);
  const body = await c.req.json().catch(() => null);
  const err = recordEvent({ kind: q.kind, app: q.app, detail: q.detail, ...(body && typeof body === "object" ? body : {}) });
  return err ? c.json({ error: err }, 400) : c.json({ ok: true });
});

// 更简单的 GET 版本，给快捷指令用：口令放在网址的 token 参数里，不用设请求头和请求体。
// 例：/api/events?token=口令&kind=app_open&app=微信读书
app.get("/api/events", (c) => {
  if (!checkRawToken(c.req.query("token"))) return c.json({ error: "unauthorized" }, 401);
  const err = recordEvent({ kind: c.req.query("kind"), app: c.req.query("app"), detail: c.req.query("detail") });
  return err ? c.json({ error: err }, 400) : c.json({ ok: true });
});

// 应用锁：快捷指令「打开 App」时来问一声。口令同设备事件；回 {"block":1,"message":"…"} 或 {"block":0}
app.get("/api/gate", (c) => {
  if (!checkRawToken(c.req.query("token"))) return c.json({ error: "unauthorized" }, 401);
  return c.json(gate(c.req.query("app") ?? ""));
});

// Apple Pay「交易」自动化：刷一次卡就把金额和商家报上来（口令同设备事件）。例：/api/expense?token=口令&amount=¥480&merchant=星巴克
app.get("/api/expense", (c) => {
  if (!checkRawToken(c.req.query("token"))) return c.json({ error: "unauthorized" }, 401);
  try { return c.json({ ok: true, message: walletAdd(c.req.query("amount") ?? "", c.req.query("merchant") ?? "", c.req.query("note") ?? "") }); } catch (err) { return c.json({ error: (err as Error).message }, 400); }
});

// 快捷指令里「交易 → 金额」有时不是纯数字：可能是 "¥1,230"、数字、带币种的小对象，字段名大小写也可能不一样，这里都认
function pickAmount(b: Record<string, unknown>, q: string): string {
  for (const k of ["amount", "Amount", "AMOUNT", "金额", "value", "price", "total"]) {
    let v: unknown = b[k];
    if (v && typeof v === "object") { const o = v as Record<string, unknown>; v = o.value ?? o.amount ?? o.Amount ?? o.formatted ?? o.description ?? o.text ?? JSON.stringify(o); }
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v);
  }
  return q;
}

// 同一个接收口的 POST 版：快捷指令里用「获取 URL 内容」→ 方法 POST → 请求正文选 JSON，填 amount / merchant 两个字段，不用担心商家名里的日文和空格要不要编码
app.post("/api/expense", async (c) => {
  if (!checkDeviceToken(c.req.header("authorization")) && !checkRawToken(c.req.query("token"))) return c.json({ error: "unauthorized" }, 401);
  let b: Record<string, unknown> = {};
  const ct = c.req.header("content-type") ?? "";
  let raw = "";
  try {
    raw = await c.req.text();
    b = ct.includes("json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  } catch { /* 空正文或格式不对就当没有，下面会报「没认出金额」并把收到的原文写进日志 */ }
  const merchant = String(b.merchant ?? b.Merchant ?? b["商家"] ?? c.req.query("merchant") ?? "");
  const amount = pickAmount(b, c.req.query("amount") ?? "");
  // 金额是空的：多半是手动点了自动化（没有真实交易），或者这张卡（比如交通卡）的交易里不带金额。不报错，只记一次「刷了卡」，晚上它会问她大概花了多少
  if (amount.trim() === "" && raw.trim() !== "") {
    db.addEvent("card_tap", null, merchant || null);
    return c.json({ ok: true, message: "这次没带金额，只记下了一次刷卡；晚上它会问你花了多少" });
  }
  try { return c.json({ ok: true, message: walletAdd(amount, merchant, String(b.note ?? "")) }); } catch (err) {
    // 口令在网址里，不会出现在这里；正文只有金额和商家，可以记
    console.log(`expense: 记不进去：${(err as Error).message}；正文类型 ${ct || "（没有）"}；收到的正文 ${JSON.stringify(raw.slice(0, 300))}`);
    return c.json({ error: (err as Error).message, hint: "没从请求里找到金额，看服务器日志里 expense: 那一行" }, 400);
  }
});

app.get("/api/device/status", (c) => {
  const last = db.latestEvent();
  return c.json({ enabled: deviceEnabled, last: last ?? null });
});

app.get("/api/memory/status", async (c) => c.json(await memosStatus()));
// 记忆页：直接读写 Memos
const memErr = (c: Context, err: unknown) => c.json({ error: (err as Error).message }, 400);
app.get("/api/memories", async (c) => {
  if (!memosEnabled) return c.json({ enabled: false, items: [] });
  try { return c.json({ enabled: true, items: await listMemories(), cats: CATS }); } catch (err) { return memErr(c, err); }
});
app.get("/api/memories/media", async (c) => {
  try {
    const r = await memoryMedia(c.req.query("p") ?? "");
    if (!r) return c.json({ error: "读不到这张图" }, 404);
    return new Response(r.body, { headers: { "Content-Type": r.type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch { return c.json({ error: "读不到这张图" }, 404); }
});
app.post("/api/memories", async (c) => {
  try { const b = await c.req.json(); await addMemory(String(b.content ?? ""), String(b.cat ?? "")); return c.json({ ok: true }); } catch (err) { return memErr(c, err); }
});
app.put("/api/memories/:id", async (c) => {
  try {
    const b = await c.req.json();
    await updateMemory(c.req.param("id"), { content: typeof b.content === "string" ? b.content : undefined, cat: typeof b.cat === "string" ? b.cat : undefined, core: typeof b.core === "boolean" ? b.core : undefined });
    return c.json({ ok: true });
  } catch (err) { return memErr(c, err); }
});
app.delete("/api/memories/:id", async (c) => {
  try { await deleteMemory(c.req.param("id")); return c.json({ ok: true }); } catch (err) { return memErr(c, err); }
});
app.get("/api/weread/status", async (c) => c.json(await wereadStatus()));

app.get("/api/models", (c) => c.json({ models: MODELS, default: DEFAULT_MODEL }));

const persona = () => db.getSetting("system_prompt") || DEFAULT_SYSTEM;

const windowPreset = () => {
  const p = db.getSetting("window_preset");
  return p in WINDOW_PRESETS ? p : DEFAULT_WINDOW;
};

app.get("/api/settings", (c) => c.json({ system_prompt: persona(), window_preset: windowPreset() }));
app.put("/api/settings", async (c) => {
  const body = await c.req.json<{ system_prompt?: string; window_preset?: string; since?: string }>();
  db.setSetting("system_prompt", String(body.system_prompt ?? ""));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(body.since ?? ""))) db.setSetting("since", body.since!);
  if (body.window_preset && body.window_preset in WINDOW_PRESETS) db.setSetting("window_preset", body.window_preset);
  return c.json({ ok: true });
});

// ---- 唯一的一条对话 ----
const thread = () => db.mainConversation(DEFAULT_MODEL);

app.get("/api/thread", (c) => {
  const conv = thread();
  const before = Number(c.req.query("before")) || null;
  const limit = Math.min(Number(c.req.query("limit")) || 40, 100);
  return c.json({
    conversation: { id: conv.id, model: conv.model },
    tts: ttsEnabled,
    call: callEnabled(),
    memory: memosEnabled,
    letter: true,
    since: db.getSetting("since") || "2026-09-28",
    ...db.messagePage(conv.id, before, limit),
  });
});

app.patch("/api/thread", async (c) => {
  const { model } = await c.req.json<{ model?: string }>();
  if (!model || !findModel(model)) return c.json({ error: "unknown model" }, 400);
  db.setModel(thread().id, model);
  return c.json({ ok: true });
});

// 界面上清空重来（数据库里旧记录还在，Memos 里的记忆不受影响）
app.post("/api/thread/reset", (c) => {
  db.createConversation(thread().model);
  return c.json({ ok: true });
});

// ---- 图片 ----
app.post("/api/upload", bodyLimit({ maxSize: 10 * 1024 * 1024, onError: (c) => c.json({ error: "图片太大" }, 413) }), async (c) => {
  const name = saveImage(Buffer.from(await c.req.arrayBuffer()));
  if (!name) return c.json({ error: "只支持 jpg / png / webp / gif" }, 400);
  return c.json({ id: name });
});

app.get("/uploads/:name", (c) => {
  const img = readImage(c.req.param("name"));
  if (!img) return c.notFound();
  return c.body(new Uint8Array(img.data), 200, {
    "Content-Type": img.mediaType,
    "Cache-Control": "private, max-age=31536000, immutable",
  });
});

// 生成回复并用 SSE 流式返回（发送消息和重新生成共用）
function replyStream(c: Context, conv: db.Conversation, restoreOnFail?: ReturnType<typeof db.takeMessage>) {
  const model = findModel(conv.model) ?? MODELS[0];
  return streamSSE(c, async (sse) => {
    const abort = new AbortController();
    sse.onAbort(() => abort.abort());
    let text = "";
    let toolsUsed: string[] = [];
    try {
      // 摘要是后台更新的，这里重新读一次最新的
      const fresh = db.getConversation(conv.id)!;
      const result = await streamChat({
        model,
        system: await buildSystem(fresh),
        messages: buildHistory(fresh),
        signal: abort.signal,
        onText: (delta) => void sse.writeSSE({ event: "text", data: JSON.stringify(delta) }),
        onTool: (label, name) => {
          void sse.writeSSE({ event: "tool", data: JSON.stringify(label) });
          // 游戏状态可能被 Claude 改了，通知前端刷新棋盘
          if (name.startsWith("sudoku_")) void sse.writeSSE({ event: "game", data: "{}" });
        },
      });
      text = result.text;
      toolsUsed = result.toolsUsed;
      if (result.stopReason === "refusal")
        await sse.writeSSE({ event: "error", data: JSON.stringify("这条被安全策略拒绝了") });
      else if (result.stopReason === "max_tokens")
        await sse.writeSSE({ event: "error", data: JSON.stringify("回复被长度上限截断了") });
    } catch (err) {
      console.error(err);
      await sse.writeSSE({ event: "error", data: JSON.stringify(describeError(err)) });
    }
    // 去掉模型自己写的「系统记录」（防伪造），真实的工具调用由代码另外记下
    text = stripToolMarks(text);
    let id: number | null = null;
    if (text) id = db.addMessage(conv.id, "assistant", text, [], null, toolsUsed);
    else if (restoreOnFail) db.restoreMessage(restoreOnFail); // 重新生成失败：把原来那条放回去
    await sse.writeSSE({ event: "done", data: JSON.stringify({ id }) });
    void maybeSummarize(conv.id);
  });
}

// 发送一条消息，回复用 SSE 流式返回
app.post("/api/thread/chat", async (c) => {
  const conv = thread();
  const body = await c.req.json<{ content?: string; images?: string[]; tz?: string }>();
  // 浏览器上报的时区：用来给她的每条消息标上本地时间
  if (body.tz && body.tz !== db.getSetting("tz")) {
    try { new Intl.DateTimeFormat("en", { timeZone: body.tz }); db.setSetting("tz", body.tz); } catch { /* 时区不对就忽略 */ }
  }
  const userText = String(body.content ?? "").trim();
  const images = (body.images ?? []).filter((n) => isImageName(n) && readImage(n)).slice(0, 4);
  if (!userText && !images.length) return c.json({ error: "empty message" }, 400);

  db.addMessage(conv.id, "user", userText, images);
  return replyStream(c, conv);
});

// 重新生成最后一条回复：删掉它，用同样的历史再答一次
app.post("/api/thread/regenerate", (c) => {
  const conv = thread();
  const id = db.regenerableTail(conv.id);
  if (id === null) return c.json({ error: "这条不能重新生成" }, 400);
  return replyStream(c, conv, db.takeMessage(id));
});

app.get("/api/podcasts", async (c) => c.json({ episodes: db.listEpisodes(40).map(({ en: _en, ...e }) => e), quota: await elevenQuota() }));

// ---- 信箱（每月一封信）----
app.get("/api/letters", (c) => c.json({ letters: db.listLetters(60), config: getLetterCfg(), mail: mailEnabled }));
app.put("/api/letters/config", async (c) => { const b = await c.req.json(); return c.json({ config: setLetterCfg({ enabled: b.enabled, email: b.email }) }); });
app.post("/api/letters/write", (c) => { const r = startLetter(); return "error" in r ? c.json(r, 409) : c.json(r); });
app.post("/api/letters/:id/email", async (c) => { await emailLetter(Number(c.req.param("id"))); const l = db.getLetter(Number(c.req.param("id"))); return c.json({ ok: Boolean(l?.emailed_at), error: l?.email_error ?? null }); });

// ---- 它自己上网 ----
app.get("/api/browses", (c) => c.json({ browses: db.listBrowses(60), config: getBrowseCfg(), limit: getBrowseCfg().perDay, options: PER_DAY_OPTIONS, searchOn: webSearchSwitch() }));
app.put("/api/browses/config", async (c) => { const b = await c.req.json(); return c.json({ config: setBrowseCfg({ enabled: b.enabled, perDay: b.perDay, when: b.when, social: b.social }) }); });
app.post("/api/browses/run", (c) => { const r = startBrowse(false); return "error" in r ? c.json(r, 409) : c.json(r); });

// ---- 梦 ----
app.get("/api/dreams", (c) => c.json({ dreams: db.listDreams(60), config: getDreamCfg() }));
app.put("/api/dreams/config", async (c) => { const b = await c.req.json(); return c.json({ config: setDreamCfg({ enabled: b.enabled, freq: b.freq }) }); });
app.post("/api/dreams/write", (c) => { const r = startDream(); return "error" in r ? c.json(r, 409) : c.json(r); });

// ---- 待她确认的操作（比如 Claude 起草的抖音私信）----
app.get("/api/actions", (c) => c.json({ actions: db.listPending().map((a) => ({ id: a.id, summary: a.summary })) }));
app.post("/api/actions/:id/confirm", async (c) => {
  try {
    return c.json({ ok: true, message: await runPending(Number(c.req.param("id"))) });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});
app.post("/api/actions/:id/discard", (c) => {
  db.setPendingStatus(Number(c.req.param("id")), "discarded");
  return c.json({ ok: true });
});

// ---- 设置页的「连接」：填 API key、地址，保存并测试 ----
app.get("/api/connections", (c) => c.json({ groups: describeGroups() }));

app.put("/api/connections", async (c) => {
  const body = await c.req.json<{ values?: Record<string, string | null> }>().catch(() => ({}) as { values?: Record<string, string | null> });
  try {
    for (const [name, v] of Object.entries(body.values ?? {})) setCfg(name, v);
  } catch (err) {
    return c.json({ error: err instanceof ConfigError ? err.message : "保存失败" }, 400);
  }
  notifyConfigChanged();
  return c.json({ ok: true });
});

// 只有标了 reveal 的项（设备口令）能读出来
app.get("/api/connections/reveal/:name", (c) => {
  const name = c.req.param("name");
  return canReveal(name) ? c.json({ value: cfg(name) }) : c.json({ error: "这一项不能查看" }, 403);
});

app.post("/api/connections/:group/test", async (c) => {
  const id = c.req.param("group");
  if (!GROUPS.some((g) => g.id === id)) return c.json({ error: "未知的连接" }, 404);
  if (id === "memos") return c.json(await memosStatus());
  if (id === "weread") return c.json(await wereadStatus());
  if (id === "voice") return c.json(await voiceStatus());
  if (id === "xhs") return c.json(await xhsStatus());
  if (id === "music") return c.json(await musicStatus());
  if (id === "weather") return c.json(await weatherStatus());
  if (id === "calendar") return c.json(await calendarStatus());
  if (id === "mail") return c.json(await mailStatus());
  if (id === "x") return c.json(await xStatus());
  if (id === "bilibili") return c.json(await biliStatus());
  if (id === "taobao") return c.json(await taobaoStatus());
  if (id === "search") return c.json(webSearchSwitch() ? { enabled: true, ok: true, detail: `已开启。今天已搜 ${searchesToday()}/${webSearchLimit()} 次。要真正搜到，还得在 Anthropic Console 里允许 Web search。` } : { enabled: false });
  if (id === "douyin") return c.json(c.req.query("deep") === "1" ? await douyinProbe() : await douyinStatus());
  const last = db.latestEvent();
  return c.json({ enabled: deviceEnabled, ok: deviceEnabled, detail: last ? `最近一条事件：${new Date(last.at).toLocaleString("zh-CN")}` : "口令已设置，还没收到过事件" });
});

// 小红书登录二维码：用小红书 app 扫一下
app.get("/api/connections/xhs/qrcode", async (c) => {
  try { return c.json(await xhsQrcode(c.req.query("force") === "1")); } catch (err) { return c.json({ error: (err as Error).message }, 502); }
});

// 通话：一轮 = 上传她说的一段录音（或 X-Call-Start 表示刚接通）→ 识别 → Claude 回 → 返回文字，音频走 /api/tts/:id
app.post("/api/call/turn", bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "录音太大" }, 413) }), async (c) => {
  if (!callEnabled()) return c.json({ error: "还没配置语音" }, 400);
  try {
    if (c.req.header("x-call-start")) return c.json({ maxMinutes: MAX_CALL_MIN, ...(await callTurn({ hello: true })) });
    const audio = Buffer.from(await c.req.arrayBuffer());
    if (audio.length < 800) return c.json({ heard: "" });
    const heard = await transcribe(audio, c.req.header("content-type") ?? "", Number(c.req.header("x-duration-ms")) || 0);
    if (heard.replace(/[\s.,!?，。！？…]/g, "").length < 2) return c.json({ heard: "" }); // 噪音或没说清，让前端接着听
    return c.json(await callTurn({ text: heard }));
  } catch (err) {
    if (!(err instanceof CallError)) console.error("call:", err);
    return c.json({ error: err instanceof CallError ? err.message : "通话出错了" }, err instanceof CallError ? 429 : 502);
  }
});

// 微播客，返回消息 id，前端再去朗读
app.post("/api/podcast", async (c) => {
  if (!ttsEnabled) return c.json({ error: "还没配置语音" }, 400);
  const body = await c.req.json<{ topic?: string }>().catch(() => ({}) as { topic?: string });
  // 先看账户里真实的额度够不够，别做到一半没钱配音
  const q = await elevenQuota(true);
  const need = /flash|turbo/.test(podcastVoice.model) ? 1800 : 3500;
  if (q && q.left < need) return c.json({ error: `ElevenLabs 账户本月只剩 ${q.left} 额度，一期大约要 ${need}。等额度重置或升级套餐。` }, 402);
  const r = startPodcast(String(body.topic ?? ""));
  return "error" in r ? c.json(r, 409) : c.json(r);
});

// 一期节目的音频（支持 Range）。正常情况下配音早就做完了，这里是缓存命中
app.get("/api/podcast/:id/audio", async (c) => {
  const ep = db.getEpisode(Number(c.req.param("id")));
  if (!ep || ep.status !== "ready" || !ep.en) return c.json({ error: "这期还没做好" }, 404);
  try {
    return sendAudio(c, await synthesizeLong(ep.en, podcastVoice));
  } catch (err) {
    if (!(err instanceof TtsError)) console.error("podcast audio:", err);
    return c.json({ error: err instanceof TtsError ? err.message : "语音生成失败" }, 502);
  }
});

// 回一段 mp3，支持 Range（iPhone 的 <audio> 要求）
function sendAudio(c: Context, audio: Buffer) {
  const size = audio.length;
  const headers = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=31536000" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return c.body(null, 416, { "Content-Range": `bytes */${size}` });
    return c.body(new Uint8Array(audio.subarray(start, end + 1)), 206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) });
  }
  return c.body(new Uint8Array(audio), 200, { ...headers, "Content-Length": String(size) });
}

// 把一条助手消息念出来。用 GET + 支持 Range，iPhone 的 <audio> 才肯播
app.get("/api/tts/:id", async (c) => {
  if (!ttsEnabled) return c.json({ error: "还没配置语音" }, 404);
  const content = db.assistantText(Number(c.req.param("id")));
  let audio: Buffer;
  try {
    const text = content ? await speechText(content) : "";
    if (!text) return c.json({ error: "这条没有可念的内容" }, 400);
    audio = await synthesize(text);
  } catch (err) {
    if (!(err instanceof TtsError)) console.error("tts:", err);
    return c.json({ error: err instanceof TtsError ? err.message : "语音生成失败" }, err instanceof TtsError ? 429 : 502);
  }
  return sendAudio(c, audio);
});

// 首页：给 css/js 的地址带上「这次部署」的版本号，更新后浏览器（尤其 Safari）一定会重新取，不会留着旧样式
const BUILD = String(Date.now());
app.get("/", (c) => {
  const html = readFileSync("public/index.html", "utf8").replace(/(href|src)="\/(style\.css|app\.js|theme\.js)"/g, `$1="/$2?v=${BUILD}"`);
  c.header("Cache-Control", "no-store");
  return c.html(html);
});
app.use("*", serveStatic({ root: "public" }));

const port = Number(process.env.PORT ?? 3000);
const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "0.0.0.0" }, async () => {
  console.log(`listening on http://localhost:${port}`);
  startScheduler();
  startListenScheduler();
  startSchedulerTick();
  startBackups();
  startTaobao();
  console.log(`device events: ${deviceEnabled ? "ON" : "OFF (DEVICE_TOKEN not set)"}`);
  console.log(`tts: ${ttsEnabled ? "ON (ElevenLabs)" : "OFF (ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID not set)"}`);
  const s = await memosStatus();
  console.log(
    !s.enabled
      ? "memory: OFF (MEMOS_URL / MEMOS_TOKEN not set in the container)"
      : s.ok
        ? "memory: ON (Memos reachable)"
        : `memory: ERROR (${s.error})`,
  );
  const w = await wereadStatus();
  console.log(
    !w.enabled
      ? "weread: OFF (WEREAD_API_KEY not set in the container)"
      : w.ok
        ? "weread: ON (gateway reachable)"
        : `weread: ERROR (${w.error})`,
  );
});

// 收到格式不对的请求时（比如请求头里有非法字符），Node 会直接断开连接；记一笔，排查"连接中断"时有用
server.on("clientError", (err: NodeJS.ErrnoException) => console.error(`clientError: ${err.code ?? err.message}`));
