const $ = (id) => document.getElementById(id);
const els = {
  messages: $("messages"), input: $("input"), form: $("composer"), send: $("send"),
  file: $("file"), attachments: $("attachments"),
  settings: $("settings"), systemPrompt: $("system-prompt"), model: $("model"),
};

const MAX_IMAGES = 4;
const state = { busy: false, abort: null, hasMore: false, firstId: null, lastDay: null, loadingMore: false, pending: [], stick: true, lastId: null, tts: false, call: false, memory: false, letter: false };

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { location.href = "/login"; throw new Error("unauthorized"); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}

const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(text, { breaks: true }));

const pad = (n) => String(n).padStart(2, "0");
const fmtTime = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; };

function bubble(role, text, images = [], ts = null) {
  const wrap = document.createElement("div");
  wrap.className = "msg " + role;
  const b = document.createElement("div");
  b.className = "bubble" + (role === "user" ? " bubble-user" : "");
  if (images.length) {
    const pics = document.createElement("div");
    pics.className = "pics";
    for (const name of images) {
      const img = document.createElement("img");
      img.src = "/uploads/" + name;
      img.loading = "lazy";
      img.alt = "";
      img.onload = () => { if (state.stick) els.messages.scrollTop = els.messages.scrollHeight; };
      img.onclick = () => openLightbox(img.src);
      pics.append(img);
    }
    b.append(pics);
  }
  if (role === "assistant") b.insertAdjacentHTML("beforeend", renderMarkdown(text));
  else if (text) b.append(document.createTextNode(text));
  wrap.append(b);
  if (ts) setTime(wrap, ts);
  return { wrap, b };
}

function setTime(wrap, ts) {
  wrap.querySelector(".time")?.remove();
  const t = document.createElement("div");
  t.className = "time";
  t.textContent = fmtTime(ts);
  wrap.append(t);
}

function toolNote(label) {
  const n = document.createElement("div");
  n.className = "tool";
  n.textContent = label;
  return n;
}

// 历史里只存了工具名，没存当次的参数，所以刷新后用通用小字
const TOOL_LABELS = {
  search_memories: "翻了记忆",
  save_memory: "记了一笔",
  sudoku_view: "看了眼棋盘",
  sudoku_hint: "想了个提示",
  sudoku_place: "落了子",
  weread: "查了微信读书",
  device_activity: "看了眼她手机最近在干嘛",
  get_time: "看了眼时间",
  dy_feed: "刷了眼抖音推荐",
  dy_search: "搜了抖音",
  dy_work: "点开了一条抖音",
  dy_likes: "翻了翻她点赞过的抖音",
  dy_comments: "翻了翻抖音评论区",
  dy_people: "看了她抖音的关注/粉丝",
  dy_collects: "翻了翻她的抖音收藏夹",
  dy_notices: "看了她的抖音通知",
  dy_dm_listen: "听了听抖音私信",
  x_feed: "刷了眼 X 时间线",
  x_search: "搜了 X",
  x_tweet: "点开了一条推文",
  x_user: "看了一个 X 用户的主页",
  x_bookmarks: "翻了她的 X 书签",
  calendar_upcoming: "看了眼她的日程",
  mail_list: "翻了翻她的邮箱",
  mail_read: "读了一封邮件",
  weather: "查了天气",
  where_am_i: "看了眼她大概在哪",
  music_now: "看了眼她在听什么",
  music_recent: "翻了翻她最近听的歌",
  music_top: "看了她常听的歌",
  web_search: "联网搜了一下",
  shop_calc: "算了一下购物账",
  expense_add: "记了一笔账",
  expense_update: "改了一笔账",
  expense_delete: "删了一笔账",
  expense_list: "翻了账本",
  expense_summary: "看了花销汇总",
  budget_set: "设了月预算",
  expense_nudge_set: "设了记账提醒",
  date_add: "记下了一个日子",
  date_list: "看了日期簿",
  date_remove: "删了一个日子",
  wish_add: "记进了购物清单",
  wish_list: "看了购物清单",
  wish_update: "更新了购物清单",
  wish_budget: "记下了购物预算",
  study_mode_config: "设置了学习模式",
  study_mode_start: "开始了学习时间",
  study_mode_end: "提前结束了学习",
  study_mode_status: "看了学习模式",
  study_stats: "看了学习记录",
  app_lock_auto_config: "设置了自己能锁哪些 app",
  app_lock_self: "自己给 app 上了锁",
  app_lock_set: "给 app 加了一道锁",
  app_lock_list: "看了应用锁",
  app_lock_remove: "删了一条应用锁",
  app_lock_unlock: "临时放行了一个 app",
  schedule_reminder: "记下了一个提醒",
  schedule_checkin: "给自己约了个时间找她",
  list_scheduled: "看了待发的提醒",
  cancel_scheduled: "取消了一条提醒",
  dy_like: "给一条抖音点了赞",
  dy_collect: "收藏了一条抖音",
  dy_dm_draft: "起草了一条抖音私信，等她确认",
  dy_comment_draft: "起草了一条抖音评论，等她确认",
  xhs_search: "搜了小红书",
  xhs_feed: "刷了眼小红书推荐",
  xhs_note: "点开了一条小红书笔记",
  xhs_me: "看了眼她的小红书主页",
};

function dayDivider(key) {
  const d = document.createElement("div");
  d.className = "day";
  d.dataset.day = key;
  d.textContent = key;
  return d;
}

function openLightbox(src) {
  const box = document.createElement("div");
  box.id = "lightbox";
  box.innerHTML = `<img src="${src}">`;
  box.onclick = () => box.remove();
  document.body.append(box);
}

function scrollDown(force) {
  const m = els.messages;
  if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 120) m.scrollTop = m.scrollHeight;
}

// ---- 加载历史 ----
function renderBatch(msgs) {
  const nodes = [];
  let day = null;
  for (const m of msgs) {
    const k = dayKey(m.created_at);
    if (k !== day) { nodes.push(dayDivider(k)); day = k; }
    if (m.role === "assistant") for (const t of m.tools || []) nodes.push(toolNote(TOOL_LABELS[t] || (t.startsWith("tb_") ? "用淘宝客户端操作了一下" : t)));
    const b = bubble(m.role, m.content, m.images, m.created_at);
    if (m.kind) b.wrap.dataset.kind = m.kind;
    if (m.role === "assistant") { b.wrap.dataset.id = m.id; addSpeak(b.wrap); }
    nodes.push(b.wrap);
  }
  return { nodes, lastDay: day };
}

function showEmpty() {
  els.messages.innerHTML = '<div class="empty"><img class="hero" src="/hero.png" alt=""><span>想聊点什么？</span></div>';
  state.firstId = null;
  state.lastDay = null;
}

async function loadThread() {
  els.messages.innerHTML = '<div class="skeleton" aria-hidden="true"><i></i><i></i><i></i></div>';
  let data;
  try {
    data = await api("/thread?limit=40");
  } catch (err) {
    if (err.message === "unauthorized") return;
    els.messages.innerHTML = '<div class="fail"><span>连不上服务器</span><button type="button">重试</button></div>';
    els.messages.querySelector("button").onclick = loadThread;
    return;
  }
  state.tts = Boolean(data.tts);
  $("tab-radio").hidden = !state.tts;
  $("tab-call").hidden = !data.call;
  state.call = Boolean(data.call);
  state.memory = Boolean(data.memory);
  $("tab-memory").hidden = !state.memory;
  state.letter = Boolean(data.letter);
  $("tab-letters").hidden = !state.letter;
  showSince(data.since);
  if (location.hash === "#radio") setPage("radio");
  if (location.hash === "#memory") setPage("memory");
  if (location.hash === "#letters") setPage("letters");
  if (location.hash === "#dreams") setPage("dreams");
  if (location.hash === "#browse") setPage("browse");
  els.model.value = data.conversation.model;
  state.hasMore = data.hasMore;
  if (!data.messages.length) return showEmpty();
  const { nodes, lastDay } = renderBatch(data.messages);
  els.messages.replaceChildren(...nodes);
  state.firstId = data.messages[0].id;
  state.lastId = data.messages.at(-1).id;
  state.lastDay = lastDay;
  scrollDown(true);
  if (!state.busy) markRegen();
}

async function loadEarlier() {
  if (state.loadingMore || !state.hasMore || state.firstId == null) return;
  state.loadingMore = true;
  try {
    const data = await api(`/thread?limit=40&before=${state.firstId}`);
    const m = els.messages;
    const prevHeight = m.scrollHeight;
    state.hasMore = data.hasMore;
    const { nodes, lastDay } = renderBatch(data.messages);
    const first = m.querySelector(".day");
    if (first && first.dataset.day === lastDay && first === m.firstElementChild) first.remove();
    m.prepend(...nodes);
    if (data.messages.length) state.firstId = data.messages[0].id;
    m.scrollTop += m.scrollHeight - prevHeight; // 保持当前位置不跳
  } finally {
    state.loadingMore = false;
  }
}
els.messages.addEventListener("scroll", () => {
  const m = els.messages;
  state.stick = m.scrollHeight - m.scrollTop - m.clientHeight < 120; // 在底部附近时，图片加载完要补滚
  if (m.scrollTop < 80) loadEarlier();
});

// ---- 图片：压缩到长边 1568px 的 JPEG 再上传，省流量也省 token ----
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("这张图读不出来"));
      i.src = url;
    });
    const scale = Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // 透明 PNG 铺白底
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addImages(files) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    if (state.pending.length >= MAX_IMAGES) { alert(`一条消息最多 ${MAX_IMAGES} 张图`); break; }
    const item = { id: null, preview: URL.createObjectURL(file) };
    state.pending.push(item);
    renderChips();
    try {
      const blob = await shrink(file);
      const res = await fetch("/api/upload", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      if (res.status === 401) return (location.href = "/login");
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "上传失败");
      item.id = (await res.json()).id;
    } catch (err) {
      alert(err.message);
      state.pending = state.pending.filter((p) => p !== item);
    }
    renderChips();
  }
}

function renderChips() {
  els.attachments.replaceChildren(
    ...state.pending.map((p) => {
      const chip = document.createElement("div");
      chip.className = "chip" + (p.id ? "" : " loading");
      const img = document.createElement("img");
      img.src = p.preview;
      const x = document.createElement("button");
      x.type = "button"; x.setAttribute("aria-label", "移除");
      x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.onclick = () => { state.pending = state.pending.filter((q) => q !== p); renderChips(); };
      chip.append(img, x);
      return chip;
    }),
  );
}

$("attach").onclick = () => els.file.click();
els.file.addEventListener("change", () => { addImages([...els.file.files]); els.file.value = ""; });
els.input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); addImages(files); }
});

// ---- 发送 ----
async function send(text, images) {
  els.messages.querySelector(".empty")?.remove();
  const sentAt = Date.now();
  if (state.lastDay !== dayKey(sentAt)) {
    els.messages.append(dayDivider(dayKey(sentAt)));
    state.lastDay = dayKey(sentAt);
  }
  const mine = bubble("user", text, images, sentAt);
  mine.wrap.classList.add("enter");
  els.messages.append(mine.wrap);
  await runReply("/api/thread/chat", { content: text, images, tz: timeZone() });
}

// 流式接收一条回复（发送和重新生成共用）
async function runReply(url, payload) {
  clearRegen();
  els.messages.querySelector(".empty")?.remove();
  if (game.open) $("game-say").textContent = "";
  const reply = bubble("assistant", "");
  reply.wrap.classList.add("enter");
  reply.b.classList.add("cursor");
  els.messages.append(reply.wrap);
  scrollDown(true);

  setBusy(true);
  let acc = "";
  let failed = "";
  let doneId = null;
  state.abort = new AbortController();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: state.abort.signal,
    });
    if (res.status === 401) { location.href = "/login"; return; }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    await readSSE(res.body, (event, data) => {
      if (event === "text") {
        acc += data;
        reply.b.innerHTML = renderMarkdown(acc);
        if (game.open) $("game-say").innerHTML = renderMarkdown(acc);
        scrollDown();
      } else if (event === "tool") {
        reply.wrap.before(toolNote(data));
        scrollDown();
      } else if (event === "game") {
        if (game.open) gameLoad();
      } else if (event === "done") doneId = data?.id ?? null;
      else if (event === "error") failed = data;
    });
  } catch (err) {
    if (err.name !== "AbortError") failed = err.message;
  } finally {
    reply.b.classList.remove("cursor");
    if (acc) {
      setTime(reply.wrap, Date.now());
      if (doneId) { reply.wrap.dataset.id = doneId; addSpeak(reply.wrap); }
    } else reply.wrap.remove();
    if (failed) {
      const e = bubble("assistant", "");
      e.b.classList.add("err");
      e.b.textContent = failed;
      els.messages.append(e.wrap);
      scrollDown();
    }
    setBusy(false);
    loadPending();
    if (game.open) gameLoad();
    // 这是第一条消息：重新加载一次，拿到数据库里的 id 才能往前翻页
    if (!failed) await syncIds();
    markRegen();
  }
  return failed;
}

// ---- 朗读 ----
const SPEAK_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const STOP_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
let speaking = null; // { btn, audio }

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}

function stopSpeaking() {
  if (!speaking) return;
  const { btn, audio } = speaking;
  speaking = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  btn.classList.remove("on", "loading");
  btn.innerHTML = SPEAK_ICON;
  deckSet("—", 0, 0);
}

// 点一下播放，再点停止。必须在点击里同步 play()，iPhone 才不会拦；音频由浏览器自己请求
function toggleSpeak(btn, id, meta) {
  const was = speaking?.btn === btn;
  stopSpeaking();
  if (was) return;
  const url = meta?.url ?? "/api/tts/" + id;
  const audio = new Audio(url);
  speaking = { btn, audio };
  btn.classList.add("on", "loading");
  const title = meta?.title ?? "";
  audio.addEventListener("playing", () => { btn.classList.remove("loading"); btn.innerHTML = STOP_ICON; deckSet(title, audio.currentTime, audio.duration); });
  audio.addEventListener("timeupdate", () => { if (speaking?.audio === audio) deckSet(title, audio.currentTime, audio.duration); });
  audio.addEventListener("ended", () => { if (speaking?.audio === audio) stopSpeaking(); });
  audio.addEventListener("error", async () => {
    if (speaking?.audio !== audio) return;
    stopSpeaking();
    const r = await fetch(url).catch(() => null);
    toast((await r?.json().catch(() => null))?.error || "语音播放失败");
  });
  audio.play().catch((e) => {
    if (speaking?.audio !== audio) return;
    stopSpeaking();
    if (e?.name === "NotAllowedError") toast("点一下就能听");
  });
}

function addSpeak(wrap) {
  if (!state.tts || !wrap.dataset.id || wrap.querySelector(".speak")) return;
  const time = wrap.querySelector(".time");
  if (!time) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "speak";
  btn.title = btn.ariaLabel = "朗读";
  btn.innerHTML = SPEAK_ICON;
  btn.onclick = () => toggleSpeak(btn, wrap.dataset.id, { title: "对话 · " + firstLine(wrap.querySelector(".bubble")?.textContent ?? "") });
  time.append(btn);
}

// ---- 重新生成最后一条回复 ----
function clearRegen() {
  els.messages.querySelectorAll(".regen").forEach((b) => b.remove());
}

// 只有最后一条是「正常的助手回复」时才给按钮；主动消息、报错气泡都不给
function markRegen() {
  clearRegen();
  const last = els.messages.lastElementChild;
  if (!last?.classList.contains("msg") || !last.classList.contains("assistant") || ["proactive", "podcast", "call", "listen", "remind"].includes(last.dataset.kind)) return;
  if (last.querySelector(".bubble.err")) return;
  let prev = last.previousElementSibling;
  while (prev?.classList.contains("tool")) prev = prev.previousElementSibling;
  if (!prev?.classList.contains("user")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "regen";
  btn.title = btn.ariaLabel = "重新生成";
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  btn.onclick = regenerate;
  (last.querySelector(".time") ?? last).append(btn);
}

async function regenerate() {
  if (state.busy) return;
  const last = els.messages.lastElementChild;
  if (!last?.classList.contains("msg")) return;
  // 连同它上面的工具小字一起去掉
  while (last.previousElementSibling?.classList.contains("tool")) last.previousElementSibling.remove();
  last.remove();
  const failed = await runReply("/api/thread/regenerate", {});
  if (failed) {
    // 失败了：服务器已把原来那条放回去，重新加载出来，再把报错放在下面
    await refreshThread(true);
    const e = bubble("assistant", "");
    e.b.classList.add("err");
    e.b.textContent = failed;
    els.messages.append(e.wrap);
    scrollDown();
  }
}

async function readSSE(stream, onEvent) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message", data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) onEvent(event, JSON.parse(data));
    }
  }
}

function setBusy(busy) {
  state.busy = busy;
  els.send.classList.toggle("busy", busy);
  els.send.setAttribute("aria-label", busy ? "停止" : "发送");
}

function autosize() {
  els.input.style.height = "auto";
  els.input.style.height = els.input.scrollHeight + "px";
}

els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.busy) return state.abort?.abort();
  if (state.pending.some((p) => !p.id)) return; // 图片还在上传
  const text = els.input.value.trim();
  const images = state.pending.map((p) => p.id);
  if (!text && !images.length) return;
  els.input.value = "";
  state.pending = [];
  renderChips();
  autosize();
  send(text, images);
});
// 电脑上 Enter 发送、Shift+Enter 换行；手机上 Enter 换行
els.input.addEventListener("keydown", (e) => {
  const desktop = matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (desktop && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    els.form.requestSubmit();
  }
});
els.input.addEventListener("input", autosize);

// ---- 设置 ----
function setTab(name) {
  els.settings.dataset.tab = name;
  for (const b of document.querySelectorAll("#set-tabs button")) b.setAttribute("aria-current", String(b.dataset.tab === name));
}
$("set-tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (b) setTab(b.dataset.tab);
});

$("settings-btn").onclick = async () => {
  setTab("chat");
  const st = await api("/settings");
  els.systemPrompt.value = st.system_prompt;
  $("window-preset").value = st.window_preset;
  showMemoryStatus("检查记忆连接…", false);
  loadProactiveUI();
  loadListenUI();
  loadBackupUI();
  loadConnections();
  els.settings.showModal();
  try {
    const s = await api("/memory/status");
    if (!s.enabled) showMemoryStatus("记忆：未配置（服务器没读到 MEMOS_URL / MEMOS_TOKEN）", true);
    else if (s.ok) showMemoryStatus("记忆：已连接 Memos", false);
    else showMemoryStatus("记忆：连不上 Memos。" + s.error, true);
  } catch {
    showMemoryStatus("", false);
  }
  try {
    const w = await api("/weread/status");
    if (!w.enabled) showMemoryStatus("读书：未配置（服务器没读到 WEREAD_API_KEY）", true, "weread-status");
    else if (w.ok) showMemoryStatus("读书：已连接微信读书" + (w.detail ? "（" + w.detail + "）" : ""), false, "weread-status");
    else showMemoryStatus("读书：连不上微信读书。" + w.error, true, "weread-status");
  } catch {
    showMemoryStatus("", false, "weread-status");
  }
};
function showMemoryStatus(text, bad, id = "memory-status") {
  if (!$(id)) return; // 这几行已经并进「连接」区了
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("bad", bad);
}
els.settings.addEventListener("close", async () => {
  if (els.settings.returnValue === "save") {
    await api("/settings", { method: "PUT", body: { system_prompt: els.systemPrompt.value, window_preset: $("window-preset").value } });
    await api("/thread", { method: "PATCH", body: { model: els.model.value } });
    localStorage.setItem("model", els.model.value);
    try {
      await api("/listen", { method: "PUT", body: { enabled: $("listen-on").checked, maxPerHour: Number($("listen-max").value) } });
      listenOn = $("listen-on").checked;
    } catch (err) {
      alert("陪听设置没保存上：" + err.message);
    }
    try {
      await api("/proactive", {
        method: "PUT",
        body: { enabled: $("pro-on").checked, quietStart: $("pro-qs").value, quietEnd: $("pro-qe").value, maxPerDay: Number($("pro-max").value), tz: timeZone() },
      });
    } catch (err) {
      alert("主动消息设置没保存上：" + err.message);
    }
  }
  els.settings.returnValue = "";
});

// ---- 备份 ----
async function loadBackupUI() {
  try {
    const { backups } = await api("/backup");
    const l = backups[0];
    setStatus("backup-status", l ? `最近一份：${new Date(l.at).toLocaleString("zh-CN")}（${(l.size / 1048576).toFixed(1)} MB），共 ${backups.length} 份` : "还没有备份，点「立即备份」。");
    $("backup-dl").hidden = !l;
  } catch { setStatus("backup-status", "读取备份状态失败", true); }
}
$("backup-run").onclick = async () => {
  $("backup-run").disabled = true;
  setStatus("backup-status", "备份中…");
  try { await api("/backup", { method: "POST" }); await loadBackupUI(); } catch (err) { setStatus("backup-status", "备份失败：" + err.message, true); }
  $("backup-run").disabled = false;
};

$("summary-rebuild").onclick = async () => {
  $("summary-rebuild").disabled = true;
  setStatus("summary-status", "整理中，大概要十几秒…");
  try { const r = await api("/summary/rebuild", { method: "POST" }); setStatus("summary-status", `整理好了，新摘要 ${r.chars} 字。`); } catch (err) { setStatus("summary-status", "没整理成：" + err.message, true); }
  $("summary-rebuild").disabled = false;
};

// ---- 陪听 ----
let listenOn = false;
async function loadListenUI() {
  try {
    const s = await api("/listen");
    $("listen-on").checked = s.enabled;
    $("listen-max").value = String(s.maxPerHour);
    listenOn = s.enabled;
  } catch { /* 读不到就保持关 */ }
}
loadListenUI();
// 陪听开着、页面也开着时，隔一会儿看看有没有它插的话
setInterval(() => { if (listenOn && document.visibilityState === "visible") refreshThread(); }, 20_000);

// ---- 通知与主动消息 ----
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function setStatus(id, text, bad = false) {
  if (!$(id)) return;
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("bad", bad);
}

function keyToBytes(b64) {
  const raw = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function pushState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  return reg && (await reg.pushManager.getSubscription()) ? "on" : "off";
}

/** 服务器那边登记了几台设备；查不到返回 null */
async function serverSubCount() {
  try { return (await api("/proactive")).subscriptions; } catch { return null; }
}

async function refreshPushStatus() {
  const s = await pushState();
  // 本机有订阅，不代表服务器还认：服务器清掉失效订阅后，这里要说清楚
  if (s === "on" && (await serverSubCount()) === 0) {
    setStatus("push-status", "通知：本机有订阅，但服务器没有记录（可能已失效）。点「开启本机通知」重新登记。", true);
    return;
  }
  const text = {
    unsupported: "通知：这里还不能收推送。iPhone 需要先「添加到主屏幕」，再从主屏幕上的图标打开。",
    denied: "通知：权限被拒绝了，去 系统设置 → 通知 里打开。",
    on: "通知：本机已开启",
    off: "通知：本机还没开启",
  }[s];
  setStatus("push-status", text, s === "unsupported" || s === "denied");
}

async function enablePush() {
  if ((await pushState()) === "unsupported") return refreshPushStatus();
  try {
    if ((await Notification.requestPermission()) !== "granted") return refreshPushStatus();
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const { key } = await api("/push/key");
    let sub = await reg.pushManager.getSubscription();
    // 本机有订阅但服务器已经没有记录：旧订阅多半已失效，丢掉换一个新的
    if (sub && (await serverSubCount()) === 0) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });
    await api("/push/subscribe", { method: "POST", body: { subscription: sub.toJSON(), tz: timeZone() } });
    setStatus("push-status", "通知：本机已开启，并已在服务器登记。可以点「测试通知」了。");
  } catch (err) {
    setStatus("push-status", "开启通知失败：" + err.message, true);
  }
}

async function loadProactiveUI() {
  try {
    const p = await api("/proactive");
    $("pro-on").checked = p.enabled;
    $("pro-qs").value = p.quietStart;
    $("pro-qe").value = p.quietEnd;
    $("pro-max").value = String(p.maxPerDay);
  } catch { /* 读不到就保持默认 */ }
  refreshPushStatus();
  try {
    const d = await api("/device/status");
    if (!d.enabled) setStatus("device-status", "设备：未配置（服务器没读到 DEVICE_TOKEN）", true);
    else if (!d.last) setStatus("device-status", "设备：已配置，还没收到事件");
    else {
      const min = Math.round((Date.now() - d.last.at) / 60000);
      const ago = min < 90 ? `${min} 分钟前` : `${Math.round(min / 60)} 小时前`;
      setStatus("device-status", `设备：最近一条是 ${ago}（${d.last.kind}${d.last.app ? " " + d.last.app : ""}）`);
    }
  } catch { setStatus("device-status", ""); }
}

$("push-enable").onclick = enablePush;
$("push-test").onclick = async () => {
  try {
    const r = await api("/push/test", { method: "POST" });
    if (r.sent) setStatus("push-status", `测试通知已发出（${r.sent} 台设备）。手机上没弹的话，检查睡眠专注模式和系统通知设置。`);
    else if (r.errors?.length) setStatus("push-status", "推送没成功：" + r.errors.join("；"), true);
    else setStatus("push-status", "服务器没有已开启通知的设备，先点「开启本机通知」", true);
  } catch (err) { setStatus("push-status", "发送失败：" + err.message, true); }
};
$("pro-run").onclick = async () => {
  const btn = $("pro-run");
  btn.disabled = true;
  setStatus("push-status", "让它想想要说什么…");
  try {
    const r = await api("/proactive/run", { method: "POST" });
    if (r.status === "sent") {
      if (r.pushed) setStatus("push-status", "已发出，手机上应该很快弹通知。");
      else if (r.pushErrors?.length) setStatus("push-status", "已写进聊天，但推送没成功：" + r.pushErrors.join("；"), true);
      else setStatus("push-status", "已写进聊天，但服务器没有已开启通知的设备，所以没推送。点「开启本机通知」登记。", true);
      await refreshThread(true);
    } else setStatus("push-status", "这次没发：" + r.reason, true);
  } catch (err) { setStatus("push-status", "失败：" + err.message, true); }
  btn.disabled = false;
};

// ---- 设置：连接（API key、地址）----
const connMsg = {}; // 每组最近一次保存/测试的结果，重新渲染后还要显示
async function loadConnections() {
  const box = $("conn-list");
  let groups;
  try { groups = (await api("/connections")).groups; } catch { box.textContent = "读取失败"; return; }
  const byId = new Map(groups.map((g) => [g.id, g]));
  const used = new Set();
  const nodes = [];
  for (const [cat, ids] of CONN_CATS) {
    const gs = ids.map((id) => byId.get(id)).filter(Boolean);
    if (!gs.length) continue;
    const h = document.createElement("div");
    h.className = "conn-cat";
    h.textContent = cat;
    nodes.push(h, ...gs.map((g) => (used.add(g.id), connItem(g))));
  }
  const rest = groups.filter((g) => !used.has(g.id)); // 以后新加的连接没归类时放这里，不会丢
  if (rest.length) {
    const h = document.createElement("div");
    h.className = "conn-cat";
    h.textContent = "其他";
    nodes.push(h, ...rest.map(connItem));
  }
  box.replaceChildren(...nodes);
}

// 连接按用途分组；每一项默认折叠，只露出名字和「已填写/未填」
const CONN_CATS = [
  ["记忆与读书", ["memos", "weread"]],
  ["手机与生活", ["device", "weather", "calendar", "mail", "music"]],
  ["声音", ["voice"]],
  ["联网与购物", ["search", "taobao"]],
  ["社交账号（有风险，建议用小号）", ["xhs", "douyin", "x"]],
  ["公开内容（不用登录）", ["bilibili"]],
];
const openConn = new Set(); // 重新渲染后保持展开的那几项
function connItem(g) {
  const d = document.createElement("details");
  d.className = "conn-item";
  d.open = openConn.has(g.id);
  d.addEventListener("toggle", () => (d.open ? openConn.add(g.id) : openConn.delete(g.id)));
  const sum = document.createElement("summary");
  const name = document.createElement("span");
  name.textContent = g.title;
  const on = g.fields.some((f) => f.set);
  const st = document.createElement("span");
  st.className = "conn-state" + (on ? " on" : "");
  st.textContent = on ? "已填写" : "未填";
  sum.append(name, st);
  d.append(sum, connGroup(g));
  return d;
}

function connGroup(g) {
  const wrap = document.createElement("div");
  wrap.className = "conn";
  const hint = document.createElement("small");
  hint.textContent = g.hint;
  wrap.append(hint);

  const inputs = {};
  for (const f of g.fields) {
    const row = document.createElement("label");
    row.className = "conn-row";
    const name = document.createElement("span");
    name.textContent = f.label;
    const input = document.createElement("input");
    input.type = f.secret ? "password" : "text";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    if (f.secret) input.placeholder = f.set ? `已设置（${f.source === "env" ? "来自 .env" : "来自这里"}），留空不改` : "还没设置";
    else { input.value = f.value || ""; input.placeholder = f.placeholder || ""; }
    inputs[f.name] = { input, f };
    row.append(name, input);
    wrap.append(row);
    if (f.generate) {
      const gen = document.createElement("button");
      gen.type = "button";
      gen.textContent = "随机生成";
      gen.onclick = () => { input.type = "text"; input.value = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join(""); };
      wrap.append(gen);
    }
    if (f.reveal && f.set) {
      const view = document.createElement("button");
      view.type = "button";
      view.textContent = "查看";
      view.onclick = async () => {
        try { const r = await api("/connections/reveal/" + f.name); input.type = "text"; input.value = r.value; } catch (err) { toast(err.message); }
      };
      wrap.append(view);
    }
  }
  if (g.qrcode) {
    const qr = document.createElement("button");
    qr.type = "button";
    qr.textContent = "登录二维码";
    const img = document.createElement("img");
    img.className = "conn-qr";
    img.hidden = true;
    const tip = document.createElement("p");
    tip.className = "memory-status";
    let timer = null;
    const stop = () => { clearInterval(timer); timer = null; };
    // 二维码要在电脑上显示，用手机里的小红书 app「扫一扫」；手机自己扫自己屏幕的话，截图再从相册扫。
    qr.onclick = async () => {
      if (qr.disabled) return;
      stop();
      qr.disabled = true;
      img.hidden = true;
      tip.classList.remove("bad");
      tip.textContent = "生成中，要开浏览器，可能要十几秒到半分钟。别重复点，重复点会把前一张作废。";
      try {
        const r = await api("/connections/xhs/qrcode");
        if (r.loggedIn) { tip.textContent = "已经登录了，不用扫码。"; qr.disabled = false; return; }
        img.src = r.img;
        img.hidden = false;
        let left = r.expiresIn;
        const show = () => { tip.textContent = `用小红书 app 扫一扫，约 ${left} 秒内有效。扫完后点下面的「保存并测试」，要等十几秒，只点一次。`; };
        show();
        timer = setInterval(() => {
          left -= 1;
          if (left <= 0) { stop(); img.hidden = true; tip.textContent = "二维码过期了。需要的话再点一次「登录二维码」。"; tip.classList.add("bad"); qr.disabled = false; return; }
          show();
        }, 1000);
        qr.disabled = false; // 仍然可以点；点了会重新要一张（要新一张的时候才点）
      } catch (err) {
        tip.textContent = "没拿到二维码：" + err.message;
        tip.classList.add("bad");
        qr.disabled = false;
      }
    };
    wrap.append(qr, img, tip);
  }
  const status = document.createElement("p");
  status.className = "memory-status";
  if (connMsg[g.id]) { status.textContent = connMsg[g.id].text; status.classList.toggle("bad", connMsg[g.id].bad); }
  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "保存并测试";
  save.onclick = async () => {
    const values = {};
    for (const { input, f } of Object.values(inputs)) {
      const v = input.value.trim();
      if (f.secret ? v !== "" : v !== (f.value || "")) values[f.name] = v; // 密钥留空 = 不改；普通项改了才传
    }
    save.disabled = true;
    status.className = "memory-status";
    status.textContent = "保存中…";
    try {
      if (Object.keys(values).length) await api("/connections", { method: "PUT", body: { values } });
      status.textContent = "测试中…";
      const r = await api(`/connections/${g.id}/test`, { method: "POST" });
      const bad = Boolean(r.enabled && !r.ok);
      status.textContent = !r.enabled ? "还没填完整。" : r.ok ? "连接正常。" + (r.detail ? " " + r.detail : "") : "没成功：" + r.error;
      status.classList.toggle("bad", bad);
      connMsg[g.id] = { text: status.textContent, bad };
      if (r.enabled && r.ok) { await loadConnections(); }
      refreshFlags();
    } catch (err) { status.textContent = "失败：" + err.message; status.classList.add("bad"); }
    save.disabled = false;
  };
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "清除";
  clear.title = "清掉这里填的值，退回服务器 .env 里的";
  clear.onclick = async () => {
    if (!confirm(`清除「${g.title}」在这里填的值？（.env 里的不受影响）`)) return;
    await api("/connections", { method: "PUT", body: { values: Object.fromEntries(g.fields.map((f) => [f.name, null])) } });
    delete connMsg[g.id];
    await loadConnections();
    refreshFlags();
  };
  const actions = document.createElement("div");
  actions.className = "push-actions";
  actions.append(save, clear);
  if (g.probe) {
    // 体检：把每个功能各试一遍，要花一两分钟，也会算几次操作
    const probe = document.createElement("button");
    probe.type = "button";
    probe.textContent = "体检（试读一遍）";
    probe.onclick = async () => {
      probe.disabled = true;
      status.classList.remove("bad");
      status.style.whiteSpace = "pre-line";
      status.textContent = "试读中，推荐流、搜索、点赞列表各试一次，大概要半分钟到一分钟…";
      try {
        const r = await api(`/connections/${g.id}/test?deep=1`, { method: "POST" });
        status.textContent = r.detail || r.error || "没有结果";
        status.classList.toggle("bad", !r.ok);
        connMsg[g.id] = { text: status.textContent, bad: !r.ok };
      } catch (err) { status.textContent = "失败：" + err.message; status.classList.add("bad"); }
      probe.disabled = false;
    };
    actions.append(probe);
  }
  wrap.append(actions, status);
  return wrap;
}

// 连接改了以后，语音相关的标签页要跟着出现或消失
async function refreshFlags() {
  const d = await api("/thread?limit=1").catch(() => null);
  if (!d) return;
  state.tts = Boolean(d.tts);
  state.call = Boolean(d.call);
  $("tab-radio").hidden = !state.tts;
  $("tab-call").hidden = !state.call;
  state.memory = Boolean(d.memory);
  $("tab-memory").hidden = !state.memory;
  state.letter = Boolean(d.letter);
  $("tab-letters").hidden = !state.letter;
  showSince(d.since);
}

// ---- 电台页 ----
const TICKS = 28;
$("deck-bar").innerHTML = "<i></i>".repeat(TICKS);
const mmss = (t) => (Number.isFinite(t) ? `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "--:--");

function deckSet(title, cur, total) {
  $("deck-title").textContent = title;
  $("deck-time").textContent = title === "—" ? "--:--" : `${mmss(cur)} / ${mmss(total)}`;
  const lit = total > 0 ? Math.floor((cur / total) * TICKS) : 0;
  $("deck-bar").querySelectorAll("i").forEach((el, i) => el.classList.toggle("on", i < lit));
}

const plain = (t) => t.replace(/[*_`#>~\[\]]/g, "").replace(/\s+/g, " ").trim();
const firstLine = (t) => { const s = plain(t); const m = s.match(/^.{6,34}?[。！？.!?…]/); return m ? m[0] : s.slice(0, 30); };

let epTimer = null;
let epWant = null; // 刚点了「来一期」的那一期：做好后自动播
const epLabel = { writing: "写稿中…", voicing: "配音中…" };

async function loadEpisodes() {
  const list = $("episodes");
  let eps;
  let q = null;
  try { const d = await api("/podcasts"); eps = d.episodes; q = d.quota; } catch { return; }
  $("pod-quota").textContent = q ? `ElevenLabs 额度：本月还剩 ${q.left.toLocaleString()} / ${q.limit.toLocaleString()}（一期约 3000 多）` : "";
  const open = new Set([...list.querySelectorAll(".ep.open")].map((li) => li.dataset.id)); // 刷新时保持展开状态
  list.replaceChildren(...eps.map((e, i) => episodeRow(e, eps.length - i, open.has(String(e.id)))));
  if (!eps.length) list.innerHTML = '<li class="ep-empty">还没有。点「来一期」。</li>';

  const pending = eps.some((e) => e.status === "writing" || e.status === "voicing");
  if (pending && !epTimer) epTimer = setInterval(() => document.body.dataset.page === "radio" ? loadEpisodes() : null, 3000);
  if (!pending && epTimer) { clearInterval(epTimer); epTimer = null; }
  const ready = epWant && eps.find((e) => e.id === epWant && e.status === "ready");
  if (ready) {
    epWant = null;
    setStatus("pod-status", "");
    list.querySelector(`.ep[data-id="${ready.id}"] .ep-play`)?.click(); // 尽量直接播；iPhone 拦了会提示点一下
  }
  const failed = epWant && eps.find((e) => e.id === epWant && e.status === "failed");
  if (failed) { epWant = null; setStatus("pod-status", "这期没做成：" + (failed.error || "未知原因"), true); }
}

function episodeRow(e, no, open) {
  const li = document.createElement("li");
  li.className = "ep" + (open ? " open" : "");
  li.dataset.id = e.id;
  const d = new Date(e.created_at);
  const when = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const num = String(no).padStart(2, "0");
  const ready = e.status === "ready";
  const head = document.createElement("div");
  head.className = "ep-head";
  head.innerHTML = `<span class="ep-no">${num}</span><div class="ep-body"><div class="ep-title"></div><div class="ep-meta"></div></div>`;
  head.querySelector(".ep-title").textContent = e.title || epLabel[e.status] || "没做成";
  head.querySelector(".ep-meta").textContent = e.status === "failed" ? e.error || "" : ready ? `${when}${e.title_en ? " · " + e.title_en : ""}` : `${when} · ${epLabel[e.status] ?? ""}`;
  li.classList.toggle("pending", !ready && e.status !== "failed");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ep-play";
  btn.ariaLabel = "播放";
  btn.innerHTML = SPEAK_ICON;
  btn.disabled = !ready;
  btn.onclick = (ev) => { ev.stopPropagation(); toggleSpeak(btn, e.id, { url: `/api/podcast/${e.id}/audio`, title: `${num} ${e.title_en || e.title}` }); };
  head.append(btn);
  li.append(head);
  if (e.zh) {
    const text = document.createElement("div");
    text.className = "ep-text";
    for (const para of e.zh.split(/\n{2,}/)) { const p = document.createElement("p"); p.textContent = para.trim(); text.append(p); }
    li.append(text);
    head.onclick = () => li.classList.toggle("open"); // 点一下展开/收起文字
  }
  return li;
}

$("pod-run").onclick = async () => {
  const btn = $("pod-run");
  btn.disabled = true;
  setStatus("pod-status", "开始了。写稿加配音大概要一两分钟，可以先去干别的，做好会出现在下面。");
  try {
    const r = await api("/podcast", { method: "POST", body: { topic: $("pod-topic").value.trim() } });
    epWant = r.id;
    $("pod-topic").value = "";
    await loadEpisodes();
  } catch (err) { setStatus("pod-status", "失败：" + err.message, true); }
  btn.disabled = false;
};

// 回到页面时，如果有新消息（比如它主动发的）就刷新
async function syncIds() {
  const d = await api("/thread?limit=40").catch(() => null);
  if (!d) return;
  state.lastId = d.messages.at(-1)?.id ?? null;
  if (state.firstId == null) { state.hasMore = d.hasMore; state.firstId = d.messages[0]?.id ?? null; }
}
async function refreshThread(force = false) {
  if (state.busy) return;
  const d = await api("/thread?limit=40").catch(() => null);
  if (!d || !d.messages.length) return;
  state.tts = Boolean(d.tts);
  if (!force && d.messages.at(-1).id === state.lastId) return;
  const { nodes, lastDay } = renderBatch(d.messages);
  els.messages.replaceChildren(...nodes);
  state.firstId = d.messages[0].id;
  state.lastId = d.messages.at(-1).id;
  state.hasMore = d.hasMore;
  state.lastDay = lastDay;
  scrollDown(true);
  if (!state.busy) markRegen();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshThread();
});
// 已经授权过的话，启动时更新一下 Service Worker
if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
$("reset").onclick = async () => {
  if (state.busy) return;
  if (!confirm("清空聊天界面重新开始？\n记忆（Memos）不受影响，聊天记录在数据库里仍然保留。")) return;
  await api("/thread/reset", { method: "POST" });
  els.settings.close("cancel");
  await loadThread();
};
$("logout").onclick = async () => {
  await fetch("/logout", { method: "POST" });
  location.href = "/login";
};

// ---- 数独 ----
const game = { open: false, kind: "sudoku", state: null, sel: -1, cells: [], gm: null, gmBusy: false };
const boardEl = $("board");

function buildBoard() {
  for (let i = 0; i < 81; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "gridcell");
    b.dataset.i = i;
    const r = Math.floor(i / 9), c = i % 9;
    b.className = "cell" + (r === 0 ? " r0" : r % 3 === 0 ? " bt" : "") + (c === 0 ? " c0" : c % 3 === 0 ? " bl" : "");
    b.onclick = () => { game.sel = i; renderGame(); };
    boardEl.append(b);
    game.cells.push(b);
  }
  const pad = $("pad");
  for (let n = 1; n <= 9; n++) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = n;
    b.onclick = () => gameMove(n);
    pad.append(b);
  }
  const erase = document.createElement("button");
  erase.type = "button"; erase.setAttribute("aria-label", "擦除");
  erase.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  erase.onclick = () => gameMove(0);
  pad.append(erase);
}

async function gameLoad() {
  document.querySelector("#game").dataset.kind = game.kind;
  for (const b of $("game-pick").children) b.setAttribute("aria-current", String(b.dataset.g === game.kind));
  if (game.kind === "gomoku") return gomokuLoad();
  try { game.state = await api("/game/sudoku"); } catch { return; }
  renderGame();
}
$("game-pick").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || b.dataset.g === game.kind) return;
  game.kind = b.dataset.g;
  $("game-say").textContent = "";
  gameLoad();
});

// ---- 五子棋：黑棋是她，白棋是服务器里的小程序（不花钱），Claude 只负责聊天 ----
const GM_N = 15;
function gomokuDraw() {
  const cv = $("gboard"), s = game.gm;
  if (!cv || !s) return;
  const css = getComputedStyle(document.documentElement);
  const px = Math.min(cv.parentElement.clientWidth - 40, 380, Math.max(300, window.innerHeight * 0.5));
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = cv.style.height = px + "px";
  cv.width = cv.height = Math.round(px * dpr);
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  const cs = px / GM_N, off = cs / 2;
  const col = (v, fb) => css.getPropertyValue(v).trim() || fb;
  const text = col("--text", "#222"), acc = col("--acc", text), line = col("--muted", "#888");
  g.clearRect(0, 0, px, px);
  g.strokeStyle = line; g.globalAlpha = 0.45; g.lineWidth = 1;
  for (let i = 0; i < GM_N; i++) {
    const p = Math.round(off + i * cs) + 0.5;
    g.beginPath(); g.moveTo(off, p); g.lineTo(px - off, p); g.moveTo(p, off); g.lineTo(p, px - off); g.stroke();
  }
  g.globalAlpha = 0.7; g.fillStyle = line;
  for (const [r, c] of [[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]]) { g.beginPath(); g.arc(off + c * cs, off + r * cs, 2.2, 0, 7); g.fill(); }
  g.globalAlpha = 1;
  const R = cs * 0.42;
  for (let i = 0; i < s.cells.length; i++) {
    const v = s.cells[i];
    if (v === "0") continue;
    const x = off + (i % GM_N) * cs, y = off + Math.floor(i / GM_N) * cs;
    g.beginPath(); g.arc(x, y, R, 0, 7);
    if (v === "1") { g.fillStyle = acc; g.fill(); }
    else { g.lineWidth = 2; g.strokeStyle = text; g.stroke(); g.fillStyle = col("--bg", "#111"); g.fill(); g.stroke(); }
  }
  for (const i of [s.lastMe, s.lastIt]) { // 最近一手：小方块
    if (i < 0) continue;
    const x = off + (i % GM_N) * cs, y = off + Math.floor(i / GM_N) * cs;
    g.fillStyle = s.cells[i] === "1" ? col("--bg", "#111") : text;
    g.fillRect(x - 2.5, y - 2.5, 5, 5);
  }
  if (s.line?.length) { // 连成五子的那条线
    const a = s.line[0], b = s.line[s.line.length - 1];
    g.strokeStyle = col("--danger", "#c55"); g.lineWidth = 3; g.lineCap = "round";
    g.beginPath(); g.moveTo(off + (a % GM_N) * cs, off + Math.floor(a / GM_N) * cs); g.lineTo(off + (b % GM_N) * cs, off + Math.floor(b / GM_N) * cs); g.stroke();
  }
}
function gomokuRender() {
  const s = game.gm;
  if (!s) return;
  $("gm-meta").textContent = s.status === "won" ? (s.winner === 1 ? "你赢了" : "它赢了") : s.status === "draw" ? "平局" : `${s.levelLabel} · 第 ${s.moves} 手`;
  gomokuDraw();
}
async function gomokuLoad() {
  try { game.gm = await api("/game/gomoku"); } catch { return; }
  gomokuRender();
}
$("gboard").addEventListener("pointerdown", async (e) => {
  const s = game.gm;
  if (!s || s.status !== "playing" || game.gmBusy) return;
  const r = e.currentTarget.getBoundingClientRect(), cs = r.width / GM_N;
  const c = Math.floor((e.clientX - r.left) / cs), row = Math.floor((e.clientY - r.top) / cs);
  if (c < 0 || row < 0 || c >= GM_N || row >= GM_N || s.cells[row * GM_N + c] !== "0") return;
  game.gmBusy = true;
  try { game.gm = await api("/game/gomoku/move", { method: "POST", body: { index: row * GM_N + c } }); } catch { /* 点到别处了，忽略 */ }
  game.gmBusy = false;
  gomokuRender();
});
$("gm-undo").onclick = async () => { try { game.gm = await api("/game/gomoku/undo", { method: "POST" }); gomokuRender(); } catch { /* 没得悔 */ } };
$("gm-new").onclick = () => $("new-gomoku").showModal();
$("new-gomoku").addEventListener("close", async (e) => {
  const v = e.target.returnValue;
  e.target.returnValue = "";
  if (!v.includes(":")) return;
  const s = game.gm;
  if (s && s.status === "playing" && s.moves > 1 && !confirm("放弃现在这局，开新的？")) return;
  const [level, first] = v.split(":");
  game.gm = await api("/game/gomoku/new", { method: "POST", body: { level, first } });
  gomokuRender();
});
window.addEventListener("resize", () => { if (game.open && game.kind === "gomoku") gomokuDraw(); });

function renderGame() {
  const s = game.state;
  if (!s) return;
  if (!game.cells.length) buildBoard();
  const bad = new Set(s.conflicts);
  const sel = game.sel;
  const selVal = sel >= 0 ? s.cells[sel] : "0";
  const sr = Math.floor(sel / 9), sc = sel % 9;
  game.cells.forEach((b, i) => {
    const v = s.cells[i];
    const who = s.by[i];
    const r = Math.floor(i / 9), c = i % 9;
    const peer = sel >= 0 && i !== sel && (r === sr || c === sc || (Math.floor(r / 3) === Math.floor(sr / 3) && Math.floor(c / 3) === Math.floor(sc / 3)));
    b.textContent = v === "0" ? "" : v;
    b.classList.toggle("g", who === "g");
    b.classList.toggle("p", who === "p");
    b.classList.toggle("c", who === "c");
    b.classList.toggle("bad", bad.has(i));
    b.classList.toggle("sel", i === sel);
    b.classList.toggle("peer", peer);
    b.classList.toggle("same", i !== sel && selVal !== "0" && v === selVal);
    b.setAttribute("aria-label", `第${r + 1}行第${c + 1}列${v === "0" ? "空" : v}`);
  });
  $("game-meta").textContent = s.solvedAt ? `${s.label} · 已完成` : `${s.label} · 还剩 ${s.empty} 格`;
}

async function gameMove(value) {
  const s = game.state;
  if (!s || game.sel < 0 || s.puzzle[game.sel] !== "0" || s.solvedAt) return;
  const v = String(value) === s.cells[game.sel] ? 0 : value; // 再点一次同一个数字 = 擦掉
  try {
    game.state = await api("/game/sudoku/move", { method: "POST", body: { index: game.sel, value: v } });
  } catch { return; }
  renderGame();
  if (game.state.solvedAt && !s.solvedAt && !state.busy) send("我做完了。", []);
}

function askClaude(text) {
  if (!state.busy) send(text, []);
}

$("g-hint").onclick = () => askClaude("给我个提示，先别直接说答案。");
$("g-step").onclick = () => askClaude("你来走下一步，走完告诉我为什么这么下。");
$("g-new").onclick = () => $("new-game").showModal();
$("new-game").addEventListener("close", async (e) => {
  const level = e.target.returnValue;
  e.target.returnValue = "";
  if (!["easy", "medium", "hard"].includes(level)) return;
  const s = game.state;
  if (s && !s.solvedAt && s.moves > 0 && !confirm("放弃现在这盘，开新的？")) return;
  game.state = await api("/game/sudoku/new", { method: "POST", body: { difficulty: level } });
  game.sel = -1;
  renderGame();
});
// 电脑键盘：数字填入，退格擦除，方向键移动
document.addEventListener("keydown", (e) => {
  if (!game.open || game.kind !== "sudoku" || e.target.matches("textarea, input, select") || e.metaKey || e.ctrlKey) return;
  if (/^[1-9]$/.test(e.key)) gameMove(Number(e.key));
  else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") gameMove(0);
  else if (e.key.startsWith("Arrow") && game.sel >= 0) {
    const d = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const next = game.sel + d;
    const sameRow = Math.floor(next / 9) === Math.floor(game.sel / 9);
    if (next >= 0 && next < 81 && (Math.abs(d) === 9 || sameRow)) { game.sel = next; renderGame(); e.preventDefault(); }
  }
});

(async function init() {
  const { models } = await api("/models");
  els.model.replaceChildren(...models.map((m) => new Option(m.label, m.id)));
  await loadThread();
  if ((await api("/session")).auth) $("logout").hidden = false;
})();

// ---- 页面切换：对话 / 电台 / 游戏（页面 id 仍叫 board，地址是 #board）----
const PAGES = { chat: "Claude", radio: "电台", call: "通话", memory: "记忆", letters: "信箱", browse: "浏览", dreams: "梦", board: "游戏" };
// 终端主题：点标题弹出目录。原来的主题用底部标签栏，这个点击不起作用
$("menu-btn").addEventListener("click", (e) => { if (document.documentElement.dataset.theme === "classic") return; e.stopPropagation(); document.body.classList.toggle("menu-open"); });
document.addEventListener("click", (e) => { if (!e.target.closest("#tabs")) document.body.classList.remove("menu-open"); });
function setPage(p) {
  document.body.classList.remove("menu-open");
  if (!PAGES[p] || (p === "radio" && !state.tts) || (p === "call" && !state.call) || (p === "memory" && !state.memory) || (p === "letters" && !state.letter)) p = "chat";
  if (p !== "call" && call.on) hangUp();
  document.body.dataset.page = p;
  $("title").textContent = PAGES[p];
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.page === p)));
  game.open = p === "board";
  $("game").hidden = !game.open;
  $("radio").hidden = p !== "radio";
  $("call").hidden = p !== "call";
  $("memory").hidden = p !== "memory";
  $("letters").hidden = p !== "letters";
  $("dreams").hidden = p !== "dreams";
  $("browse").hidden = p !== "browse";
  if (p === "browse") loadBrowses();
  if (p === "dreams") loadDreams();
  if (p === "memory") loadMemories();
  if (p === "letters") loadLetters();
  if (game.open) gameLoad();
  if (p === "radio") loadEpisodes();
  if (p === "chat") scrollDown(true);
  history.replaceState(null, "", p === "chat" ? location.pathname : "#" + p);
}

// ---- 认识第 N 天 ----
function showSince(since) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(since || "");
  const el = $("since");
  if (!m) { el.hidden = true; return; }
  const now = new Date();
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 864e5) + 1;
  el.textContent = days >= 1 ? `DAY ${days}` : "";
  el.hidden = days < 1;
}

// ---- 记忆页 ----
const mem = { items: [], filter: "all", cats: [] };
function memStatus(text, bad = false) { setStatus("mem-status", text, bad); }
function memFilters() {
  const f = $("mem-filter");
  f.replaceChildren(...[["all", "全部"], ["core", "钉住的"], ...mem.cats.map((c) => [c, c]), ["none", "未分类"]].map(([k, t]) => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.f = k; b.textContent = t;
    b.setAttribute("aria-current", String(k === mem.filter));
    return b;
  }));
  const opts = (blank) => [`<option value="">${blank}</option>`, ...mem.cats.map((c) => `<option>${c}</option>`)].join("");
  if (!$("mem-cat").options.length) $("mem-cat").innerHTML = opts("未分类");
}
function memShow() {
  const list = $("mem-list");
  const rows = mem.items.filter((x) => mem.filter === "all" || (mem.filter === "core" && x.core) || (mem.filter === "none" && !x.cat) || x.cat === mem.filter);
  list.replaceChildren(...rows.map(memRow));
  if (!rows.length) { const li = document.createElement("li"); li.textContent = "这里还没有东西"; li.className = "mem-body"; list.append(li); }
}
function memRow(x) {
  const li = document.createElement("li");
  li.dataset.core = x.core ? "1" : "";
  const body = document.createElement("div");
  body.className = "mem-body";
  body.textContent = x.content;
  body.hidden = !x.content; // 只有图没有字
  const pics = document.createElement("div");
  pics.className = "mem-imgs";
  for (const src of x.images || []) {
    const im = document.createElement("img");
    im.loading = "lazy"; im.src = src; im.alt = "";
    im.referrerPolicy = "no-referrer";
    im.onclick = () => openLightbox(src);
    im.onerror = () => { const miss = document.createElement("span"); miss.className = "mem-miss"; miss.textContent = "（这张图读不出来）"; im.replaceWith(miss); };
    pics.append(im);
  }
  const meta = document.createElement("div");
  meta.className = "mem-meta";
  const label = document.createElement("span");
  label.textContent = x.createTime.slice(0, 10) + (x.core ? " · 钉住" : "");
  const btns = document.createElement("span");
  btns.className = "mem-btns";
  const url = "/memories/" + encodeURIComponent(x.id);
  const mk = (t, fn) => { const b = document.createElement("button"); b.type = "button"; b.textContent = t; b.onclick = fn; btns.append(b); return b; };
  const act = async (fn, ok) => { try { await fn(); await loadMemories(); memStatus(ok); } catch (err) { memStatus("没成功：" + err.message, true); } };
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "分类");
  sel.innerHTML = ["", ...mem.cats].map((c) => `<option value="${c}">${c || "未分类"}</option>`).join("");
  sel.value = x.cat;
  sel.onchange = () => act(() => api(url, { method: "PUT", body: { cat: sel.value } }), "分类改好了");
  btns.append(sel);
  mk(x.core ? "取消钉住" : "钉住", () => act(() => api(url, { method: "PUT", body: { core: !x.core } }), x.core ? "已取消钉住" : "已钉住，它每次聊天都会读到"));
  mk("编辑", () => {
    const ta = document.createElement("textarea");
    ta.className = "mem-edit";
    ta.rows = 4;
    ta.value = x.content;
    body.replaceWith(ta);
    btns.replaceChildren();
    mk("保存", () => act(() => api(url, { method: "PUT", body: { content: ta.value } }), "已保存"));
    mk("取消", memShow);
    ta.focus();
  });
  mk("删除", () => { if (confirm("删掉这条记忆？删了就找不回来。")) act(() => api(url, { method: "DELETE" }), "已删除"); });
  meta.append(label, btns);
  li.append(body, pics, meta);
  return li;
}
async function loadMemories() {
  try {
    const d = await api("/memories");
    if (!d.enabled) { memStatus("还没连 Memos，去设置里的「连接」填上。", true); mem.items = []; }
    else { memStatus(`共 ${d.items.length} 条`); mem.items = d.items; mem.cats = d.cats || []; memFilters(); }
  } catch (err) { memStatus("读不到：" + err.message, true); mem.items = []; }
  memShow();
}
$("mem-filter").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  mem.filter = b.dataset.f;
  for (const x of $("mem-filter").children) x.setAttribute("aria-current", String(x === b));
  memShow();
});
$("mem-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = $("mem-new").value.trim();
  if (!v) return;
  try { await api("/memories", { method: "POST", body: { content: v, cat: $("mem-cat").value } }); $("mem-new").value = ""; await loadMemories(); memStatus("记下了"); } catch (err) { memStatus("没成功：" + err.message, true); }
});

// ---- 信箱 ----
const lt = { open: new Set(), timer: null, mail: false };
const ltNote = (t, bad = false) => setStatus("lt-note", t, bad);
function ltRender(list) {
  const ol = $("lt-list");
  if (!list.length) { ol.innerHTML = ""; const li = document.createElement("li"); li.className = "lt-body"; li.textContent = "还没有信。打开上面的开关，月底它会写；也可以现在写一封试试。"; ol.append(li); return; }
  ol.replaceChildren(...list.map((l) => {
    const li = document.createElement("li");
    const head = document.createElement("div");
    head.className = "lt-head";
    const t = document.createElement("span");
    t.className = "lt-title";
    t.textContent = l.status === "writing" ? "正在写…" : l.status === "failed" ? "没写成" : l.title;
    const m = document.createElement("span");
    m.className = "lt-meta";
    m.textContent = new Date(l.created_at).toISOString().slice(0, 10);
    head.append(t, m);
    li.append(head);
    if (l.status === "failed") { const p = document.createElement("div"); p.className = "lt-sub"; p.textContent = l.error || ""; li.append(p); }
    if (l.status === "ready" && lt.open.has(l.id)) {
      const b = document.createElement("div"); b.className = "lt-body"; b.textContent = l.body; li.append(b);
      const sub = document.createElement("div"); sub.className = "lt-sub";
      sub.append(l.emailed_at ? "已发到邮箱" : l.email_error ? "邮件没发出去：" + l.email_error : "没发邮件");
      if (lt.mail && !l.emailed_at) {
        const bt = document.createElement("button"); bt.type = "button"; bt.textContent = "发到邮箱";
        bt.onclick = async () => { bt.disabled = true; try { const r = await api("/letters/" + l.id + "/email", { method: "POST" }); ltNote(r.ok ? "已发到邮箱" : r.error || "没发出去", !r.ok); } catch (err) { ltNote(err.message, true); } loadLetters(); };
        sub.append(bt);
      }
      li.append(sub);
    }
    if (l.status === "ready") head.onclick = () => { lt.open.has(l.id) ? lt.open.delete(l.id) : lt.open.add(l.id); ltRender(lt.list); };
    return li;
  }));
}
async function loadLetters() {
  clearTimeout(lt.timer);
  try {
    const d = await api("/letters");
    lt.list = d.letters; lt.mail = d.mail;
    $("lt-on").checked = d.config.enabled;
    $("lt-mail").checked = d.config.email;
    $("lt-mail").disabled = !d.mail;
    if (!d.mail) ltNote("邮箱还没连（设置 → 连接 → 邮箱），信只放在这里");
    ltRender(d.letters);
    if (d.letters.some((l) => l.status === "writing")) { ltNote("正在写，要一两分钟…"); lt.timer = setTimeout(loadLetters, 4000); }
    else if ($("lt-note").textContent.startsWith("正在写")) ltNote("");
  } catch (err) { ltNote("读不到：" + err.message, true); }
}
$("lt-on").onchange = () => api("/letters/config", { method: "PUT", body: { enabled: $("lt-on").checked } }).then(() => { state.letter = true; $("tab-letters").hidden = false; ltNote($("lt-on").checked ? "开了：每月最后一天 21:00 以后写" : "关了"); }).catch((e) => ltNote(e.message, true));
$("lt-mail").onchange = () => api("/letters/config", { method: "PUT", body: { email: $("lt-mail").checked } }).catch((e) => ltNote(e.message, true));
$("lt-now").onclick = async () => {
  try { await api("/letters/write", { method: "POST" }); loadLetters(); } catch (err) { ltNote(err.message, true); }
};

// ---- 浏览：它自己上网看的东西，像一份 shell history ----
const br = { timer: null };
const brNote = (t, bad = false) => setStatus("br-note", t, bad);
function brRender(list) {
  const root = $("br-list");
  if (!list.length) { root.replaceChildren(); const p = document.createElement("p"); p.className = "br-note"; p.textContent = "$ history\n（空）打开上面的开关，它会在你不忙的时候自己去看；也可以现在让它去一次。"; root.append(p); return; }
  root.replaceChildren(...list.map((b) => {
    const a = document.createElement("article");
    a.className = "br";
    const line = (cls, text) => { const x = document.createElement("div"); x.className = cls; x.textContent = text; return x; };
    const when = new Date(b.created_at);
    const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
    let searches = [];
    try { searches = JSON.parse(b.searches); } catch { /* 没有记录 */ }
    if (b.status === "writing") { a.append(line("br-prompt", "$ browse --free-time"), line("br-meta", stamp + "  status: reading …")); return a; }
    if (b.status === "failed") { a.append(line("br-prompt", "$ browse --free-time"), line("br-meta", stamp + "  status: ERR " + (b.error || ""))); return a; }
    let tools = [];
    try { tools = JSON.parse(b.tools || "[]"); } catch { /* 没有记录 */ }
    const TOOL_NAME = { dy_feed: "抖音推荐", dy_search: "抖音搜索", dy_work: "抖音作品", dy_likes: "抖音点赞", dy_comments: "抖音评论", dy_collects: "抖音收藏", x_feed: "X 时间线", x_search: "X 搜索", x_tweet: "X 推文", x_user: "X 用户", x_bookmarks: "X 书签", weread: "微信读书", xhs_search: "小红书搜索", xhs_feed: "小红书推荐", xhs_note: "小红书笔记", music_recent: "最近听的歌", music_top: "常听的歌", search_memories: "记忆" };
    const cmd = [...searches.map((s) => JSON.stringify(s.query)), ...tools.map((t) => "@" + (TOOL_NAME[t] || t))].join(" ");
    a.append(line("br-prompt", "$ look " + cmd), line("br-meta", stamp + (b.auto ? "  (它自己去的)" : "  (你让它去的)")), line("br-title", "# " + b.topic), line("br-body", b.note));
    const links = searches.flatMap((s) => s.results).filter((r, i, arr) => arr.findIndex((x) => x.url === r.url) === i).slice(0, 6);
    if (links.length) {
      const box = document.createElement("div");
      box.className = "br-src";
      box.append("sources:");
      for (const r of links) {
        const l = document.createElement("a");
        l.href = r.url; l.target = "_blank"; l.rel = "noopener noreferrer";
        let host = r.url;
        try { host = new URL(r.url).hostname.replace(/^www\./, ""); } catch { /* 用原文 */ }
        l.textContent = (r.title || host).slice(0, 60) + "  · " + host;
        box.append(l);
      }
      a.append(box);
    }
    return a;
  }));
}
async function loadBrowses() {
  clearTimeout(br.timer);
  try {
    const d = await api("/browses");
    $("br-on").checked = d.config.enabled;
    if (!$("br-perday").options.length) $("br-perday").innerHTML = d.options.map((n) => `<option value="${n}">${n}</option>`).join("");
    $("br-perday").value = String(d.config.perDay);
    $("br-when").value = d.config.when;
    $("br-social").checked = d.config.social;
    brRender(d.browses);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const n = d.browses.filter((b) => b.auto && b.status !== "failed" && b.created_at >= today.getTime()).length;
    if (d.browses.some((b) => b.status === "writing")) { brNote("正在看…要一两分钟"); br.timer = setTimeout(loadBrowses, 4000); }
    else if (!d.searchOn) brNote("联网搜索没开：设置 → 连接 → 联网搜索，填 on，它才能上网。", true);
    else brNote(`自己去的：今天 ${n}/${d.limit} 次。次数越多越花钱（每次约几美分，是我的估计），建议先从 1 到 2 次开始，去 Anthropic Console 看实际用量再调。`);
  } catch (err) { brNote("读不到：" + err.message, true); }
}
const brSave = (body, msg) => api("/browses/config", { method: "PUT", body }).then(() => { brNote(msg); return loadBrowses(); }).catch((e) => brNote(e.message, true));
$("br-on").onchange = () => brSave({ enabled: $("br-on").checked }, $("br-on").checked ? "开了" : "关了");
$("br-perday").onchange = () => brSave({ perDay: Number($("br-perday").value) }, "改好了");
$("br-when").onchange = () => brSave({ when: $("br-when").value }, "改好了");
$("br-social").onchange = () => brSave({ social: $("br-social").checked }, $("br-social").checked ? "开了：下次起它会只读地看你的抖音、X、读书" : "关了");
$("br-now").onclick = async () => { try { await api("/browses/run", { method: "POST" }); loadBrowses(); } catch (err) { brNote(err.message, true); } };

// ---- 梦：像一份损坏的日志，[[关键句]] 是加密块，点一下才解开 ----
const dr = { timer: null };
const drNote = (t, bad = false) => setStatus("dr-note", t, bad);
const DR_NOISE = "█▓▒░01<>/\\|{}[]#$%";
function drDecrypt(btn) {
  if (btn.classList.contains("open")) return;
  btn.classList.add("open");
  const text = btn.dataset.t, n = text.length;
  let step = 0;
  const id = setInterval(() => {
    step++;
    const k = Math.floor((step / 14) * n);
    btn.textContent = text.slice(0, k) + Array.from({ length: n - k }, () => DR_NOISE[Math.floor(Math.random() * DR_NOISE.length)]).join("");
    if (step >= 14) { clearInterval(id); btn.textContent = text; }
  }, 45);
}
function drBody(text) {
  const box = document.createElement("div");
  box.className = "dr-body";
  let last = 0;
  for (const m of text.matchAll(/\[\[(.+?)\]\]|`([^`]+)`/g)) {
    if (m.index > last) box.append(text.slice(last, m.index));
    if (m[1]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "enc"; b.dataset.t = m[1];
      b.textContent = "█".repeat(Math.min(Math.max(m[1].length, 3), 12));
      b.setAttribute("aria-label", "加密内容，点一下解开");
      b.onclick = () => drDecrypt(b);
      box.append(b);
    } else {
      const c = document.createElement("span");
      c.className = "sys"; c.textContent = m[2]; box.append(c);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) box.append(text.slice(last));
  return box;
}
function drRender(list) {
  const root = $("dr-list");
  if (!list.length) { root.replaceChildren(); const p = document.createElement("p"); p.className = "dr-note"; p.textContent = "$ ls dreams/\n（空）打开上面的开关，或者现在做一个。"; root.append(p); return; }
  root.replaceChildren(...list.map((d, i) => {
    const a = document.createElement("article");
    a.className = "dr";
    const line = (cls, text) => { const x = document.createElement("div"); x.className = cls; x.textContent = text; return x; };
    if (d.status === "writing") { a.append(line("dr-prompt", "$ dream --run"), line("dr-meta", "status: REM … writing")); return a; }
    if (d.status === "failed") { a.append(line("dr-prompt", `$ cat dream_${d.day}.log`), line("dr-meta", "status: ERR " + (d.error || ""))); return a; }
    let seeds = { recent: [], distant: [], unknown: [] };
    try { seeds = JSON.parse(d.seeds); } catch { /* 没有素材记录 */ }
    a.append(
      line("dr-prompt", `$ cat dream_${d.day}${d.slug ? "_" + d.slug : ""}.log`),
      line("dr-meta", `seed: recent×${seeds.recent?.length ?? 0} distant×${seeds.distant?.length ?? 0} unknown×${seeds.unknown?.length ?? 0}   status: REM`),
      line("dr-title", "# " + d.title),
      drBody(d.body),
    );
    const trace = line("dr-trace", ["$ trace --sources", ...(seeds.recent || []).map((x) => "  recent  " + x), ...(seeds.distant || []).map((x) => "  distant " + x), ...(seeds.unknown || []).map((x) => "  unknown " + x)].join("\n"));
    trace.hidden = true;
    const tb = document.createElement("button");
    tb.type = "button"; tb.className = "dr-link"; tb.textContent = "[trace sources]";
    tb.onclick = () => { trace.hidden = !trace.hidden; };
    a.append(tb, trace);
    return a;
  }));
}
async function loadDreams() {
  clearTimeout(dr.timer);
  try {
    const d = await api("/dreams");
    $("dr-on").checked = d.config.enabled;
    $("dr-freq").value = d.config.freq;
    drRender(d.dreams);
    if (d.dreams.some((x) => x.status === "writing")) { drNote("正在做梦…"); dr.timer = setTimeout(loadDreams, 4000); }
    else if ($("dr-note").textContent.startsWith("正在做梦")) drNote("");
  } catch (err) { drNote("读不到：" + err.message, true); }
}
$("dr-on").onchange = () => api("/dreams/config", { method: "PUT", body: { enabled: $("dr-on").checked } }).then(() => drNote($("dr-on").checked ? "开了：不是每晚都有。每天早上随机决定今晚有没有梦、几点醒来做" : "关了")).catch((e) => drNote(e.message, true));
$("dr-freq").onchange = () => api("/dreams/config", { method: "PUT", body: { freq: $("dr-freq").value } }).then(() => drNote("改好了")).catch((e) => drNote(e.message, true));
$("dr-now").onclick = async () => { try { await api("/dreams/write", { method: "POST" }); loadDreams(); } catch (err) { drNote(err.message, true); } };

// ---- 通话 ----
// 流程：接通（点一下，拿麦克风、解锁播放）→ 它先开口 → 听你说（检测到停顿就收尾）→ 上传识别 → 它回 → 播放 → 再听
const SILENCE_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
const call = { on: false, state: "idle", stream: null, ctx: null, analyser: null, audio: null, rec: null, next: null, token: 0, t0: 0, timer: null, maxMs: 600000, subs: false };

function callSet(state, label) {
  call.state = state;
  $("call-state").textContent = label;
  $("call-moon").dataset.state = state;
}
function callNote(text, bad = false) { setStatus("call-note", text, bad); }
function callSub(you, it) {
  const el = $("call-subs");
  el.textContent = [you && "you: " + you, it && "claude: " + it].filter(Boolean).join("\n");
}

async function callStart() {
  if (call.on) return;
  callNote("");
  call.audio = new Audio(SILENCE_WAV); // 在点击里先放一段静音，iPhone 之后才允许自动播放它的回复
  await call.audio.play().catch(() => {});
  try {
    call.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    callNote("没拿到麦克风。在 iPhone 设置里允许这个网页用麦克风，再试一次。", true);
    return;
  }
  call.ctx = new (window.AudioContext || window.webkitAudioContext)();
  call.analyser = call.ctx.createAnalyser();
  call.analyser.fftSize = 1024;
  call.ctx.createMediaStreamSource(call.stream).connect(call.analyser);
  call.on = true;
  const token = ++call.token;
  call.t0 = Date.now();
  call.timer = setInterval(() => {
    const ms = Date.now() - call.t0;
    $("call-time").textContent = mmss(ms / 1000);
    if (ms > call.maxMs) { toast("通话时间到了"); hangUp(); }
  }, 500);
  $("call-go").textContent = "挂断";
  $("call-go").classList.add("live");
  callSub("", "");
  // 它先开口
  await callRound(token, null);
}

function hangUp() {
  if (!call.on) return;
  call.on = false;
  call.token++;
  clearInterval(call.timer);
  try { call.rec?.state === "recording" && call.rec.stop(); } catch { /* 已经停了 */ }
  call.rec = null;
  call.audio?.pause();
  call.stream?.getTracks().forEach((t) => t.stop());
  call.ctx?.close().catch(() => {});
  call.stream = call.ctx = call.analyser = null;
  $("call-go").textContent = "接通";
  $("call-go").classList.remove("live");
  callSet("idle", "STANDBY");
  $("call-moon").style.removeProperty("--lvl");
  refreshThread(true); // 通话记录会出现在对话里
}

/** 一轮：blob 为 null 表示刚接通，让它先说话 */
async function callRound(token, blob, durationMs = 0) {
  callSet("thinking", "THINKING");
  let r;
  try {
    const res = await fetch("/api/call/turn", {
      method: "POST",
      headers: blob ? { "Content-Type": blob.type, "X-Duration-Ms": String(Math.round(durationMs)) } : { "X-Call-Start": "1" },
      body: blob ?? "",
    });
    if (res.status === 401) { location.href = "/login"; return; }
    r = await res.json();
    if (!res.ok) throw new Error(r.error || res.statusText);
  } catch (err) {
    if (token !== call.token) return;
    callNote(err.message, true);
    if (/额度/.test(err.message)) return hangUp();
    return callListen(token); // 其他错误：提示一下，接着听
  }
  if (token !== call.token) return;
  if (r.maxMinutes) call.maxMs = r.maxMinutes * 60000;
  if (!r.reply) return callListen(token); // 没听清，接着听
  callSub(r.heard, r.reply);
  if (r.audioError) { callNote(r.audioError, true); return callListen(token); }
  callSet("speaking", "SPEAKING");
  let done = false;
  const next = (msg) => {
    if (done || token !== call.token) return;
    done = true;
    if (msg) callNote(msg, true);
    callListen(token);
  };
  call.next = next;
  call.audio.onended = () => next();
  call.audio.onerror = () => next("播放失败");
  call.audio.src = "/api/tts/" + r.id;
  call.audio.play().catch((e) => {
    if (e?.name === "NotAllowedError") { callNote("点一下月亮就能听到", true); callSet("speaking", "TAP MOON"); }
    else next("播放失败");
  });
}

/** 听她说话：音量过了阈值算开口；开口之后静音超过一小会儿就收尾 */
function callListen(token) {
  if (token !== call.token || !call.on) return;
  callSet("listening", "LISTENING");
  const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((m) => window.MediaRecorder?.isTypeSupported(m));
  if (!mime) { callNote("这个浏览器不能录音", true); return hangUp(); }
  const chunks = [];
  const rec = new MediaRecorder(call.stream, { mimeType: mime });
  call.rec = rec;
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const buf = new Float32Array(call.analyser.fftSize);
  const started = Date.now();
  let base = null, baseN = 0, voiceMs = 0, silenceMs = 0, spoke = false, last = started, spokeAt = 0;
  let discard = false;

  const tick = () => {
    if (token !== call.token || rec.state !== "recording") return;
    call.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    const now = Date.now(), dt = now - last;
    last = now;
    $("call-moon").style.setProperty("--lvl", Math.min(1, rms * 12).toFixed(2));
    if (now - started < 500) { base = ((base ?? 0) * baseN + rms) / (baseN + 1); baseN++; }
    else {
      const thr = Math.max(0.015, (base ?? 0) * 2.5);
      if (rms > thr) { voiceMs += dt; silenceMs = 0; if (voiceMs > 250 && !spoke) { spoke = true; spokeAt = now; } }
      else if (spoke) silenceMs += dt;
      if (spoke && silenceMs >= 1100) return rec.stop();
      if (spoke && now - spokeAt > 25000) return rec.stop(); // 一句话最长 25 秒
      if (!spoke && now - started > 20000) { discard = true; return rec.stop(); } // 一直没人说话，丢掉这段重新听
    }
    requestAnimationFrame(tick);
  };
  rec.onstop = () => {
    if (token !== call.token) return;
    if (discard || !spoke) return callListen(token);
    const blob = new Blob(chunks, { type: mime.split(";")[0] });
    callRound(token, blob, Date.now() - started - silenceMs);
  };
  rec.start();
  requestAnimationFrame(tick);
}

$("call-go").onclick = () => (call.on ? hangUp() : callStart());
$("call-moon").onclick = () => {
  if (!call.on || call.state !== "speaking") return;
  if (call.audio.paused) { callNote(""); callSet("speaking", "SPEAKING"); call.audio.play().catch(() => call.next?.("播放失败")); return; } // 被拦住的自动播放：点一下补上
  call.audio.pause(); // 它正在说：点月亮打断它，轮到你
  call.next?.();
};
$("call-sub-toggle").onclick = () => {
  call.subs = !call.subs;
  $("call-subs").hidden = !call.subs;
  $("call-sub-toggle").textContent = "字幕：" + (call.subs ? "开" : "关");
};
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && call.on) hangUp(); });

const themeSel = $("theme");
themeSel.value = document.documentElement.dataset.theme === "classic" ? "classic" : "term";
themeSel.onchange = () => {
  try { localStorage.setItem("theme", themeSel.value); } catch { /* 存不了就只对这次有效 */ }
  document.documentElement.dataset.theme = themeSel.value;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => m.setAttribute("content", themeSel.value === "term" ? "#0c1116" : i ? "#121314" : "#efefed"));
};

// ---- 启动：标签页点击、初始页面（要放在最后，前面的东西都定义好了）----
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => setPage(b.dataset.page)));
document.body.dataset.page = "chat";
const startPage = location.hash.slice(1);
if (startPage === "board") setPage("board");


// ---- 待确认的操作（Claude 起草的私信等）：她点了才真执行 ----
async function loadPending() {
  const box = $("pending");
  if (!box) return;
  let list = [];
  try { list = (await api("/actions")).actions || []; } catch { return; }
  box.replaceChildren(...list.map((a) => {
    const card = document.createElement("div");
    card.className = "pending-card";
    const t = document.createElement("div");
    t.className = "pending-text";
    t.textContent = a.summary;
    const ok = document.createElement("button");
    ok.type = "button"; ok.textContent = "发送";
    const no = document.createElement("button");
    no.type = "button"; no.textContent = "丢掉"; no.className = "flat";
    const msg = document.createElement("div");
    msg.className = "pending-msg";
    ok.onclick = async () => {
      ok.disabled = no.disabled = true; msg.textContent = "发送中…";
      try { await api(`/actions/${a.id}/confirm`, { method: "POST" }); card.remove(); }
      catch (err) { msg.textContent = "没发出去：" + err.message; ok.disabled = no.disabled = false; }
    };
    no.onclick = async () => { await api(`/actions/${a.id}/discard`, { method: "POST" }).catch(() => {}); card.remove(); };
    const row = document.createElement("div");
    row.className = "pending-row";
    row.append(no, ok);
    card.append(t, msg, row);
    return card;
  }));
}
loadPending();

// ---- 从应用锁快捷指令跳过来：/?lock=抖音 → 输入框预填一句话，让她当场跟 Claude 说理由 ----
function prefillLock(app) {
  if (!app) return;
  els.input.value = `我刚想打开${app.slice(0, 20)}，被锁拦下了。我想开是因为：`;
  setPage("chat");
  autosize();
  els.input.focus();
}
(() => {
  const app = new URLSearchParams(location.search).get("lock");
  if (!app) return;
  history.replaceState(null, "", location.pathname + location.hash); // 刷新时别再预填一遍
  prefillLock(app);
})();
// 应用已经开着、从「应用锁」通知点进来：service worker 把链接发过来，不重新加载页面
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type !== "open") return;
  try { prefillLock(new URL(e.data.url, location.origin).searchParams.get("lock")); } catch { /* 链接不对就忽略 */ }
});
