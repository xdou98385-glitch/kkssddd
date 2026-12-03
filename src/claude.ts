import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { findTool, getTools } from "./tools.ts";
import { noteWebSearches, webSearchTools } from "./websearch.ts";

// 排查缓存为什么没命中：每次调用记下「工具 / 系统提示词 / 历史开头」的指纹，和上一次比，变了就打一行日志（不含任何内容，只有哈希和长度）
const fp = (x: unknown) => createHash("md5").update(typeof x === "string" ? x : JSON.stringify(x ?? null)).digest("hex").slice(0, 6);
let lastFp: Record<string, string> = {};
// 聊天用 1 小时缓存：缓存只有 5 分钟的话，她隔几分钟再回就要把 3 万 token 重写一遍（贵）。1 小时的写入贵一倍，但一小时内再聊都是读缓存（便宜 10 倍）。
// 万一 API 不认 ttl（报 400），记下来改回默认 5 分钟，不让聊天坏掉。
let ttl1hBroken = false;
function noteFingerprint(tag: string, model: string, tools: unknown, system: unknown, msgs: any[]): void {
  const cur = { tools: fp(tools), system: fp(system), first: fp(msgs[0]), n: String(msgs.length), sysLen: String(typeof system === "string" ? system.length : 0) };
  const prev = lastFp[tag + model];
  lastFp[tag + model] = JSON.stringify(cur);
  if (!prev) return;
  const p = JSON.parse(prev) as typeof cur;
  const changed = (["tools", "system", "first"] as const).filter((k) => p[k] !== cur[k]);
  if (changed.length) console.log(`cache-prefix: ${tag} 变了 [${changed.join(",")}] 系统提示词长度 ${p.sysLen}→${cur.sysLen} 消息数 ${p.n}→${cur.n}`);
}

// key 从环境变量 ANTHROPIC_API_KEY 读取，不要写进代码
const client = new Anthropic();

export interface ModelOption {
  id: string;
  label: string;
  effort?: "low" | "medium" | "high";
  fallback: boolean;
}

// 下拉框里显示的模型。Haiku 4.5 不支持 effort 参数，所以没设。
export const MODELS: ModelOption[] = [
  // effort 低了它会少调工具、凭印象回答；陪伴场景里"真的去查"比省 token 重要，所以日常模型用 high
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5（日常）", effort: "high", fallback: true },
  // 4.6 不在服务器端 fallback 的支持名单里；没传 thinking 参数时它不思考，单价比 5.5 高 50%
  { id: "claude-sonnet-4-6", label: "Sonnet 4.6（旧语气）", effort: "high", fallback: false },
  { id: "claude-opus-5-5", label: "Opus 5.5（难题）", effort: "medium", fallback: true },
  { id: "claude-haiku-4-5", label: "Haiku 4.5（便宜快）", fallback: false },
];
export const DEFAULT_MODEL = MODELS[0].id;

export function findModel(id: string): ModelOption | undefined {
  return MODELS.find((m) => m.id === id);
}

const MAX_TOOL_TURNS = 8;

/** 流式调用 Claude，遇到工具调用就执行并继续，直到它给出最终回复。 */
export async function streamChat(opts: {
  model: ModelOption;
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  signal: AbortSignal;
  onText: (delta: string) => void;
  onTool: (label: string, name: string) => void;
  effort?: "low" | "medium" | "high"; // 覆盖模型默认的 effort（模型本身不支持 effort 时无效）
  tag?: string; // 日志里标注这次调用是干嘛的（chat / proactive）
  webOnly?: boolean; // 只给联网搜索这一个工具（自己上网那一轮用：没有任何能改东西的工具）
  toolAllow?: string[]; // 只给这几个名字的工具（再加联网搜索），其余一律不给；自己上网时用来放行「只读」的几个
}): Promise<{ text: string; finalText: string; stopReason: string | null; toolsUsed: string[]; searches: { query: string; results: { title: string; url: string }[] }[] }> {
  const { model } = opts;
  const messages: Anthropic.Beta.BetaMessageParam[] = [...opts.messages];
  const toolsUsed: string[] = []; // 真正成功执行过的工具（由代码记录，不是模型自己说的）
  let text = ""; // 整条回复，含调用工具前说的话
  let finalText = ""; // 只有最后一轮（真正的回复）
  let stopReason: string | null = null;
  const searchLog: { query: string; results: { title: string; url: string }[] }[] = []; // 真实的搜索词和 Anthropic 返回的来源（不是模型自己写的）
  const used = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }; // 本次所有轮次的 token 合计
  const logUsage = () =>
    console.log(`usage: ${opts.tag ?? "chat"} ${model.id} in=${used.input} cache_read=${used.cacheRead} cache_write=${used.cacheWrite} out=${used.output}`);

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const toolList = opts.toolAllow ? getTools().filter((t) => opts.toolAllow!.includes(t.def.name)) : opts.webOnly ? [] : getTools();
    const serverTools = webSearchTools(); // 联网搜索（Anthropic 那边执行），没开或今天用完了就是空的
    noteFingerprint(opts.tag ?? "chat", model.id, [...toolList.map((t) => t.def), ...serverTools], opts.system, messages as any[]);
    const stream = client.beta.messages.stream(
      {
        model: model.id,
        max_tokens: 64000,
        // 自动缓存最后一个可缓存块：长对话每轮只需为新增内容付全价
        cache_control: (opts.tag ?? "chat") === "chat" && !ttl1hBroken ? ({ type: "ephemeral", ttl: "1h" } as any) : { type: "ephemeral" },
        ...(opts.system ? { system: opts.system } : {}),
        ...(model.effort ? { output_config: { effort: opts.effort ?? model.effort } } : {}),
        ...(toolList.length || serverTools.length ? { tools: [...toolList.map((t) => t.def), ...serverTools] } : {}),
        // 被安全分类器拒绝时，服务器自动换模型重跑
        ...(model.fallback
          ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
          : {}),
        messages,
      },
      { signal: opts.signal },
    );

    // 同一条回复里前后两轮文字之间补个空行
    let separate = text !== "";
    finalText = "";
    stream.on("text", (delta) => {
      if (separate) {
        separate = false;
        text += "\n\n";
        opts.onText("\n\n");
      }
      text += delta;
      finalText += delta;
      opts.onText(delta);
    });

    let final: Anthropic.Beta.BetaMessage;
    try {
      final = await stream.finalMessage();
    } catch (err) {
      // 用户中途停止：保留已生成的部分
      if (opts.signal.aborted) { logUsage(); return { text, finalText, stopReason: "aborted", toolsUsed, searches: searchLog }; }
      if (!ttl1hBroken && (opts.tag ?? "chat") === "chat" && /ttl|cache_control/i.test(String((err as Error)?.message))) {
        ttl1hBroken = true;
        console.log("cache: API 不接受 1 小时缓存，改回 5 分钟：" + String((err as Error).message).slice(0, 200));
        turn--;
        continue;
      }
      throw err;
    }
    used.input += final.usage.input_tokens;
    used.output += final.usage.output_tokens;
    used.cacheRead += final.usage.cache_read_input_tokens ?? 0;
    used.cacheWrite += final.usage.cache_creation_input_tokens ?? 0;
    stopReason = final.stop_reason;
    // 联网搜索：Anthropic 那边已经搜完了，这里只记次数、记下「真的搜过」、给界面一行小字
    const searches = final.usage.server_tool_use?.web_search_requests ?? 0;
    if (searches) {
      noteWebSearches(searches);
      if (!toolsUsed.includes("web_search")) toolsUsed.push("web_search");
      for (const b of final.content) if (b.type === "server_tool_use" && b.name === "web_search") opts.onTool(`搜了网页：${String((b.input as { query?: string })?.query ?? "").slice(0, 40)}`, "web_search");
    }
    {
      const queries = new Map<string, string>();
      for (const b of final.content as any[]) if (b.type === "server_tool_use" && b.name === "web_search") queries.set(String(b.id), String(b.input?.query ?? ""));
      for (const b of final.content as any[]) {
        if (b.type !== "web_search_tool_result" || !Array.isArray(b.content)) continue;
        searchLog.push({ query: queries.get(String(b.tool_use_id)) ?? "", results: b.content.filter((r: any) => r?.type === "web_search_result").map((r: any) => ({ title: String(r.title ?? ""), url: String(r.url ?? "") })) });
      }
    }
    // 服务端工具跑太久时会先停一下（pause_turn）：把已有内容原样带回，让它接着做
    if (stopReason === "pause_turn") {
      messages.push({ role: "assistant", content: final.content });
      continue;
    }
    if (stopReason !== "tool_use") break;

    // 原样带回 assistant 的完整内容（含 thinking 块），再附上工具结果
    messages.push({ role: "assistant", content: final.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of final.content) {
      if (block.type !== "tool_use") continue;
      const tool = findTool(block.name);
      try {
        if (!tool) throw new Error(`未知工具 ${block.name}`);
        opts.onTool(tool.label(block.input), block.name);
        const output = await tool.run(block.input);
        if (!toolsUsed.includes(block.name)) toolsUsed.push(block.name);
        results.push({ type: "tool_result", tool_use_id: block.id, content: output });
      } catch (err) {
        console.error(`tool ${block.name}:`, err);
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          is_error: true,
          content: err instanceof Error ? err.message : String(err),
        });
      }
    }
    messages.push({ role: "user", content: results });
  }
  logUsage();
  return { text, finalText, stopReason, toolsUsed, searches: searchLog };
}

const SUMMARY_MODEL = "claude-haiku-4-5";

/** 把旧摘要和新增的对话合并成一份新摘要（用便宜的 Haiku） */
export async function summarize(previous: string, transcript: string): Promise<string> {
  const res = await client.messages.create({
    model: SUMMARY_MODEL,
    max_tokens: 2000,
    system:
      "你负责给一段长期对话维护「滚动摘要」。把旧摘要和新增对话合并成一份更新后的摘要，用中文，不超过 800 字。" +
      "这份摘要是之后唯一能看到旧对话的地方，要让接手的人不觉得断档。按重要程度保留：" +
      "1) 她的称呼偏好、两人之间的约定、承诺、昵称和梗；2) 她的近况、情绪、正在经历的事；" +
      "3) 还没聊完的话题、待办、她提过的计划；4) 重要的具体事实（人名、日期、数字、作品名）；" +
      "5) 聊天的语气和相处方式。已经过时或解决的小事可以删掉，旧摘要里仍然重要的内容不要丢。" +
      "【时间一定要写死】新增对话里她的每条话前面有当时的日期时间。摘要里凡是涉及时间的，一律换成具体日期（比如她在 12月1日说「我今天要在私塾待一天」，要写成「12月1日她在私塾待了一天」，不要写成「她要在私塾待一天」；「明天考试」要换算成具体哪天）。绝不能让一件过去的事读起来像现在或将来的安排。" +
      "【固定安排单独成段】她的课表、作息、每周固定的事（比如星期几下午上课、几点自习）放在摘要最前面一段「固定安排」里，每次更新都原样保留，除非她明确说变了。带日期的临时计划写成「M月D日：…」，过了日期且没有后续就删掉。" +
      "不要评论，不要写成对话，只输出摘要正文。",
    messages: [
      {
        role: "user",
        content: `旧摘要：\n${previous || "（无）"}\n\n新增对话：\n${transcript}`,
      },
    ],
  });
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
}

/** 把一条回复翻成适合念出来的口语（语音用）。用日常模型的低 effort，语气比 Haiku 稳 */
export async function translateForSpeech(text: string, language: string, callMe: string): Promise<string> {
  const res = await client.messages.create({
    model: DEFAULT_MODEL,
    max_tokens: 4000,
    output_config: { effort: "low" },
    system:
      `你把一段中文翻成自然的口语 ${language}，用来做语音朗读。这段话是一个陪伴型 AI 对恋人般亲近的人说的，随意、松弛、带点毒舌，翻译要保留这个语气和人称。` +
      "忠实原意，不增不减，不加解释和引号，只输出译文。" +
      `原文里称呼她的地方（小月、新月、小k、Kay、月 等）平时统一译成 "${callMe}"；只有整段话语气正经、严肃的时候才改叫 "Kaylia"。原文没称呼她就不要凭空加名字。其他中文人名用拼音。数字和时间写成适合念出来的样子。` +
      "要念得慢一点、懒一点、随意，像半躺着跟她说话，但声音是松的、暖的，不要刻意压低嗓子，也不要一个调子到底：句子长短错落，多用逗号、破折号和省略号安排停顿，偶尔来一句很短的，用口语缩写（gonna、kinda、'cause），别写成书面语。",
    messages: [{ role: "user", content: text }],
  });
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
}

export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "API key 无效或没设置（检查 ANTHROPIC_API_KEY）";
  if (err instanceof Anthropic.RateLimitError) return "触发限流了，稍后再试";
  if (err instanceof Anthropic.APIError) return `API 错误 ${err.status}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
