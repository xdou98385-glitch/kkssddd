import type Anthropic from "@anthropic-ai/sdk";
import * as db from "./db.ts";
import { summarize } from "./claude.ts";
import { readImage } from "./uploads.ts";
import { recentDreamBlock } from "./dream.ts";
import { recentBrowseBlock } from "./browse.ts";
import { BROWSE_GUIDE, DEFAULT_SYSTEM, DEVICE_GUIDE, DREAM_GUIDE, GAME_GUIDE, HONESTY_GUIDE, MEMORY_GUIDE, SHARE_GUIDE, WEREAD_GUIDE, XHS_GUIDE, DOUYIN_GUIDE, MUSIC_GUIDE, WEATHER_GUIDE, CALENDAR_GUIDE, MAIL_GUIDE, X_GUIDE, BILI_GUIDE, SCHEDULE_GUIDE, WEBSEARCH_GUIDE, SHOP_GUIDE, TAOBAO_GUIDE, LOCK_GUIDE, EXPENSE_GUIDE } from "./persona.ts";
import { coreMemoryBlock } from "./tools.ts";
import { memosEnabled } from "./memos.ts";
import { wereadEnabled } from "./weread.ts";
import { deviceEnabled, userTz } from "./device.ts";
import { xhsEnabled } from "./xhs.ts";
import { douyinEnabled } from "./douyin.ts";
import { musicEnabled } from "./music.ts";
import { weatherEnabled } from "./weather.ts";
import { calendarEnabled } from "./calendar.ts";
import { mailEnabled } from "./mail.ts";
import { xEnabled } from "./twitter.ts";
import { biliEnabled } from "./bilibili.ts";
import { webSearchSwitch } from "./websearch.ts";
import { taobaoEnabled } from "./taobao.ts";
import { describeShares } from "./share.ts";

/** 24 小时内她分享过的东西，最多 5 条，让它能自然接话 */
function recentSharesBlock(): string {
  const t = describeShares(5, Date.now() - 24 * 3600_000);
  return t ? `她最近分享给你的（24 小时内）：\n${t}` : "";
}

/** 系统提示词：人设 + 各功能的使用说明 + 核心记忆 + 更早对话的摘要。聊天和主动消息共用。 */
export async function buildSystem(conv: db.Conversation): Promise<string> {
  return [
    db.getSetting("system_prompt") || DEFAULT_SYSTEM,
    HONESTY_GUIDE,
    GAME_GUIDE,
    DREAM_GUIDE,
    webSearchSwitch() ? BROWSE_GUIDE : "",
    SCHEDULE_GUIDE,
    SHOP_GUIDE,
    LOCK_GUIDE,
    EXPENSE_GUIDE,
    taobaoEnabled ? TAOBAO_GUIDE : "",
    webSearchSwitch() ? WEBSEARCH_GUIDE : "",
    memosEnabled ? MEMORY_GUIDE : "",
    wereadEnabled ? WEREAD_GUIDE : "",
    deviceEnabled ? DEVICE_GUIDE : "",
    deviceEnabled ? SHARE_GUIDE : "",
    xhsEnabled ? XHS_GUIDE : "",
    douyinEnabled ? DOUYIN_GUIDE : "",
    musicEnabled ? MUSIC_GUIDE : "",
    weatherEnabled ? WEATHER_GUIDE : "",
    calendarEnabled ? CALENDAR_GUIDE : "",
    mailEnabled ? MAIL_GUIDE : "",
    xEnabled ? X_GUIDE : "",
    biliEnabled ? BILI_GUIDE : "",
    await coreMemoryBlock(),
    recentDreamBlock(),
    recentBrowseBlock(),
    deviceEnabled ? recentSharesBlock() : "",
    conv.summary ? `此前对话的摘要（更早的内容已不在上下文里）：\n${conv.summary}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// 上下文策略：摘要之后的消息原文都带着；超过 MAX_WINDOW 条时，把最早的压进摘要，只留 KEEP 条。
// 一次砍一大截而不是每轮滑动一条，这样前缀能稳定很多轮，提示词缓存才有用。
// 窗口大小可在设置里选档：越小越省额度，越大越记得原话
export const WINDOW_PRESETS: Record<string, { max: number; keep: number }> = {
  tight: { max: 30, keep: 14 },
  balanced: { max: 40, keep: 20 },
  wide: { max: 60, keep: 30 },
  long: { max: 100, keep: 50 },
};
export const DEFAULT_WINDOW = "balanced";
const windowSize = () => WINDOW_PRESETS[db.getSetting("window_preset")] ?? WINDOW_PRESETS[DEFAULT_WINDOW];
// 只有最近这么多条消息里的图片会真的发给模型，更早的换成文字占位，省 token
const IMAGE_RECENT = 10;

type Content = Anthropic.Beta.BetaMessageParam["content"];

/** 助手的回复后面附上系统记录的真实工具调用，让它在回看历史时分得清哪些说法有依据 */
export const TOOL_MARK = (tools: string[]) => `[系统记录：这条回复调用了工具 ${tools.join("、")}]`;
/** 模型自己写出来的这种记录一律去掉，防止伪造 */
export const stripToolMarks = (text: string) =>
  text
    .replace(/\[系统记录[^\]]*\]/g, "")
    .replace(/^\s*\[\d{1,2}月\d{1,2}日[^\]]*\]\s*/, "") // 模仿用户消息前的时间戳
    .trim();

/** 每条她发的消息前面加本地时间，模型才知道"现在"几点、两条消息隔了多久。由消息时间算出，同一条永远一样，不破坏提示词缓存 */
function stamp(ms: number, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: tz, month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `[${get("month")}月${get("day")}日 ${get("weekday")} ${get("hour")}:${get("minute")}]`;
  } catch {
    return "";
  }
}

function toParam(m: db.Message, withImages: boolean, tz: string): Anthropic.Beta.BetaMessageParam {
  const when = m.role === "user" ? stamp(m.created_at, tz) : "";
  if (!m.images.length) {
    const marked = m.role === "assistant" && m.tools.length ? `${m.content}\n\n${TOOL_MARK(m.tools)}` : m.content;
    return { role: m.role, content: when ? `${when} ${marked}` : marked };
  }
  const blocks: Exclude<Content, string> = [];
  if (withImages) {
    for (const name of m.images) {
      const img = readImage(name);
      if (!img) continue;
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: img.mediaType as "image/jpeg", data: img.data.toString("base64") },
      });
    }
  }
  const note = withImages ? "" : `[${m.images.length} 张图片，已省略] `;
  const text = (when ? when + " " : "") + note + m.content;
  if (text.trim()) blocks.push({ type: "text", text });
  return { role: m.role, content: blocks.length ? blocks : "[图片]" };
}

/** recent：只带最近这么多条（后台自己醒来的调用用，比如主动消息、陪听、提醒——它们和聊天隔得远，缓存早过期了，带整段历史等于每次付全价）。更早的内容仍在系统提示词的摘要里。 */
export function buildHistory(conv: db.Conversation, opts: { recent?: number } = {}): Anthropic.Beta.BetaMessageParam[] {
  let win = db.windowMessages(conv.id, conv.summarized_upto);
  if (opts.recent && win.length > opts.recent) win = win.slice(-opts.recent);
  const firstUser = win.findIndex((m) => m.role === "user");
  const usable = firstUser < 0 ? [] : win.slice(firstUser); // API 要求第一条是 user
  const tz = userTz();
  const imgN = opts.recent ? Math.min(IMAGE_RECENT, 3) : IMAGE_RECENT;
  return usable.map((m, i) => toParam(m, i >= usable.length - imgN, tz));
}

/** 后台自动调用带多少条原文：够接上刚才的话题，又不烧钱 */
export const BG_RECENT = 20;

/** 用原始聊天记录重新整理摘要：取已经被压缩掉的最近 limit 条消息，连同现有摘要交给 Haiku 重新合并（聊天库里的原文都还在，摘要丢了的细节可以补回来）。只改摘要，不动任何消息。 */
export async function rebuildSummary(convId: string, limit = 160): Promise<number> {
  const conv = db.getConversation(convId);
  if (!conv) throw new Error("没有这条对话");
  if (!conv.summarized_upto) throw new Error("还没有压缩过的内容，不用整理");
  const old = db.messagesUpTo(conv.id, conv.summarized_upto, limit).filter((m) => m.kind !== "listen");
  if (!old.length) throw new Error("没有可整理的消息");
  const tz = userTz();
  const transcript = old
    .map((m) => `${m.role === "user" ? `${stamp(m.created_at, tz)} 她` : "你"}：${m.images.length ? "[图片] " : ""}${m.content}`)
    .join("\n")
    .slice(-60000);
  const summary = await summarize(conv.summary, transcript);
  if (!summary) throw new Error("模型没有返回摘要");
  db.setSummary(conv.id, summary, conv.summarized_upto);
  return summary.length;
}

const running = new Set<string>();

/** 回复完成后在后台检查要不要压缩旧消息；失败不影响聊天，下次再试 */
export async function maybeSummarize(convId: string): Promise<void> {
  if (running.has(convId)) return;
  const conv = db.getConversation(convId);
  if (!conv) return;
  const win = db.windowMessages(conv.id, conv.summarized_upto);
  const { max, keep } = windowSize();
  if (win.length <= max) return;

  // 保留的部分必须从 user 消息开始
  let cut = win.length - keep;
  while (cut < win.length && win[cut].role !== "user") cut++;
  if (cut <= 0 || cut >= win.length) return;
  const old = win.slice(0, cut);

  running.add(convId);
  try {
    const tz = userTz();
    const transcript = old
      .map((m) => `${m.role === "user" ? `${stamp(m.created_at, tz)} 她` : "你"}：${m.images.length ? "[图片] " : ""}${m.content}`)
      .join("\n");
    const summary = await summarize(conv.summary, transcript);
    if (summary) db.setSummary(conv.id, summary, old.at(-1)!.id);
  } catch (err) {
    console.error("summarize failed:", err);
  } finally {
    running.delete(convId);
  }
}
