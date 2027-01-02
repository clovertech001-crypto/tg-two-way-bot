/**
 * Telegram 双向客服机器人 - Cloudflare Workers 完整版
 * 作者：TG @ziixiix（https://t.me/ziixiix）
 *
 * Cloudflare 配置：
 *   BOT_TOKEN       Secret：BotFather 机器人 Token
 *   ADMIN_CHAT_ID   Variable：管理群 chat_id
 *   WEBHOOK_SECRET  Secret：与 Telegram setWebhook 的 secret_token 完全一致相当于自己设置的密钥
 *   BOT_DATA        KV 绑定名称（必须是 BOT_DATA）
 *   CAS_API_KEY     Secret（可选）：Combot CAS 反广告平台密钥，
 *                   在 combot.org 设置 → 开发者里获取；不填则
 *                   只用免密钥的 LOLS + 神膠 GKY 托底。
 *   BOT_DB          D1 绑定名称（必填）：存聊天热数据（去重、
 *                   消息对应关系、用户资料/状态、刷屏与验证
 *                   临时状态）、反广告查询缓存与解封申请记录。
 *                   未绑定时机器人拒绝处理更新（/health 报错），
 *                   不再退回 KV——KV 免费版每天仅 1000 次写入，
 *                   聊天热数据走 KV 很容易写爆；KV 只留配置、
 *                   封禁记录等低频数据。
 *
 * 管理群必须开启话题选项，并将机器人设为管理员。
 *
 * 管理命令（管理群 General 和用户专属话题均可用）：
 * 关键词过滤开启时，命中屏蔽词即永久封禁，没有单独的自动封禁
 *   开关或窗口/次数配置，需管理员手动 /unban；过滤关闭则不检测。
 *   静默封禁（/silent_ban_on、/silent_ban_off）开启时，命中封禁
 *   不发任何提醒（管理群与被封用户都不发，新用户也不建话题）；
 *   关闭时照常在话题里提醒。每次封禁都记录时间、原因与原文
 *   （ban_info:<用户ID>），/banned 分页看名单，
 *   /banned <ID或@用户名> 看详情。
 *
 * 刷屏禁言：
 *   统计用户发消息的条数（不看内容），窗口内达到次数就禁言，
 *   禁言期间消息静默丢弃。禁言时长省略 = 永久；/spam_reset 解除。
 *   默认关闭；先 /spam_set 设置规则，再 /spam_on 开启。
 *
 * 命令菜单（setMyCommands 分级注册）：
 *   普通用户（私聊/默认）只看到 /start；
 *   管理命令菜单使用 chat_administrators 作用域，仅管理群管理员可见。
 *   部署后在管理群发送 /setmenu，或访问 /setup?secret=<WEBHOOK_SECRET> 完成注册。
 *
 * 消息编辑同步：
 *   用户或管理员编辑一条已转发消息时，另一侧的机器人副本同步修改
 *   （文字、媒体说明、媒体替换均可）。对应关系在转发时写入 D1
 *   hot_kv（emap:<chatId>:<messageId>，3 天过期；
 *   读取时 D1 未命中会兜底查 KV，部署前消息的编辑同步不断）。
 *   删除消息 Telegram 不向机器人推送通知，无法同步。
 *   注意：webhook 的 allowed_updates 必须包含 edited_message，编辑事件
 *   才会推送；Worker 首次处理更新时自检并自动补齐（ensureWebhook）。
 *
 * 话题失效自愈：管理员删掉某用户话题后，该用户再发消息时机器人会
 * 识别 thread not found 报错，清掉旧映射、自动重建话题并重发，
 * 不再丢消息（思路来自用户 @zxj868 的反馈与修复稿）。
 *
 * 资料卡容错：新话题的资料卡发送失败不再中断转发（重试一次后只记
 * 日志）；验证后的扣留消息补转发逐条隔离，单条失败不连累其余。
 * 若资料卡失败是因为新话题刚建好却报 thread not found（话题在列表
 * 里存在、但 Telegram 拒绝写入），建话题时会当场删映射重建一个
 * 话题并把资料卡发进新话题，不再留下空壳话题。
 *
 * 用户主页链接：新用户会话卡片与资料更新卡片带「👤 查看用户主页」
 * 按钮（tg://user?id=<用户ID>），没有 @用户名的用户也能点开主页。
 *
 * 私聊真人验证：未验证用户（新老一视同仁）私聊时消息先扣下，机器人
 * 发带两个并排按钮的提示：「🧩 滑动验证」打开小程序验证页，只做
 * 滑块拼图（图片由 Worker 本地按种子生成 PNG，缺口横坐标只存
 * 服务端）；「🧮 答题验证」直接在聊天里答一道三数加减题
 * （a ± b ± c = ?，答案在 0–20 内，正确答案只存服务端），全程在
 * Telegram 内、不依赖外部网络（验证页在部分网络打不开时的路）。
 * 通过后永久免验证，扣下的消息自动补转发。BotFather 无需开启
 * Mini App，内联 web_app 按钮直接打开 Worker 的 /verify 页面。
 * 答错 3 次与滑块共用 60 秒冷却（vcool:），题目 5 分钟过期。
 *
 * 反广告平台拦截（/antispam 面板选强度：关闭/宽松/标准/严格）：
 *   新用户首次联系时按 TGID 查询 Combot CAS（需 CAS_API_KEY）
 *   与 LOLS（免密钥托底）两个反广告名单，命中标记按强度处置：
 *   宽松=单平台标记只在话题提醒、双平台标记才封；标准=任一
 *   标记即静默封禁（不建话题、管理群不提醒），但通知用户原因
 *   并给一次解封申诉机会（滑动验证 → 提交说明 → 管理群按钮
 *   审核，通过解封并加白名单，不通过继续封禁，机会只有一次）；
 *   严格=标准 + 已验证老用户也复查。查询结果缓存存 D1：
 *   未标记缓存 7 天，标记缓存 30 天。
 *
 * 默认屏蔽词：新部署首次启动自动写入内置默认词表并在管理群
 *   通知一次；/words 查看，/addword、/delword 自定义修改。
 *   已有词表的实例不受影响。
 *
 * 表情回应同步：管理员在话题里给用户消息点表情，用户侧原消息
 *   同步出现（显示为机器人点的）；用户点管理员消息，话题里
 *   那条同步。取消回应同样同步。webhook 的 allowed_updates
 *   必须包含 message_reaction，ensureWebhook 会自动补齐。
 */

const TG_API = "https://api.telegram.org";

const USER_HELP_TEXT = [
  "你好！请直接发送文字、图片、视频或文件，管理员收到后会尽快回复。",
].join("\n");

// 自定义欢迎语：管理群 /welcome 设置，存 KV welcome_config（JSON）；
// 支持文字（含动态表情标记）、图片、视频、动图、贴纸（可带说明文字）。
// 没设置时用上面的默认文案。旧版纯文字 welcome_text 兼容读取。
async function getWelcomeConfig(env) {
  try {
    const raw = await env.BOT_DATA.get("welcome_config");
    if (raw) {
      const cfg = JSON.parse(raw);
      if (cfg && cfg.type) return cfg;
    }
    const legacy = await env.BOT_DATA.get("welcome_text");
    if (legacy && legacy.trim()) return { type: "text", text: legacy };
  } catch {}
  return { type: "text", text: USER_HELP_TEXT };
}

async function getWelcomeText(env) {
  const cfg = await getWelcomeConfig(env);
  if (cfg.type === "multi" && Array.isArray(cfg.items)) {
    return cfg.items.map(item => item.type === "text"
      ? item.text
      : ({ photo: "[图片]", video: "[视频]", animation: "[动图]", sticker: "[贴纸]" }[item.type] || "[媒体]")
        + (item.caption ? "\n" + item.caption : "")).join("\n");
  }
  if (cfg.type === "text") return cfg.text;
  const label = { photo: "[图片]", video: "[视频]", animation: "[动图]", sticker: "[贴纸]" }[cfg.type] || "[媒体]";
  return cfg.caption ? label + "\n" + cfg.caption : label;
}

async function sendWelcome(env, chatId) {
  const cfg = await getWelcomeConfig(env);
  if (cfg.type === "multi" && Array.isArray(cfg.items)) {
    for (const item of cfg.items) {
      await sendWelcomeItem(env, chatId, item);
    }
    return;
  }
  return sendWelcomeItem(env, chatId, cfg);
}

async function sendWelcomeItem(env, chatId, cfg) {
  if (cfg.type === "text") {
    const body = { chat_id: chatId, text: cfg.text };
    if (cfg.entities && cfg.entities.length) body.entities = cfg.entities;
    return tg("sendMessage", body, env);
  }
  const method = { photo: "sendPhoto", video: "sendVideo", animation: "sendAnimation", sticker: "sendSticker" }[cfg.type];
  if (!method || !cfg.file_id) {
    return tg("sendMessage", { chat_id: chatId, text: USER_HELP_TEXT }, env);
  }
  const body = { chat_id: chatId, [cfg.type]: cfg.file_id };
  if (cfg.caption) {
    body.caption = cfg.caption;
    if (cfg.caption_entities && cfg.caption_entities.length) body.caption_entities = cfg.caption_entities;
  }
  return tg(method, body, env);
}

const ADMIN_HELP_TEXT = [
  "机器人管理指令：",
  "",
  "/ban - 封禁该用户",
  "/unban - 解除封禁",
  "/del - 回复发错的消息删除（两边都删）",
  "/clear - 清空该用户侧能删的消息",
  "/ban_clear - 封禁并清空该用户侧消息",
  "/words - 查看使用屏蔽词",
  "/addword 关键词 - 添加屏蔽词",
  "/delword 关键词 - 删除屏蔽词",
  "",
  "/filter_on - 开启过滤",
  "/filter_off - 关闭过滤",
  "/silent_ban_on - 开启静默封禁",
  "/silent_ban_off - 关闭静默封禁",
  "",
  "/antispam - 反广告拦截设置🔰",
  "/banned - 封禁名单+ID/用户名查看详情",
  "",
  "/whitelist - 白名单/豁免",
  "/whitelist_add ID/用户名 - 加入白名单",
  "/whitelist_del ID/用户名 - 移出白名单",
  "",
  "/spam_set 1m 5 10m - 设置刷屏禁言规则",
  "/spam_reset - 清空计数/解除禁言",
  "/spam_on - 开启刷屏禁言",
  "/spam_off - 关闭刷屏禁言",
  "",
  "/stats - 统计与设置",
  "/help - 查看所有指令",
  "/ping - 检查状态",
  "/setmenu - 刷新菜单",
  "/welcome - 自定义欢迎语",
  "",
  "时间单位支持s、m、h、d，例如 1m、10m、1h。"
].join("\n");

// 普通用户可见的命令（私聊与默认菜单）：只有 /start，/help 已去掉。
const USER_COMMANDS = [
  { command: "start", description: "开始使用" }
];

// 管理命令全集：用于菜单注册、私聊侧拦截与命令识别。
const ADMIN_COMMANDS = [
  { command: "stats", description: "统计与设置" },
  { command: "ban", description: "封禁该用户" },
  { command: "unban", description: "解除封禁" },
  { command: "del", description: "回复发错的消息删除" },
  { command: "clear", description: "清空该用户侧消息" },
  { command: "ban_clear", description: "封禁并清空消息" },
  { command: "words", description: "查看使用屏蔽词" },
  { command: "addword", description: "添加屏蔽词" },
  { command: "delword", description: "删除屏蔽词" },
  { command: "filter_on", description: "开启过滤" },
  { command: "filter_off", description: "关闭过滤" },
  { command: "silent_ban_on", description: "开启静默封禁" },
  { command: "silent_ban_off", description: "关闭静默封禁" },
  { command: "antispam", description: "反广告拦截设置🔰" },
  { command: "banned", description: "封禁名单+ID/用户名查看详情" },
  { command: "whitelist", description: "白名单/豁免" },
  { command: "whitelist_add", description: "加入白名单" },
  { command: "whitelist_del", description: "移出白名单" },
  { command: "welcome", description: "自定义欢迎语" },
  { command: "spam_set", description: "设置刷屏禁言规则" },
  { command: "spam_reset", description: "清空计数/解除禁言" },
  { command: "spam_on", description: "开启刷屏禁言" },
  { command: "spam_off", description: "关闭刷屏禁言" },
  { command: "help", description: "查看所有指令" },
  { command: "ping", description: "检查状态" },
  { command: "setmenu", description: "刷新菜单" }
];

const ADMIN_COMMAND_NAMES = new Set([
  ...ADMIN_COMMANDS.map(item => "/" + item.command),
  // 已移除/合并的旧管理命令，私聊侧同样拦截，不转发给管理员。
  "/autoban", "/autoban_set", "/autoban_reset", "/autoban_on", "/autoban_off", "/spam"
]);

// 命令菜单版本号：改动 USER_COMMANDS / ADMIN_COMMANDS 后改这个值，
// Worker 下次冷启动时自动重新注册菜单，不用手动跑 /setmenu。
const MENU_VERSION = "2027-01-02-ban-clear";

async function ensureMenuRegistered(env) {
  try {
    const current = await env.BOT_DATA.get("menu_version");
    if (current === MENU_VERSION) return;
    await registerCommands(env);
    await env.BOT_DATA.put("menu_version", MENU_VERSION);
  } catch (e) {
    console.error("ensureMenuRegistered failed:", e?.message || String(e));
  }
}

// 分级注册命令菜单：管理员菜单使用 chat_administrators 作用域，
// 只有管理群的创建者/管理员能看到；普通用户在任何位置只看到 /start。
async function registerCommands(env) {
  const adminId = adminChatId(env);
  await tg("setMyCommands", { commands: USER_COMMANDS, scope: { type: "default" } }, env);
  await tg("setMyCommands", { commands: USER_COMMANDS, scope: { type: "all_private_chats" } }, env);
  await tg("setMyCommands", { commands: USER_COMMANDS, scope: { type: "chat", chat_id: adminId } }, env);
  await tg("setMyCommands", { commands: ADMIN_COMMANDS, scope: { type: "chat_administrators", chat_id: adminId } }, env);
  // 机器人简介（顶部「它能做什么」）不在代码里设置，去 @BotFather 改，
  // 刷新菜单不会覆盖。欢迎语是 /start 的回复，用 /welcome 自定义，两者独立。
  return { userCommands: USER_COMMANDS.length, adminCommands: ADMIN_COMMANDS.length };
}

// Webhook 自检：edited_message 必须在 allowed_updates 里，编辑事件才会
// 推送到 Worker。历史上设置 webhook 时若只订阅了 message，编辑同步就
// 永远收不到事件。这里在首次处理更新时检查一次，发现缺失就用当前
// 注册的 URL 和现有密钥重新 setWebhook 补齐，不改变任何其他配置。
let webhookEnsured = false;

async function ensureWebhook(env) {
  try {
    const info = await tg("getWebhookInfo", {}, env);
    const allowed = info?.allowed_updates;
    // allowed_updates 不存在 = Telegram 推送全部类型，无需处理。
    if (!info?.url || !Array.isArray(allowed) ||
        (allowed.includes("edited_message") && allowed.includes("message_reaction"))) return;
    await tg("setWebhook", {
      url: info.url,
      secret_token: env.WEBHOOK_SECRET,
      allowed_updates: ["message", "edited_message", "callback_query", "message_reaction"],
      drop_pending_updates: false
    }, env);
    console.log("Webhook allowed_updates fixed: edited_message/message_reaction added");
  } catch (error) {
    console.error("ensureWebhook failed:", error?.message || String(error));
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    selfOrigin = url.origin;

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      if (!env.BOT_DB) {
        return new Response(
          "Worker configuration incomplete: BOT_DB (D1) binding is required",
          { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      return new Response("Telegram two-way bot is running", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }

    if (request.method === "GET" && url.pathname === "/debug") {
      return Response.json({
        worker: "telegram-two-way-bot",
        hasBotToken: Boolean(env.BOT_TOKEN),
        hasAdminChatId: Boolean(env.ADMIN_CHAT_ID),
        hasWebhookSecret: Boolean(env.WEBHOOK_SECRET),
        hasKvBinding: Boolean(env.BOT_DATA),
        hasD1Binding: Boolean(env.BOT_DB)
      });
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID || !env.WEBHOOK_SECRET || !env.BOT_DATA || !env.BOT_DB) {
        return new Response("Worker configuration incomplete", { status: 500 });
      }
      if (url.searchParams.get("secret") !== env.WEBHOOK_SECRET) {
        return new Response("Forbidden", { status: 403 });
      }
      try {
        const result = await registerCommands(env);
        return Response.json({ ok: true, ...result });
      } catch (error) {
        return Response.json({ ok: false, error: error?.message || String(error) }, { status: 500 });
      }
    }

    if (url.pathname === "/verify" && request.method === "GET") {
      return new Response(VERIFY_PAGE_HTML, {
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }

    if (url.pathname === "/verify/img" && request.method === "GET") {
      if (!env.BOT_DATA || !env.BOT_DB) return new Response("Worker configuration incomplete: BOT_DB (D1) binding is required", { status: 500 });
      return handleVerifyImg(url, env);
    }

    if (url.pathname === "/verify/challenge" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifyChallenge(request, env);
    }

    if (url.pathname === "/verify/toquiz" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifyToQuiz(request, env);
    }

    if (url.pathname === "/verify/submit" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifySubmit(request, env, ctx);
    }

    if (request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID || !env.WEBHOOK_SECRET || !env.BOT_DATA || !env.BOT_DB) {
      console.error("Missing Worker configuration");
      return new Response("Worker configuration incomplete", { status: 500 });
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (suppliedSecret !== env.WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    if (!webhookEnsured) {
      webhookEnsured = true;
      await ensureWebhook(env);
      await ensureMenuRegistered(env);
      await ensureDefaultWords(env);
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    // Webhook 去重：Telegram 在响应超时或连接异常时会重发同一条 update。
    // 没有去重时同一条用户消息会被处理两次；话题删除后重建要调好几
    // 次 Telegram 接口、响应慢，重发更容易撞上，两次处理会各自重建
    // 一个话题（2026-12-10 实测：删话题后用户发 1 条消息冒出两个话题）。
    // 先记再处理，24 小时过期；处理中途异常也照常返回 200，Telegram
    // 不会因此重发，所以先记不会丢消息。
    if (update.update_id != null && !update.message_reaction) {
      // D1 原子去重；D1 故障 fail-open，不退回 KV 写。
      if (!(await claimUpdate(env, update.update_id))) {
        return new Response("OK", { status: 200 });
      }
    }

    try {
      if (update.message) {
        await handleMessage(update.message, env, ctx);
      }

      if (update.edited_message) {
        await handleEditedMessage(update.edited_message, env);
      }

      if (update.callback_query) {
        await handleCallbackQuery(update.callback_query, env, ctx);
      }

      if (update.message_reaction) {
        await handleMessageReaction(update.message_reaction, env);
      }
      return new Response("OK", { status: 200 });
    } catch (error) {
      console.error("Update processing failed:", error?.stack || error?.message || String(error));
      // 返回 200，避免 Telegram 因单条异常更新持续重试；详细错误查看 Worker Logs。
      return new Response("OK", { status: 200 });
    }
  }
};

async function tg(method, body, env) {
  const response = await fetch(`${TG_API}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Telegram ${method}: invalid response (${response.status})`);
  }

  if (!response.ok || !data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description || response.status}`);
  }
  // 记录机器人发给用户的每条消息 ID（umsg:<userId>:<messageId>，3 天过期），
  // 资料卡「清空用户」时批量删除用户侧能删的消息（48 小时内）。
  try {
    const sendMethods = ["sendMessage", "sendPhoto", "sendVideo", "sendAnimation",
      "sendSticker", "sendDocument", "sendAudio", "sendVoice",
      "copyMessage", "forwardMessage"];
    if (sendMethods.includes(method) && Number(body?.chat_id) > 0
        && data.result?.message_id) {
      await hotPut(env, `umsg:${body.chat_id}:${data.result.message_id}`,
        "1", 3 * 24 * 3600);
    }
  } catch {}
  return data.result;
}

function adminChatId(env) {
  const id = Number(env.ADMIN_CHAT_ID);
  if (!Number.isSafeInteger(id)) {
    throw new Error("ADMIN_CHAT_ID 必须是数字形式的群组 chat_id");
  }
  return id;
}

function displayName(user) {
  return [user.first_name, user.last_name].filter(Boolean).join(" ") || "未设置昵称";
}

function usernameText(user) {
  return user.username ? `@${user.username}` : "未设置";
}

// ---------- 存储层：D1 热数据 + KV 低频/兜底 ----------
// 聊天热路径（每条消息必写：去重、emap、资料、刷屏、验证临时
// 状态）走 D1；KV 只留配置、封禁记录等低频数据与回滚同步。
// BOT_DB 为必填绑定（入口已拦截未绑定情况）；旧 KV 数据只在
// 迁移回填时读，不再往 KV 写聊天热数据。
// 表：hot_kv(key,value,expires_at) 镜像 KV 临时键；
// user_state 一行一个用户（资料/验证/封禁/话题/禁言/申诉状态），
// kv_backfilled=1 表示已把旧 KV 状态合并进来，之后不再读 KV。
function useD1Sync(env) {
  return Boolean(env?.BOT_DB);
}

async function d1Available(env) {
  if (!useD1Sync(env)) return false;
  if (d1Ready) return true;
  return ensureD1(env);
}

// 配置内存缓存：屏蔽词/开关/强度/刷屏规则每条消息都要读，
// 缓存 45 秒，管理员命令改配置时主动失效本 isolate 的缓存。
const CONFIG_CACHE_TTL_MS = 45 * 1000;
const configCaches = new WeakMap();

async function cachedConfig(env, key, loader) {
  let map = configCaches.get(env);
  if (!map) {
    map = new Map();
    configCaches.set(env, map);
  }
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < CONFIG_CACHE_TTL_MS) return hit.value;
  const value = await loader();
  map.set(key, { at: Date.now(), value });
  return value;
}

function invalidateConfig(env, key) {
  const map = configCaches.get(env);
  if (!map) return;
  if (key) map.delete(key);
  else map.clear();
}

// hot_kv 过期清理：每 32 次热写入顺带删一批过期行，不加 cron。
let hotWriteCount = 0;
async function maybeCleanupHotKv(env) {
  hotWriteCount += 1;
  if (hotWriteCount % 32 !== 0) return;
  try {
    await env.BOT_DB.prepare(
      "DELETE FROM hot_kv WHERE key IN (" +
      "SELECT key FROM hot_kv WHERE expires_at IS NOT NULL AND expires_at <= ? " +
      "ORDER BY expires_at LIMIT 100)"
    ).bind(Date.now()).run();
  } catch {}
}

// 过渡期兜底读 KV 的键前缀：部署前写入 KV 的 emap/验证临时
// 状态在 D1 未命中时仍能读到；hotDelete 会连 KV 一起删，
// 避免旧值在删除后被兜底读复活。
const HOT_KV_FALLBACK_PREFIXES = [
  "emap:", "vhold:", "vprompt", "vquiz", "vchal", "vfail:",
  "vcool:", "spam:", "aswarn:", "asnotice:", "startnotice:", "topic_rebuilt_at:"
];

async function hotGet(env, key) {
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT value, expires_at FROM hot_kv WHERE key = ?"
      ).bind(key).first();
      if (row) {
        if (row.expires_at != null && Number(row.expires_at) <= Date.now()) return null;
        return row.value;
      }
    } catch (e) {
      console.error("hotGet D1 failed:", key, e?.message || String(e));
    }
  }
  if (HOT_KV_FALLBACK_PREFIXES.some(prefix => key.startsWith(prefix))) {
    try {
      return await env.BOT_DATA.get(key);
    } catch {
      return null;
    }
  }
  return null;
}

async function hotPut(env, key, value, ttlSeconds) {
  const expiresAt = ttlSeconds ? Date.now() + ttlSeconds * 1000 : null;
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, " +
        "expires_at = excluded.expires_at"
      ).bind(key, String(value), expiresAt).run();
      await maybeCleanupHotKv(env);
      return true;
    } catch (e) {
      // D1 写失败不再退回 KV 写：KV 写额度太小，宁可丢一条
      // 临时映射（编辑/表情同步少一次），也不烧 KV 额度。
      console.error("hotPut D1 failed:", key, e?.message || String(e));
    }
  }
  return false;
}

async function hotDelete(env, key) {
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key = ?").bind(key).run();
    } catch (e) {
      console.error("hotDelete D1 failed:", key, e?.message || String(e));
    }
  }
  // 连 KV 旧键一起删，防止过渡期兜底读把已删状态读回来。
  try {
    await env.BOT_DATA.delete(key);
  } catch {}
}

// Webhook 去重：D1 原子 INSERT OR IGNORE，changes=0 即重复。
// D1 故障时 fail-open 放行，不把正常消息误判为重复丢掉。
async function claimUpdate(env, updateId) {
  const key = `update_seen:${updateId}`;
  const now = Date.now();
  if (await d1Available(env)) {
    try {
      const results = await env.BOT_DB.batch([
        env.BOT_DB.prepare(
          "DELETE FROM hot_kv WHERE key = ? AND expires_at IS NOT NULL AND expires_at <= ?"
        ).bind(key, now),
        env.BOT_DB.prepare(
          "INSERT OR IGNORE INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?)"
        ).bind(key, "1", now + 86400 * 1000)
      ]);
      await maybeCleanupHotKv(env);
      return Number(results?.[1]?.meta?.changes ?? 1) > 0;
    } catch (e) {
      console.error("claimUpdate D1 failed, fail-open:", e?.message || String(e));
      return true;
    }
  }
  // 无 D1 时入口已拦截；走到这里说明 D1 暂时不可用，
  // fail-open 放行，不退回 KV 写去重记录。
  return true;
}

function parseProfileRaw(raw) {
  try {
    const profile = typeof raw === "string" ? JSON.parse(raw) : raw;
    return profile && typeof profile === "object" ? profile : null;
  } catch {
    return null;
  }
}

const USER_STATE_FIELDS = {
  profile: ["profile", value => value == null ? null : JSON.stringify(value)],
  username: ["username", value => value || null],
  verified: ["verified", value => value ? 1 : 0],
  banned: ["banned", value => value ? 1 : 0],
  topicClosed: ["topic_closed", value => value ? 1 : 0],
  topicThreadId: ["topic_thread_id", value => value == null ? null : Number(value)],
  mutedUntil: ["muted_until", value => Number(value) || 0],
  appealState: ["appeal_state", value => value || null],
  appealStateExpiresAt: ["appeal_state_expires_at", value => value == null ? null : Number(value)],
  aswhite: ["aswhite", value => value ? 1 : 0],
  kvBackfilled: ["kv_backfilled", value => value ? 1 : 0]
};

// user_state 部分更新（upsert）；失败只记日志返回 false，
// 调用方对资料等关键数据自行兜底写 KV。
async function updateUserState(env, userId, fields, state = null) {
  const entries = Object.entries(USER_STATE_FIELDS)
    .filter(([name]) => Object.prototype.hasOwnProperty.call(fields, name));
  if (!entries.length) return true;
  if (!(await d1Available(env))) return false;
  const columns = entries.map(([, [column]]) => column);
  const values = entries.map(([name, [, convert]]) => convert(fields[name]));
  const sql =
    `INSERT INTO user_state (user_id, ${columns.join(", ")}, updated_at) ` +
    `VALUES (${["?", ...columns.map(() => "?"), "?"].join(", ")}) ` +
    "ON CONFLICT(user_id) DO UPDATE SET " +
    columns.map(column => `${column} = excluded.${column}`).join(", ") +
    ", updated_at = excluded.updated_at";
  try {
    await env.BOT_DB.prepare(sql)
      .bind(String(userId), ...values, Date.now()).run();
  } catch (e) {
    console.error("updateUserState failed:", userId, e?.message || String(e));
    return false;
  }
  if (state) {
    for (const [name] of entries) state[name] = fields[name];
  }
  return true;
}

function stateFromParts(userId, parts) {
  const now = Date.now();
  const appealState = parts.appealState &&
    (!parts.appealStateExpiresAt || parts.appealStateExpiresAt > now)
    ? parts.appealState : null;
  return {
    userId: String(userId),
    profile: parts.profile || null,
    username: parts.username || "",
    verified: Boolean(parts.verified),
    banned: Boolean(parts.banned),
    topicClosed: Boolean(parts.topicClosed),
    topicThreadId: parts.topicThreadId ? Number(parts.topicThreadId) : null,
    mutedUntil: Number(parts.mutedUntil) || 0,
    appealState,
    appealStateExpiresAt: appealState ? (parts.appealStateExpiresAt || null) : null,
    aswhite: Boolean(parts.aswhite),
    heldRaw: parts.heldRaw || null,
    aswarnRaw: parts.aswarnRaw || null
  };
}

async function readLegacyUserState(env, userId) {
  const get = async key => {
    try {
      return await env.BOT_DATA.get(key);
    } catch {
      return null;
    }
  };
  const [verified, ban, topicClosed, profileRaw, userTopic, muted,
    appealState, aswhite, held, aswarn] = await Promise.all([
    get(`verified:${userId}`), get(`ban:${userId}`),
    get(`topic_closed:${userId}`), get(`profile:${userId}`),
    get(`user_topic:${userId}`), get(`muted:${userId}`),
    get(`appeal_state:${userId}`), get(`aswhite:${userId}`),
    get(`vhold:${userId}`), get(`aswarn:${userId}`)
  ]);
  const profile = parseProfileRaw(profileRaw);
  let mutedUntil = 0;
  if (muted === "perm") mutedUntil = -1;
  else if (muted && Number(muted) > Date.now()) mutedUntil = Number(muted);
  return {
    profile,
    username: String(profile?.username || "").toLowerCase(),
    verified: verified === "1",
    banned: ban === "1",
    topicClosed: topicClosed === "1",
    topicThreadId: userTopic ? Number(userTopic) : null,
    mutedUntil,
    appealState: appealState || null,
    appealStateExpiresAt: appealState ? Date.now() + 3600 * 1000 : null,
    aswhite: aswhite === "1",
    heldRaw: held || null,
    aswarnRaw: aswarn || null
  };
}

// 入站一次查询拿到用户全部状态（user_state 一行 + 扣留/提醒
// 两个 hot_kv 左连接）。首次触达时把旧 KV 状态合并回填，
// 之后 kv_backfilled=1，热路径零 KV 读。无 D1 返回 null，
// 调用方走原 KV 逻辑；D1 查询故障时用 KV 旧键拼状态兜底。
async function loadUserState(env, userId) {
  userId = String(userId);
  if (!(await d1Available(env))) return null;
  let row = null;
  try {
    row = await env.BOT_DB.prepare(
      "SELECT u.profile, u.username, u.verified, u.banned, u.topic_closed, " +
      "u.topic_thread_id, u.muted_until, u.appeal_state, " +
      "u.appeal_state_expires_at, u.aswhite, u.kv_backfilled, " +
      "h1.value AS held_value, h1.expires_at AS held_expires_at, " +
      "h2.value AS aswarn_value, h2.expires_at AS aswarn_expires_at " +
      "FROM (SELECT ? AS base_id) base " +
      "LEFT JOIN user_state u ON u.user_id = base.base_id " +
      "LEFT JOIN hot_kv h1 ON h1.key = 'vhold:' || base.base_id " +
      "LEFT JOIN hot_kv h2 ON h2.key = 'aswarn:' || base.base_id"
    ).bind(userId).first();
  } catch (e) {
    console.error("loadUserState D1 failed, fallback KV:", e?.message || String(e));
    return stateFromParts(userId, await readLegacyUserState(env, userId));
  }
  const now = Date.now();
  const heldRaw = row?.held_value &&
    (row.held_expires_at == null || Number(row.held_expires_at) > now)
    ? row.held_value : null;
  const aswarnRaw = row?.aswarn_value &&
    (row.aswarn_expires_at == null || Number(row.aswarn_expires_at) > now)
    ? row.aswarn_value : null;
  const fromRow = {
    profile: parseProfileRaw(row?.profile),
    username: row?.username || "",
    verified: Number(row?.verified) === 1,
    banned: Number(row?.banned) === 1,
    topicClosed: Number(row?.topic_closed) === 1,
    topicThreadId: row?.topic_thread_id ? Number(row.topic_thread_id) : null,
    mutedUntil: Number(row?.muted_until) || 0,
    appealState: row?.appeal_state || null,
    appealStateExpiresAt: row?.appeal_state_expires_at
      ? Number(row.appeal_state_expires_at) : null,
    aswhite: Number(row?.aswhite) === 1,
    heldRaw,
    aswarnRaw
  };
  if (Number(row?.kv_backfilled) === 1) return stateFromParts(userId, fromRow);

  const legacy = await readLegacyUserState(env, userId);
  const merged = {
    profile: fromRow.profile || legacy.profile,
    username: fromRow.username || legacy.username,
    verified: fromRow.verified || legacy.verified,
    banned: fromRow.banned || legacy.banned,
    topicClosed: fromRow.topicClosed || legacy.topicClosed,
    topicThreadId: fromRow.topicThreadId || legacy.topicThreadId,
    mutedUntil: fromRow.mutedUntil !== 0 ? fromRow.mutedUntil : legacy.mutedUntil,
    appealState: fromRow.appealState || legacy.appealState,
    appealStateExpiresAt: fromRow.appealState
      ? fromRow.appealStateExpiresAt : legacy.appealStateExpiresAt,
    aswhite: fromRow.aswhite || legacy.aswhite,
    heldRaw: fromRow.heldRaw || legacy.heldRaw,
    aswarnRaw: fromRow.aswarnRaw || legacy.aswarnRaw
  };
  if (!fromRow.heldRaw && legacy.heldRaw) {
    await hotPut(env, `vhold:${userId}`, legacy.heldRaw, 86400);
  }
  if (!fromRow.aswarnRaw && legacy.aswarnRaw) {
    await hotPut(env, `aswarn:${userId}`, legacy.aswarnRaw, 86400);
  }
  await updateUserState(env, userId, { ...merged, kvBackfilled: true });
  return stateFromParts(userId, merged);
}

async function getProfile(env, userId, state = null) {
  if (state?.profile) return state.profile;
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT profile FROM user_state WHERE user_id = ?"
      ).bind(String(userId)).first();
      const profile = parseProfileRaw(row?.profile);
      if (profile) return profile;
    } catch (e) {
      console.error("getProfile D1 failed:", e?.message || String(e));
    }
  }
  try {
    return parseProfileRaw(await env.BOT_DATA.get(`profile:${userId}`));
  } catch {
    return null;
  }
}

// 话题 -> 用户反查：D1 user_state 优先，KV topic_user 兜底并回填。
async function getTopicUser(env, threadId) {
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT user_id FROM user_state WHERE topic_thread_id = ? " +
        "ORDER BY updated_at DESC LIMIT 1"
      ).bind(Number(threadId)).first();
      if (row?.user_id) return String(row.user_id);
    } catch (e) {
      console.error("getTopicUser D1 failed:", e?.message || String(e));
    }
  }
  let userId = null;
  try {
    userId = await env.BOT_DATA.get(`topic_user:${threadId}`);
  } catch {}
  if (userId && useD1Sync(env)) {
    await updateUserState(env, userId, { topicThreadId: Number(threadId) });
  }
  return userId ? String(userId) : null;
}

// 注册用户数：D1 资料与 KV 旧资料按 ID 去重合并，避免迁移后变小。
async function countRegisteredUsers(env) {
  const ids = new Set();
  let cursor;
  do {
    const page = await env.BOT_DATA.list({
      prefix: "profile:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });
    for (const item of page.keys) ids.add(item.name.slice("profile:".length));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (await d1Available(env)) {
    try {
      const { results } = await env.BOT_DB.prepare(
        "SELECT user_id FROM user_state WHERE profile IS NOT NULL"
      ).all();
      for (const row of results || []) ids.add(String(row.user_id));
    } catch (e) {
      console.error("countRegisteredUsers D1 failed:", e?.message || String(e));
    }
  }
  return ids.size;
}

// 申诉状态：D1 user_state 为准，低频同步一份到 KV 保回滚。
async function setAppealState(env, userId, value, state = null) {
  const expiresAt = value ? Date.now() + 3600 * 1000 : null;
  if (useD1Sync(env)) {
    await updateUserState(env, userId,
      { appealState: value, appealStateExpiresAt: expiresAt }, state);
  }
  try {
    if (value) {
      await env.BOT_DATA.put(`appeal_state:${userId}`, value,
        { expirationTtl: 3600 });
    } else {
      await env.BOT_DATA.delete(`appeal_state:${userId}`);
    }
  } catch {}
  if (state) {
    state.appealState = value;
    state.appealStateExpiresAt = expiresAt;
  }
}

async function getAppealState(env, userId, state = null) {
  if (state) return state.appealState;
  const loaded = await loadUserState(env, userId);
  if (loaded) return loaded.appealState;
  try {
    return await env.BOT_DATA.get(`appeal_state:${userId}`);
  } catch {
    return null;
  }
}

// 验证通过打标：KV verified: 低频同步一份保回滚，D1 为准。
async function markVerified(env, userId, state = null) {
  try {
    await env.BOT_DATA.put(`verified:${userId}`, "1");
  } catch {}
  await updateUserState(env, userId, { verified: true }, state);
  if (state) state.verified = true;
}

async function saveProfile(user, env, state = null) {
  const id = String(user.id);
  const profile = {
    id,
    firstName: user.first_name || "",
    lastName: user.last_name || "",
    username: user.username || "",
    display: displayName(user),
    updatedAt: Date.now()
  };

  if (!state) state = await loadUserState(env, id);
  const old = state?.profile || null;
  const changed = !old ||
    old.display !== profile.display ||
    old.username !== profile.username;
  const usernameLower = profile.username.toLowerCase();
  // 资料没变就不写：热路径每条消息零写入。
  if (!old || changed || (state && state.username !== usernameLower)) {
    const ok = await updateUserState(env, id,
      { profile, username: usernameLower }, state);
    if (!ok) {
      // D1 写失败兜底写 KV，资料不丢。
      try {
        if (old?.username &&
            old.username.toLowerCase() !== usernameLower) {
          await env.BOT_DATA.delete(`username:${old.username.toLowerCase()}`);
        }
        if (profile.username) {
          await env.BOT_DATA.put(`username:${usernameLower}`, id);
        }
        await env.BOT_DATA.put(`profile:${id}`, JSON.stringify(profile));
      } catch {}
    }
  } else if (state) {
    state.profile = profile;
  }
  return { profile, changed, isNew: !old };
}

// 用户主页按钮：tg://user?id= 链接按用户 ID 打开主页，
// 没有设置 @用户名的用户也能点开（t.me 链接对这类用户不存在）。
function profileButton(userId) {
  return {
    inline_keyboard: [[
      { text: "👤 查看用户主页", url: `tg://user?id=${userId}` }
    ]]
  };
}

// 用户资料卡四按钮：加入白名单 / 用户主页 / 拉黑用户 / 清空用户。
// 主页按钮遇隐私受限用户会被 Telegram 拒绝，整卡走无按钮兜底。
function userCardButtons(userId) {
  return {
    inline_keyboard: [
      [
        { text: "加入白名单", callback_data: `card:wl:${userId}` },
        { text: "用户主页", url: `tg://user?id=${userId}` }
      ],
      [
        { text: "拉黑用户", callback_data: `card:ban:${userId}` },
        { text: "清空用户", callback_data: `card:clear:${userId}` }
      ]
    ]
  };
}

// 清空用户：删除用户侧聊天里能删的全部消息（机器人发的 + 用户发的，
// 48 小时内；更早的 Telegram 不让机器人删）。消息 ID 来自 umsg 记录
// 与 emap 映射（覆盖记录功能上线前的转发副本）。返回尝试删除条数。
async function clearUserMessages(userId, env) {
  const ids = new Set();
  // 只收 48 小时内的记录：emap/umsg 存 3 天，expires_at 减 1 天
  // 之后即消息满 48 小时。混入超龄 ID 会让整批 deleteMessages 失败，
  // 一条都删不掉（2027-01-02 实测）。
  const cutoff = Date.now() + 24 * 3600 * 1000;
  try {
    const rows = await env.BOT_DB.prepare(
      "SELECT key FROM hot_kv WHERE (key LIKE ? OR key LIKE ?) " +
      "AND (expires_at IS NULL OR expires_at > ?)"
    ).bind(`umsg:${userId}:%`, `emap:${userId}:%`, cutoff).all();
    for (const row of rows.results || []) {
      const mid = Number(String(row.key).split(":").pop());
      if (mid) ids.add(mid);
    }
    const copies = await env.BOT_DB.prepare(
      "SELECT value FROM hot_kv WHERE key LIKE ? AND value LIKE ? " +
      "AND (expires_at IS NULL OR expires_at > ?)"
    ).bind("emap:%", `%"c":${userId}%`, cutoff).all();
    for (const row of copies.results || []) {
      try {
        const target = JSON.parse(row.value);
        if (Number(target.c) === Number(userId) && target.m) ids.add(Number(target.m));
      } catch {}
    }
  } catch (e) {
    console.error("clearUserMessages collect failed:", e?.message || String(e));
  }
  // 记录功能上线前的机器人消息（欢迎语等）没有 ID 记录：私聊消息 ID
  // 连续，在最近记录的 ID 区间内补扫（往前多扫 50 个盖住欢迎语），
  // 不存在的自动跳过。不能大范围扫：混入超龄消息会让整批失败、
  // 逐条重试几百次，指令半天没反应（2027-01-02 实测）。
  if (ids.size) {
    const maxId = Math.max(...ids);
    const minId = Math.min(...ids);
    for (let mid = Math.max(1, minId - 50); mid <= maxId; mid++) ids.add(mid);
  }
  const list = [...ids].sort((a, b) => a - b);
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100);
    try {
      await tg("deleteMessages", {
        chat_id: Number(userId), message_ids: batch
      }, env);
    } catch (e) {
      // 整批失败（混有超龄/不可删消息）时逐条删，能删多少算多少。
      console.error("clearUserMessages batch failed, retrying singly:",
        e?.message || String(e));
      for (const mid of batch) {
        try {
          await tg("deleteMessage", {
            chat_id: Number(userId), message_id: mid
          }, env);
        } catch {}
      }
    }
  }
  try {
    await env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key LIKE ?")
      .bind(`umsg:${userId}:%`).run();
  } catch {}
  return list.length;
}

async function getTopicForUser(userId, user, env, state = null) {
  if (state?.topicThreadId) return Number(state.topicThreadId);
  if (!state) {
    state = await loadUserState(env, userId);
    if (state?.topicThreadId) return Number(state.topicThreadId);
  }
  const key = `user_topic:${userId}`;

  const title = `${displayName(user)} · ${userId}`.slice(0, 120);
  const info = [
    "📩 新用户会话",
    `昵称：${displayName(user)}`,
    `用户名：${usernameText(user)}`,
    `用户 ID：${userId}`,
    "",
    "直接在本话题内回复，即可发送给用户。",
    "管理命令也可在本话题或 General 中使用。"
  ].join("\n");

  // 建一个新话题、保存映射并发送资料卡，返回话题 ID 与发卡结果。
  // 映射低频同步写 KV（保回滚与 topic_user 反查兜底），D1 为准。
  const createAndCard = async () => {
    let topic;
    try {
      topic = await tg("createForumTopic", {
        chat_id: adminChatId(env),
        name: title
      }, env);
    } catch (e) {
      // 建话题撞上 Telegram 临时错误时隔一秒重试一次（2026-12-02 实测：
      // 验证回放时建话题失败，导致该用户整批扣留消息卡死）。
      console.error("createForumTopic failed, retrying once", userId, e && e.message);
      await new Promise(r => setTimeout(r, 1200));
      topic = await tg("createForumTopic", {
        chat_id: adminChatId(env),
        name: title
      }, env);
    }
    await env.BOT_DATA.put(key, String(topic.message_thread_id));
    await env.BOT_DATA.put(`topic_user:${topic.message_thread_id}`, String(userId));
    await updateUserState(env, userId,
      { topicThreadId: Number(topic.message_thread_id) }, state);
    const card = await sendTopicInfoCard(userId, info, env, topic.message_thread_id);
    return { threadId: topic.message_thread_id, card };
  };

  let created = await createAndCard();
  if (!created.card.ok && created.card.missing) {
    // 幽灵话题：话题刚建好、在列表里能看到，但 Telegram 往里发消息却
    // 报 thread not found，资料卡两次都发不进去。这种话题留着只是
    // 空壳，当场删掉映射重建一个（最多一次），把卡发进新话题；
    // 第二个话题的发卡结果不再触发重建，后续转发自带失效自愈兜底。
    console.warn(`[topic] ghost topic ${created.threadId} for user ${userId}, recreating once`);
    await env.BOT_DATA.delete(`topic_user:${created.threadId}`);
    await env.BOT_DATA.delete(key);
    await updateUserState(env, userId, { topicThreadId: null }, state);
    created = await createAndCard();
  }
  return created.threadId;
}

// 话题资料卡：发送失败绝不能中断建话题/转发主流程（2026-11-30 实测：
// 新用户验证通过后集中补转发时，发卡撞上临时故障会让整个话题永久
// 缺卡，后续消息又都正常转发，管理员还以为功能坏了）。失败重试一次，
// 再失败只记日志——消息转发优先，卡片只是锦上添花。
// 返回值：成功为 { ok: true }；两次都失败为 { ok: false, missing }，
// missing 表示最后一次失败属于 thread not found 类错误（话题不存在
// 或刚建好不可写），建话题方据此判断要不要当场重建话题。
async function sendTopicInfoCard(userId, info, env, threadId) {
  let lastError = null;
  // 完整资料卡重试 3 次（间隔递增），还不行发极简卡兜底：
  // 缺卡的话题没有探活锚点，删话题后消息会漏进 General。
  const attempts = [
    { text: info, reply_markup: userCardButtons(userId) },
    { text: info, reply_markup: userCardButtons(userId) },
    { text: info, reply_markup: userCardButtons(userId) },
    { text: `📩 新用户会话\n用户 ID：${userId}`, reply_markup: userCardButtons(userId) },
    // 最后兜底：不带按钮。个别用户（无用户名等）主页按钮链接可能
    // 被 Telegram 拒绝，带按钮的卡怎么发都失败，无按钮至少有卡有锚点。
    { text: info }
  ];
  for (let attempt = 0; attempt < attempts.length; attempt++) {
    try {
      const cardMsg = await tg("sendMessage", {
        chat_id: adminChatId(env),
        message_thread_id: threadId,
        ...attempts[attempt]
      }, env);
      // 话题已删的传播延迟期内，往旧话题发消息可能不报错而静默
      // 落 General：回读落点话题对不上就删掉这张卡并判定话题已删。
      if (cardMsg && cardMsg.message_thread_id
          && Number(cardMsg.message_thread_id) !== Number(threadId)) {
        try {
          await tg("deleteMessage", {
            chat_id: adminChatId(env), message_id: cardMsg.message_id
          }, env);
        } catch {}
        return { ok: false, missing: true };
      }
      // 存资料卡消息 ID：转发前编辑它的按钮探活话题还在不在，
      // 话题被删时资料卡一并消失，编辑会报消息不存在。
      try {
        await env.BOT_DATA.put(`topic_card:${threadId}`,
          attempts[attempt].reply_markup
            ? String(cardMsg.message_id)
            : `${cardMsg.message_id}:nobutton`);
      } catch {}
      return { ok: true };
    } catch (e) {
      lastError = e;
      console.error("topic info card failed", userId, e && e.message);
      // 用户隐私设置禁止主页链接按钮（BUTTON_USER_PRIVACY_RESTRICTED）：
      // 带按钮的卡永远发不出去，直接跳到无按钮兜底。
      if (/BUTTON_USER_PRIVACY_RESTRICTED/i.test(String(e && e.message || ""))) {
        attempt = attempts.length - 2;
        continue;
      }
      if (attempt < attempts.length - 1) {
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
      }
    }
  }
  return { ok: false, missing: isMissingTopicError(lastError) };
}

async function updateTopicProfile(userId, profile, threadId, env) {
  const text = [
    "🔄 用户资料更新",
    `昵称：${profile.display}`,
    `用户名：${profile.username ? "@" + profile.username : "未设置"}`,
    `用户 ID：${userId}`
  ].join("\n");

  let cardMsg = null;
  let noButton = false;
  try {
    cardMsg = await tg("sendMessage", {
      chat_id: adminChatId(env),
      message_thread_id: threadId,
      text,
      reply_markup: userCardButtons(userId)
    }, env);
  } catch (e) {
    if (!/BUTTON_USER_PRIVACY_RESTRICTED/i.test(String(e && e.message || ""))) throw e;
    noButton = true;
    cardMsg = await tg("sendMessage", {
      chat_id: adminChatId(env),
      message_thread_id: threadId,
      text
    }, env);
  }
  // 话题还没有探活锚点时，这张资料更新卡直接当锚点，免得紧接着
  // 转发时补卡逻辑再发一张「新用户会话」卡。
  try {
    if (cardMsg?.message_id &&
        !(await env.BOT_DATA.get(`topic_card:${threadId}`))) {
      await env.BOT_DATA.put(`topic_card:${threadId}`,
        noButton ? `${cardMsg.message_id}:nobutton` : String(cardMsg.message_id));
    }
  } catch {}
}

// ---------- 话题失效自愈 ----------
// 管理员在群里删掉某个用户话题后，KV 里的 user_topic 映射还指向旧
// 话题，往旧话题转发会报「thread not found」并丢消息。这里识别这类
// 报错，清掉旧映射、重建话题，并把失败的操作重试一次。
// （思路来自用户 @zxj868 的反馈与修复稿，2026-11-30 并入。）
function isMissingTopicError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return /message_thread_id.*not\s*found|thread.*not\s*found|topic.*not\s*found|topic.*deleted|can'?t write to topic|forum topic/i.test(msg);
}

// 话题被管理员手动「关闭」（Telegram 报 TOPIC_CLOSED）。这不是话题丢了，
// 而是管理员主动结束了这段会话——等同于封禁用户：不要重建话题，
// 也不要转发；否则每次用户发消息都会建出一个新话题（2026-12-10 实测：
// 关一次话题后用户每发一条消息就重建一次，General 里连刷 6 条重建通知）。
function isTopicClosedError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return /topic.*closed|closed.*topic|chat.*closed/i.test(msg);
}

async function recreateTopicForUser(userId, user, env, oldThreadId, state = null) {
  console.warn(`[topic] missing for user ${userId}, old thread ${oldThreadId}, recreating`);
  // 节流：60 秒内只重建一次，避免连续消息各建一个话题。
  const lastRebuiltRaw = await hotGet(env, `topic_rebuilt_at:${userId}`);
  const lastRebuilt = lastRebuiltRaw ? Number(lastRebuiltRaw) : 0;
  if (lastRebuilt && Date.now() - lastRebuilt < 60 * 1000) {
    let current = state?.topicThreadId || null;
    if (!current) {
      current = (await loadUserState(env, userId))?.topicThreadId || null;
    }
    // 只有当前话题不是刚失效的那个才复用（并发消息已重建好）；
    // 当前话题就是失效的旧话题时不能复用，否则重试还往死话题
    // 转发、消息直接丢（2026-12-27 实测：重建后 60 秒内再删
    // 话题，用户消息无反应）。
    if (current && Number(current) !== Number(oldThreadId)) {
      console.warn(`[topic] rebuild throttled for user ${userId}, reusing ${current}`);
      return Number(current);
    }
  }
  await hotPut(env, `topic_rebuilt_at:${userId}`, String(Date.now()), 3600);
  if (oldThreadId) {
    await env.BOT_DATA.delete(`topic_user:${oldThreadId}`);
    await env.BOT_DATA.delete(`topic_card:${oldThreadId}`);
  }
  await env.BOT_DATA.delete(`user_topic:${userId}`);
  await updateUserState(env, userId, { topicThreadId: null }, state);
  const newThreadId = await getTopicForUser(userId, user, env, state);
  try {
    await tg("sendMessage", {
      chat_id: adminChatId(env),
      text: [
        "♻️ 用户话题已自动重建",
        `用户 ID：${userId}`,
        "原因：原话题已不存在（可能被删除）。",
        `新话题 ID：${newThreadId}`
      ].join("\n")
    }, env);
  } catch {
    // 通知失败不影响消息转发，忽略即可。
  }
  return newThreadId;
}

// 把「发到管理群话题」的动作包一层：话题失效时重建并重试一次。
// 注意：Telegram 对已删除话题有时不报错，而是把消息悄悄发到 General，
// 返回的 Message 里 message_thread_id 与请求的不一致（或缺失）。
// 这种情况也要按话题失效处理，否则消息就留在 General 里。
async function withTopicRetry(userId, user, env, threadId, fn, state = null) {
  try {
    const result = await fn(threadId);
    const returnedThreadId = result && typeof result === "object" ? result.message_thread_id : undefined;
    if (returnedThreadId != null && Number(returnedThreadId) !== Number(threadId)) {
      throw new Error(`Telegram message landed in thread ${returnedThreadId ?? "General"} instead of ${threadId} (thread not found)`);
    }
    return { threadId, result };
  } catch (error) {
    // 话题已被管理员关闭：不重建、不重试。关闭 = 结束会话，等同于封禁用户。
    // 顺手把标记记上（关闭事件漏收时的兜底），以后该用户发消息直接
    // 走提醒分支，不再尝试转发。
    if (isTopicClosedError(error)) {
      console.warn(`[topic] closed for user ${userId}, thread ${threadId}, not recreating`);
      await env.BOT_DATA.put(`topic_closed:${userId}`, "1");
      await updateUserState(env, userId, { topicClosed: true }, state);
      return { threadId, result: null, closed: true };
    }
    if (!isMissingTopicError(error)) throw error;
    const newThreadId = await recreateTopicForUser(userId, user, env, threadId, state);
    return { threadId: newThreadId, result: await fn(newThreadId) };
  }
}

async function isBanned(userId, env, state = null) {
  if (state) return Boolean(state.banned);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.banned);
  return (await env.BOT_DATA.get(`ban:${userId}`)) === "1";
}

async function isTopicClosed(userId, env, state = null) {
  if (state) return Boolean(state.topicClosed);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.topicClosed);
  return (await env.BOT_DATA.get(`topic_closed:${userId}`)) === "1";
}

async function getFilterEnabled(env) {
  return cachedConfig(env, "filter_enabled", async () => {
    const value = await env.BOT_DATA.get("config:filter_enabled");
    return value !== "0";
  });
}

async function getWords(env) {
  const words = await cachedConfig(env, "blocked_words", async () => {
    const raw = await env.BOT_DATA.get("config:blocked_words");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  return [...words];
}

async function containsBlockedWord(text, env) {
  if (!text || !(await getFilterEnabled(env))) return null;
  const words = await getWords(env);
  const lower = text.toLowerCase();
  return words.find(word => lower.includes(String(word).toLowerCase())) || null;
}

// 静默封禁开关：开启时自动封禁不发任何提醒（管理群、被封用户
// 都不发，新用户也不建话题/发新用户卡），只留封禁记录供
// /banned 查看；关闭时照常提醒。默认关闭。
async function getSilentBanEnabled(env) {
  return cachedConfig(env, "silent_ban", async () =>
    (await env.BOT_DATA.get("config:silent_ban")) === "1");
}

async function setSilentBanEnabled(enabled, env) {
  await env.BOT_DATA.put("config:silent_ban", enabled ? "1" : "0");
  invalidateConfig(env, "silent_ban");
}

// 封禁并记录时间、原因与原文，供 /banned <ID> 查看。
// 已有封禁记录时保留最初那条（最初为什么被封最有参考价值），
// 不被后续手动封禁/关话题覆盖。KV ban: 低频同步保回滚与名单，
// D1 user_state.banned 为热路径判定依据。
async function banUser(userId, info, env, state = null) {
  await env.BOT_DATA.put(`ban:${userId}`, "1");
  const existing = await env.BOT_DATA.get(`ban_info:${userId}`);
  if (!existing) {
    await env.BOT_DATA.put(`ban_info:${userId}`, JSON.stringify({
      time: Date.now(),
      reason: String(info?.reason || "未记录"),
      text: String(info?.text || ""),
      source: String(info?.source || "")
    }));
  }
  await updateUserState(env, userId, { banned: true }, state);
  if (state) state.banned = true;
}

async function unbanUser(userId, env, state = null) {
  // 解封即清节流记录：之后再被封，封禁回复立刻发，不被上次
  // 封禁的 10 分钟节流吞掉；/start 欢迎语同理。
  await hotDelete(env, `asnotice:${userId}`);
  await hotDelete(env, `startnotice:${userId}`);
  await env.BOT_DATA.delete(`ban:${userId}`);
  await env.BOT_DATA.delete(`ban_info:${userId}`);
  await env.BOT_DATA.delete(`topic_closed:${userId}`);
  // 白名单只能管理员手动 /whitelist_add，解封/申诉通过不再自动加入。
  await updateUserState(env, userId,
    { banned: false, topicClosed: false }, state);
  if (state) {
    state.banned = false;
    state.topicClosed = false;
  }
}

// 白名单：全部豁免——反广告平台拦截、人机验证、屏蔽词、刷屏禁言
// 都不拦。手动 /ban 与关话题仍有效（管理员明确封禁优先）；
// /whitelist_add 会顺带解除已有封禁。白名单只能管理员手动添加，
// 解封/申诉通过不自动加入。
async function isWhitelisted(userId, env, state = null) {
  if (state) return Boolean(state.aswhite);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.aswhite);
  return (await env.BOT_DATA.get(`aswhite:${userId}`)) === "1";
}

async function addWhitelist(userId, env) {
  // 加入白名单顺带解封：清封禁/关话题标记与节流，再写 aswhite。
  await unbanUser(userId, env);
  await env.BOT_DATA.put(`aswhite:${userId}`, "1");
  await updateUserState(env, userId, { aswhite: true });
}

async function removeWhitelist(userId, env) {
  await env.BOT_DATA.delete(`aswhite:${userId}`);
  await updateUserState(env, userId, { aswhite: false });
}

// 白名单一页：KV aswhite: 前缀列全部，按 ID 从大到小，每页 20 个。
async function buildWhitelistPage(page, env) {
  const ids = [];
  let cursor;
  do {
    const listed = await env.BOT_DATA.list({
      prefix: "aswhite:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });
    for (const item of listed.keys) ids.push(item.name.slice(8));
    cursor = listed.list_complete ? null : listed.cursor;
  } while (cursor);
  if (!ids.length) {
    return { text: "白名单是空的。用 /whitelist_add 用户ID 或 @用户名 添加。", replyMarkup: null };
  }
  ids.sort((a, b) => Number(b) - Number(a));
  const totalPages = Math.ceil(ids.length / BANNED_PAGE_SIZE);
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const start = (current - 1) * BANNED_PAGE_SIZE;
  const lines = ids.slice(start, start + BANNED_PAGE_SIZE)
    .map((id, index) => `${start + index + 1}. ${id}`);
  const text = [
    `✅ 白名单（共 ${ids.length} 人，第 ${current}/${totalPages} 页）`,
    "全部豁免：反广告拦截、人机验证、屏蔽词、刷屏禁言都不拦。",
    ...lines,
    "",
    "添加：/whitelist_add 用户ID 或 @用户名",
    "移出：/whitelist_del 用户ID 或 @用户名"
  ].join("\n");
  let replyMarkup = null;
  if (totalPages > 1) {
    const buttons = [];
    if (current > 1) buttons.push({ text: "⬅️ 上一页", callback_data: `whitelist:${current - 1}` });
    if (current < totalPages) buttons.push({ text: "下一页 ➡️", callback_data: `whitelist:${current + 1}` });
    replyMarkup = { inline_keyboard: [buttons] };
  }
  return { text, replyMarkup };
}

async function getBanInfo(userId, env) {
  const raw = await env.BOT_DATA.get(`ban_info:${userId}`);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}


// ---------- 默认屏蔽词 ----------
// 内置默认词表：新部署首次启动时自动写入并通知管理员一次，
// 之后完全由管理员用 /addword、/delword 维护，升级不会覆盖。
const DEFAULT_BLOCKED_WORDS = [
  "刷单返利", "兼职日结", "博彩下注", "裸聊", "稳赚不赔",
  "贷款秒下", "加群领红包", "有码来收钱一天", "新人", "购买广告",
  "快搜", "极搜", "独享", "跨境", "租赁", "营销", "trx",
  "操你妈", "你妈", "澳门新葡京", "代收", "代付", "行业",
  "项目交流", "全网", "引流", "sokwkf4bot", "虚拟"
];

async function ensureDefaultWords(env) {
  try {
    if ((await env.BOT_DATA.get("config:defaults_seeded")) === "1") return;
    const existing = await env.BOT_DATA.get("config:blocked_words");
    await env.BOT_DATA.put("config:defaults_seeded", "1");
    if (existing !== null) return;
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(DEFAULT_BLOCKED_WORDS));
    invalidateConfig(env, "blocked_words");
    await tg("sendMessage", {
      chat_id: adminChatId(env),
      text: [
        `📚 已配置默认屏蔽词（共 ${DEFAULT_BLOCKED_WORDS.length} 个），关键词过滤默认开启，命中即封禁。`,
        "",
        "发送 /words 查看当前屏蔽词，/addword 关键词 添加，/delword 关键词 删除，可按需自定义修改。",
        "反广告平台拦截默认标准强度，发送 /antispam 可调整。"
      ].join("\n")
    }, env);
  } catch (e) {
    console.error("ensureDefaultWords failed:", e?.message || String(e));
  }
}

// ---------- 反广告平台拦截 ----------
// 平台：Combot CAS（需 CAS_API_KEY 环境变量）+ LOLS（免密钥托底）
// + 神膠 GKY（gmeow.cc 公开查询页，无官方 API，解析页面判定，
// 页面改版或查不了时 fail-open 不拦人）。
// 强度：off 关闭 / loose 宽松（单标记只提醒、双标记才封）/
// standard 标准（任一标记即静默封禁+一次申诉机会，只查新用户）/
// strict 严格（标准 + 已验证老用户复查）。
// 查询缓存与申诉记录存 D1（BOT_DB 必填绑定），不再写 KV；
// 升级前写在 KV 的旧缓存/申诉只读迁移，不再更新。
const ANTISPAM_LEVELS = [
  { key: "off", label: "关闭", desc: "不查反广告平台" },
  { key: "loose", label: "宽松", desc: "单平台标记只在话题提醒，两个平台标记才封禁" },
  { key: "standard", label: "标准", desc: "任一平台标记即静默封禁，给一次申诉机会（只查新用户）" },
  { key: "strict", label: "严格", desc: "任一平台标记即封禁，已验证老用户也复查" }
];

async function getAntispamLevel(env) {
  return cachedConfig(env, "antispam_level", async () => {
    const value = await env.BOT_DATA.get("config:antispam_level");
    return ANTISPAM_LEVELS.some(level => level.key === value) ? value : "standard";
  });
}

function antispamLevelLabel(key) {
  return ANTISPAM_LEVELS.find(level => level.key === key)?.label || "标准";
}

let d1Ready = false;
async function ensureD1(env) {
  if (!useD1Sync(env)) return false;
  if (d1Ready) return true;
  try {
    await env.BOT_DB.batch([
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS antispam_cache (" +
        "user_id TEXT NOT NULL, platform TEXT NOT NULL, banned INTEGER NOT NULL, " +
        "checked_at INTEGER NOT NULL, PRIMARY KEY (user_id, platform))"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS appeals (" +
        "user_id TEXT PRIMARY KEY, status TEXT NOT NULL, platforms TEXT NOT NULL DEFAULT '', " +
        "explanation TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, decided_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS hot_kv (" +
        "key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_hot_kv_expires ON hot_kv (expires_at)"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS user_state (" +
        "user_id TEXT PRIMARY KEY, profile TEXT, username TEXT, " +
        "verified INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0, " +
        "topic_closed INTEGER NOT NULL DEFAULT 0, topic_thread_id INTEGER, " +
        "muted_until INTEGER NOT NULL DEFAULT 0, appeal_state TEXT, " +
        "appeal_state_expires_at INTEGER, aswhite INTEGER NOT NULL DEFAULT 0, " +
        "kv_backfilled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_user_state_username ON user_state (username)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_user_state_topic ON user_state (topic_thread_id)"
      )
    ]);
    d1Ready = true;
    return true;
  } catch (e) {
    console.error("ensureD1 failed:", e?.message || String(e));
    return false;
  }
}

// 缓存读：未标记 7 天、标记 30 天内有效；过期或无缓存返回 null。
async function antispamCacheGet(userId, platform, env) {
  const fresh = (banned, checkedAt) => {
    const ttl = banned ? 30 * 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000;
    return Date.now() - checkedAt < ttl ? banned : null;
  };
  if (await ensureD1(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT banned, checked_at FROM antispam_cache WHERE user_id = ? AND platform = ?"
      ).bind(String(userId), platform).first();
      if (row) return fresh(row.banned === 1, Number(row.checked_at));
      return null;
    } catch (e) {
      console.error("antispam D1 cache read failed:", e?.message || String(e));
    }
  }
  try {
    const raw = await env.BOT_DATA.get(`ascache:${platform}:${userId}`);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return fresh(value.banned === true, Number(value.at) || 0);
  } catch {
    return null;
  }
}

async function antispamCachePut(userId, platform, banned, env) {
  if (await ensureD1(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO antispam_cache (user_id, platform, banned, checked_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id, platform) DO UPDATE SET banned = excluded.banned, checked_at = excluded.checked_at"
      ).bind(String(userId), platform, banned ? 1 : 0, Date.now()).run();
      return;
    } catch (e) {
      console.error("antispam D1 cache write failed:", e?.message || String(e));
    }
  }
  // D1 写失败直接放弃缓存，下次重新查平台；不退回 KV 写。
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) return null;
    return await response.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 单平台查询：返回 true=被标记 / false=干净 / null=查不了
// （未配置密钥、接口故障、超时）。查不了不拦人，避免平台故障误封。
async function checkPlatform(userId, platform, env) {
  const cached = await antispamCacheGet(userId, platform, env);
  if (cached !== null) return cached;
  let banned = null;
  if (platform === "lols") {
    const data = await fetchJsonWithTimeout(`https://api.lols.bot/account?id=${userId}`);
    if (data && data.ok === true && typeof data.banned === "boolean") banned = data.banned;
  } else if (platform === "gky") {
    // 神膠没有公开 API，用其公开查询页判定：有封锁记录的页面含
    // "Recorded Date"，无记录含 "has no ban record"；两者都
    // 匹配不到（页面改版/被拦截）返回 null 放行，不误封。
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const response = await fetch(
        `https://gkybot.gmeow.cc/banlist?tgid=${userId}`,
        { headers: { accept: "text/html" }, signal: controller.signal }
      ).finally(() => clearTimeout(timer));
      if (response.ok) {
        const html = await response.text();
        if (html.includes("has no ban record")) banned = false;
        else if (html.includes("Recorded Date") && html.includes(String(userId))) banned = true;
      }
    } catch {}
  } else if (platform === "cas") {
    if (!env.CAS_API_KEY) return null;
    const data = await fetchJsonWithTimeout(
      `https://api.cas.chat/check?user_id=${userId}`,
      { headers: { authorization: `Bearer ${env.CAS_API_KEY}` } }
    );
    if (data && data.ok === true) banned = true;
    else if (data && data.ok === false && /not found/i.test(String(data.description || ""))) banned = false;
  }
  if (banned !== null) await antispamCachePut(userId, platform, banned, env);
  return banned;
}

// 综合判定：{ action: "pass" | "warn" | "ban", platforms: ["Combot CAS", ...] }
async function evaluateAntispam(userId, env, state = null) {
  const level = await getAntispamLevel(env);
  if (level === "off") return { action: "pass", platforms: [], level };
  const aswhite = state ? state.aswhite
    : (await env.BOT_DATA.get(`aswhite:${userId}`)) === "1";
  if (aswhite) {
    return { action: "pass", platforms: [], level };
  }
  const [cas, lols, gky] = await Promise.all([
    checkPlatform(userId, "cas", env),
    checkPlatform(userId, "lols", env),
    checkPlatform(userId, "gky", env)
  ]);
  const platforms = [];
  if (cas === true) platforms.push("Combot CAS");
  if (lols === true) platforms.push("LOLS");
  if (gky === true) platforms.push("神膠 GKY");
  if (platforms.length === 0) return { action: "pass", platforms, level };
  if (level === "loose" && platforms.length < 2) {
    return { action: "warn", platforms, level };
  }
  return { action: "ban", platforms, level };
}

// 申诉记录读写：存 D1；旧 KV 记录只读迁移。
// status: pending（已提交待审核）/ approved / rejected；无记录返回 null。
async function getAppeal(userId, env) {
  if (await ensureD1(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT status, platforms, explanation, created_at FROM appeals WHERE user_id = ?"
      ).bind(String(userId)).first();
      return row ? {
        status: row.status, platforms: row.platforms,
        explanation: row.explanation, createdAt: Number(row.created_at)
      } : null;
    } catch (e) {
      console.error("appeal D1 read failed:", e?.message || String(e));
    }
  }
  try {
    const raw = await env.BOT_DATA.get(`appeal:${userId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function saveAppeal(userId, appeal, env) {
  if (await ensureD1(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO appeals (user_id, status, platforms, explanation, created_at, decided_at) " +
        "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET " +
        "status = excluded.status, platforms = excluded.platforms, " +
        "explanation = excluded.explanation, decided_at = excluded.decided_at"
      ).bind(String(userId), appeal.status, appeal.platforms || "",
        appeal.explanation || "", appeal.createdAt || Date.now(),
        appeal.decidedAt || null).run();
      return;
    } catch (e) {
      console.error("appeal D1 write failed:", e?.message || String(e));
    }
  }
  // D1 写失败抛错给调用方，不退回 KV 写。
  throw new Error("appeal D1 write failed");
}

// 命中标记静默封禁：不建话题、管理群不提醒；通知用户原因并
// 给一次申诉入口。申诉已用过（待审核/被驳回）则只回状态。
async function antispamBan(message, platforms, env, state = null) {
  const userId = String(message.from.id);
  await saveProfile(message.from, env, state);
  await banUser(userId, {
    reason: `被反广告平台标记（${platforms.join("、")}）`,
    text: message.text || message.caption || "",
    source: "antispam"
  }, env, state);
  await hotDelete(env, `vhold:${userId}`);
  if (state) state.heldRaw = null;
  await sendAntispamBanNotice(message.chat.id, userId, platforms, env);
}

async function sendAntispamBanNotice(chatId, userId, platforms, env) {
  const appeal = await getAppeal(userId, env);
  if (appeal?.status === "pending") {
    await tg("sendMessage", {
      chat_id: chatId,
      text: "你的解封申请已提交，正在等待管理员审核，结果会通知你。"
    }, env);
    return;
  }
  if (appeal?.status === "rejected") {
    await tg("sendMessage", {
      chat_id: chatId,
      text: "你的解封申请未通过审核，封禁继续有效，无法再申请。"
    }, env);
    return;
  }
  const platformText = platforms && platforms.length
    ? platforms.join("、")
    : "反广告平台";
  await tg("sendMessage", {
    chat_id: chatId,
    text: [
      "🚫 你已被封禁",
      "",
      `原因：你的账号被反广告平台（${platformText}）标记为广告/骚扰账号，系统已自动封禁，你的消息不会转发给管理员。`,
      "",
      "如果你认为这是误判，可以申请解封（只有一次机会）：先完成滑动验证，再提交解封说明，管理员审核后决定是否解除封禁。"
    ].join("\n"),
    reply_markup: {
      inline_keyboard: [[{ text: "📝 申请解封", callback_data: "appeal:start" }]]
    }
  }, env);
}

// 屏蔽词预设组（分组参考 rose-panel-bot 的预设，MIT）：
// 在 /antispam 面板里按组勾选启用/停用，启用把整组词加入
// 屏蔽词表，停用把整组词移出；组内词全在表里视为已启用。
const KEYWORD_PRESET_GROUPS = [
  { id: "crypto", label: "💰 币圈投资",
    keywords: ["USDT", "USDT返利", "稳赚不赔", "带单", "合约喊单", "空投领取"] },
  { id: "tg_ads", label: "📣 TG 群发广告",
    keywords: ["购买广告", "退订广告", "拉新活动", "流量价格", "协议号", "代发广告"] },
  { id: "gambling", label: "🎰 博彩",
    keywords: ["菠菜", "博彩", "彩票计划", "百家乐", "充值返水"] },
  { id: "parttime", label: "💼 兼职刷单",
    keywords: ["日结兼职", "刷单", "点赞赚钱", "手机兼职", "宝妈兼职"] },
  { id: "promo", label: "📢 引流推广",
    keywords: ["加微信领取", "免费送粉", "互粉", "涨粉"] },
  { id: "adult", label: "🔞 色情",
    keywords: ["约炮", "同城约", "福利视频", "裸聊"] },
  { id: "english", label: "🌐 英文广告",
    keywords: ["earn money fast", "crypto signal", "investment opportunity", "forex signal"] }
];

function keywordGroupEnabled(group, words) {
  const lower = new Set(words.map(word => String(word).toLowerCase()));
  return group.keywords.every(word => lower.has(word.toLowerCase()));
}

// /antispam 面板：拦截强度档位 + 平台/存储状态 + 屏蔽词预设组勾选。
async function buildAntispamPanel(env) {
  const level = await getAntispamLevel(env);
  const words = await getWords(env);
  const lines = [
    "🛡 反广告平台拦截",
    "",
    `当前强度：${antispamLevelLabel(level)}`,
    "LOLS：免密钥，已启用" + (env.CAS_API_KEY ? "" : "（托底）"),
    "神膠 GKY：公开查询页，已启用",
    `Combot CAS：${env.CAS_API_KEY ? "已配置密钥，已启用" : "未配置密钥（CAS_API_KEY），未启用"}`,
    `数据存储：D1 数据库（必填）`,
    "",
    ...ANTISPAM_LEVELS.map(item =>
      `${item.key === level ? "✅" : "▫️"} ${item.label}：${item.desc}`),
    "",
    `📚 屏蔽词预设组（当前词表共 ${words.length} 个，点按钮勾选启用/停用）：`
  ];
  const buttons = ANTISPAM_LEVELS.map(item => [{
    text: `${item.key === level ? "✅ " : ""}${item.label}`,
    callback_data: `antispam:${item.key}`
  }]);
  for (let i = 0; i < KEYWORD_PRESET_GROUPS.length; i += 2) {
    buttons.push(KEYWORD_PRESET_GROUPS.slice(i, i + 2).map(group => ({
      text: `${keywordGroupEnabled(group, words) ? "✅" : "▫️"} ${group.label}`,
      callback_data: `kwgroup:${group.id}`
    })));
  }
  return { text: lines.join("\n"), replyMarkup: { inline_keyboard: buttons } };
}

// 表情回应同步：一方在原消息上点/取消表情，另一侧副本同步。
// 回应显示为机器人点的（Bot API 限制）；付费回应不同步，
// 自定义表情点不了时退回只同步普通表情，仍失败就静默跳过。
async function handleMessageReaction(reaction, env) {
  try {
    if (!reaction || reaction.user?.is_bot) return;
    const chatId = reaction.chat?.id;
    const messageId = reaction.message_id;
    if (!chatId || !messageId) return;
    const target = await resolveReplyTarget(env, chatId, messageId);
    if (!target) return;
    const reactions = (reaction.new_reaction || [])
      .filter(item => item && (item.type === "emoji" || item.type === "custom_emoji"))
      .map(item => item.type === "emoji"
        ? { type: "emoji", emoji: item.emoji }
        : { type: "custom_emoji", custom_emoji_id: item.custom_emoji_id });
    try {
      await tg("setMessageReaction", {
        chat_id: target.c, message_id: target.m, reaction: reactions, is_big: false
      }, env);
    } catch {
      const standardOnly = reactions.filter(item => item.type === "emoji");
      if (standardOnly.length !== reactions.length) {
        await tg("setMessageReaction", {
          chat_id: target.c, message_id: target.m, reaction: standardOnly, is_big: false
        }, env).catch(() => {});
      }
    }
  } catch (e) {
    console.error("reaction sync failed:", e?.message || String(e));
  }
}

// 封禁时间统一按 UTC+8 显示。
function formatBanTime(time) {
  const ms = Number(time);
  if (!Number.isFinite(ms) || ms <= 0) return "无记录";
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}（UTC+8）`;
}

const BANNED_PAGE_SIZE = 20;

// 封禁名单一页：按封禁时间从新到旧排，没有记录的旧封禁排在
// 最后（按 ID 从大到小）。返回文本与翻页按钮（只有一页时无按钮）。
async function buildBannedListPage(page, env) {
  const ids = [];
  let cursor;
  do {
    const listed = await env.BOT_DATA.list({
      prefix: "ban:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });
    for (const item of listed.keys) ids.push(item.name.slice(4));
    cursor = listed.list_complete ? null : listed.cursor;
  } while (cursor);

  if (!ids.length) {
    return { text: "目前没有封禁用户。", replyMarkup: null };
  }

  const times = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const infos = await Promise.all(chunk.map(id => getBanInfo(id, env)));
    chunk.forEach((id, index) => times.set(id, Number(infos[index]?.time) || 0));
  }
  ids.sort((a, b) => (times.get(b) - times.get(a)) || (Number(b) - Number(a)));

  const totalPages = Math.ceil(ids.length / BANNED_PAGE_SIZE);
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const start = (current - 1) * BANNED_PAGE_SIZE;
  const lines = ids.slice(start, start + BANNED_PAGE_SIZE)
    .map((id, index) => `${start + index + 1}. ${id}`);
  const text = [
    `🚫 封禁名单（共 ${ids.length} 人，第 ${current}/${totalPages} 页）`,
    ...lines,
    "",
    "查看详情：/banned 用户ID 或 @用户名"
  ].join("\n");

  let replyMarkup = null;
  if (totalPages > 1) {
    const buttons = [];
    if (current > 1) buttons.push({ text: "⬅️ 上一页", callback_data: `banned:${current - 1}` });
    if (current < totalPages) buttons.push({ text: "下一页 ➡️", callback_data: `banned:${current + 1}` });
    replyMarkup = { inline_keyboard: [buttons] };
  }
  return { text, replyMarkup };
}

function formatDuration(ms) {
  if (ms % 86400000 === 0) return `${ms / 86400000}天`;
  if (ms % 3600000 === 0) return `${ms / 3600000}小时`;
  if (ms % 60000 === 0) return `${ms / 60000}分钟`;
  return `${Math.round(ms / 1000)}秒`;
}

function parseDuration(value) {
  const match = String(value || "").match(/^(\d+)(s|m|h|d)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  const unit = match[2].toLowerCase();
  const multiplier = unit === "s" ? 1000 :
    unit === "m" ? 60000 :
    unit === "h" ? 3600000 : 86400000;
  const ms = amount * multiplier;
  if (!Number.isSafeInteger(ms) || ms > 30 * 86400000) return null;
  return ms;
}

// ---------- 刷屏禁言（按消息条数：窗口内发够次数就禁言） ----------
// 刷屏禁言看「发消息
// 条数」。配置存 config:spam（默认关闭，窗口 1 分钟 / 5 条 / 禁言
// 10 分钟）；muteMs = 0 表示永久禁言。计数存 spam:<userId>（时间戳
// 数组，滑窗修剪），禁言状态存 muted:<userId>（"perm" 或到期时间）。
// 禁言期间的消息在 handleMessage 里静默丢弃：不转发、不回复。
async function getSpamConfig(env) {
  const config = await cachedConfig(env, "spam", async () => {
    const raw = await env.BOT_DATA.get("config:spam");
    if (!raw) {
      return { enabled: false, windowMs: 60 * 1000, threshold: 5, muteMs: 10 * 60 * 1000 };
    }
    try {
      const value = JSON.parse(raw);
      return {
        enabled: value.enabled === true,
        windowMs: Number(value.windowMs) > 0 ? Number(value.windowMs) : 60 * 1000,
        threshold: Number(value.threshold) > 0 ? Math.floor(Number(value.threshold)) : 5,
        muteMs: Number(value.muteMs) >= 0 ? Number(value.muteMs) : 10 * 60 * 1000
      };
    } catch {
      return { enabled: false, windowMs: 60 * 1000, threshold: 5, muteMs: 10 * 60 * 1000 };
    }
  });
  return { ...config };
}

async function saveSpamConfig(config, env) {
  await env.BOT_DATA.put("config:spam", JSON.stringify(config));
  invalidateConfig(env, "spam");
}

async function isMuted(userId, env, state = null) {
  if (state || useD1Sync(env)) {
    const loaded = state || await loadUserState(env, userId);
    if (loaded) {
      const until = Number(loaded.mutedUntil) || 0;
      if (until === -1 || until > Date.now()) return true;
      if (until !== 0) {
        await updateUserState(env, userId, { mutedUntil: 0 }, loaded);
        try {
          await env.BOT_DATA.delete(`muted:${userId}`);
        } catch {}
      }
      return false;
    }
  }
  const raw = await env.BOT_DATA.get(`muted:${userId}`);
  if (!raw) return false;
  if (raw === "perm") return true;
  const until = Number(raw);
  if (Number.isFinite(until) && until > Date.now()) return true;
  await env.BOT_DATA.delete(`muted:${userId}`);
  return false;
}

async function setMute(userId, muteMs, env, state = null) {
  const mutedUntil = !muteMs || muteMs <= 0 ? -1 : Date.now() + muteMs;
  await updateUserState(env, userId, { mutedUntil }, state);
  if (state) state.mutedUntil = mutedUntil;
  // 低频同步一份到 KV 保回滚（只在触发禁言时写一次）。
  try {
    if (mutedUntil === -1) {
      await env.BOT_DATA.put(`muted:${userId}`, "perm");
    } else {
      await env.BOT_DATA.put(`muted:${userId}`, String(mutedUntil), {
        expirationTtl: Math.ceil(muteMs / 1000) + 60
      });
    }
  } catch {}
}

async function clearSpamState(userId, env, state = null) {
  await hotDelete(env, `spam:${userId}`);
  await updateUserState(env, userId, { mutedUntil: 0 }, state);
  if (state) state.mutedUntil = 0;
  try {
    await env.BOT_DATA.delete(`muted:${userId}`);
  } catch {}
}

// 记录一条消息并判断是否触发禁言；触发时当场写入禁言状态并清零计数。
// 计数时间戳存 D1 hot_kv（spam:<userId>）。
async function recordSpamMessage(userId, env, state = null) {
  const config = await getSpamConfig(env);
  if (!config.enabled) return { enabled: false, count: 0, muted: false };

  const now = Date.now();
  const key = `spam:${userId}`;
  let stamps = [];
  const raw = await hotGet(env, key);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) stamps = parsed.map(Number).filter(Number.isFinite);
    } catch {
      stamps = [];
    }
  }

  const cutoff = now - config.windowMs;
  stamps = stamps.filter(time => time >= cutoff && time <= now);
  stamps.push(now);

  if (stamps.length >= config.threshold) {
    await setMute(userId, config.muteMs, env, state);
    await hotDelete(env, key);
    return { enabled: true, count: stamps.length, muted: true, config };
  }

  const ttl = Math.max(60, Math.ceil(config.windowMs / 1000) + 60);
  await hotPut(env, key, JSON.stringify(stamps), ttl);
  return { enabled: true, count: stamps.length, muted: false, config };
}

async function resolveUserId(target, env) {
  const value = String(target || "").trim();
  if (/^\d+$/.test(value)) return value;

  const username = value.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_]{5,32}$/i.test(username)) return null;

  // D1 用户名索引优先，再走 KV 索引/旧资料扫描兜底。
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT user_id FROM user_state WHERE username = ? " +
        "ORDER BY updated_at DESC LIMIT 1"
      ).bind(username).first();
      if (row?.user_id && /^\d+$/.test(String(row.user_id))) {
        return String(row.user_id);
      }
    } catch (e) {
      console.error("resolveUserId D1 failed:", e?.message || String(e));
    }
  }

  const indexed = await env.BOT_DATA.get(`username:${username}`);
  if (indexed && /^\d+$/.test(indexed)) return indexed;

  // 兼容原项目旧 KV：没有 username 索引时，从已保存的用户资料中查找。
  let cursor;
  do {
    const page = await env.BOT_DATA.list({
      prefix: "profile:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const item of page.keys) {
      const raw = await env.BOT_DATA.get(item.name);
      if (!raw) continue;
      try {
        const profile = JSON.parse(raw);
        if (String(profile.username || "").toLowerCase() === username) {
          const id = String(profile.id || item.name.slice("profile:".length));
          if (/^\d+$/.test(id)) {
            await env.BOT_DATA.put(`username:${username}`, id);
            await updateUserState(env, id, { profile, username });
            return id;
          }
        }
      } catch {
        // 跳过损坏的旧资料。
      }
    }

    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);

  return null;
}

async function isGroupAdmin(message, env) {
  const userId = message.from?.id;
  if (!userId) return false;

  try {
    const member = await tg("getChatMember", {
      chat_id: adminChatId(env),
      user_id: userId
    }, env);
    return member.status === "creator" || member.status === "administrator";
  } catch (error) {
    console.error("getChatMember failed:", error?.message || String(error));
    return false;
  }
}

// 消息编辑同步：转发时记录「原消息 <-> 机器人副本」的双向对应关系。
// Telegram 允许编辑的窗口约 48 小时，对应关系存 3 天自动过期
// （D1 hot_kv 优先，无 D1 写 KV，读取 D1 未命中兜底查 KV）。
// 删除消息 Telegram 不通知机器人，无法同步，能同步的只有编辑。
const EMAP_TTL_SECONDS = 3 * 24 * 3600;

// Resolve a message being replied to (by its id in fromChatId) to the
// counterpart copy recorded in emap, or null when there is no mapping
// (info card, bot message, or a message older than the 3-day emap TTL).
// emap 存 D1 hot_kv；未命中兜底查 KV（部署前 3 天内的旧映射）。
async function resolveReplyTarget(env, fromChatId, repliedMessageId) {
  if (!fromChatId || !repliedMessageId) return null;
  try {
    const raw = await hotGet(env, `emap:${fromChatId}:${repliedMessageId}`);
    if (!raw) return null;
    const target = JSON.parse(raw);
    if (target && target.c && target.m) return target;
  } catch {
    return null;
  }
  return null;
}

async function linkMessages(env, aChatId, aMessageId, bChatId, bMessageId) {
  if (!aChatId || !aMessageId || !bChatId || !bMessageId) return;
  const expiresAt = Date.now() + EMAP_TTL_SECONDS * 1000;
  const rows = [
    [`emap:${aChatId}:${aMessageId}`, JSON.stringify({ c: bChatId, m: bMessageId })],
    [`emap:${bChatId}:${bMessageId}`, JSON.stringify({ c: aChatId, m: aMessageId })]
  ];
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.batch(rows.map(([key, value]) =>
        env.BOT_DB.prepare(
          "INSERT INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value, " +
          "expires_at = excluded.expires_at"
        ).bind(key, value, expiresAt)));
      await maybeCleanupHotKv(env);
      return;
    } catch (error) {
      // D1 写失败兜底写 KV，编辑同步不丢。
      console.error("linkMessages D1 failed, fallback KV:",
        error?.message || String(error));
    }
  }
  try {
    for (const [key, value] of rows) {
      await env.BOT_DATA.put(key, value, { expirationTtl: EMAP_TTL_SECONDS });
    }
  } catch (error) {
    // 对应关系写入失败只影响该条消息的编辑同步，不影响转发本身。
    console.error("linkMessages failed:", error?.message || String(error));
  }
}

function buildInputMedia(message) {
  const withCaption = media => {
    if (typeof message.caption === "string") media.caption = message.caption;
    if (message.caption_entities) media.caption_entities = message.caption_entities;
    return media;
  };
  if (Array.isArray(message.photo) && message.photo.length) {
    return withCaption({ type: "photo", media: message.photo[message.photo.length - 1].file_id });
  }
  if (message.video?.file_id) return withCaption({ type: "video", media: message.video.file_id });
  if (message.animation?.file_id) return withCaption({ type: "animation", media: message.animation.file_id });
  if (message.document?.file_id) return withCaption({ type: "document", media: message.document.file_id });
  if (message.audio?.file_id) return withCaption({ type: "audio", media: message.audio.file_id });
  return null;
}

async function handleEditedMessage(edited, env) {
  if (!edited || !edited.chat || !edited.message_id) return;

  // 忽略机器人自己发出的编辑（包括本同步刚改过的副本），避免来回触发。
  const botId = Number(String(env.BOT_TOKEN || "").split(":")[0]);
  if (edited.from && botId && edited.from.id === botId) return;

  let target = await resolveReplyTarget(env, edited.chat.id, edited.message_id);
  if (!target) {
    // 对应关系在转发时写入；刚转发完一两秒内就编辑，KV 兜底路径
    // 可能撞上同步延迟，等 2 秒再查一次，避免漏同步。
    await new Promise(resolve => setTimeout(resolve, 2000));
    target = await resolveReplyTarget(env, edited.chat.id, edited.message_id);
  }
  if (!target) return;

  try {
    if (typeof edited.text === "string") {
      const body = { chat_id: target.c, message_id: target.m, text: edited.text };
      if (edited.entities) body.entities = edited.entities;
      await tg("editMessageText", body, env);
      return;
    }

    const media = buildInputMedia(edited);
    if (media) {
      await tg("editMessageMedia", { chat_id: target.c, message_id: target.m, media }, env);
      return;
    }

    if (typeof edited.caption === "string") {
      const body = { chat_id: target.c, message_id: target.m, caption: edited.caption };
      if (edited.caption_entities) body.caption_entities = edited.caption_entities;
      await tg("editMessageCaption", body, env);
    }
  } catch (error) {
    // 副本已被删除等情况会让编辑失败，记录后忽略，不影响其他消息。
    console.error("Edit sync failed:", error?.message || String(error));
  }
}

const VERIFY_PAGE_HTML = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>真人验证</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    margin: 0; padding: 20px 16px 28px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--tg-theme-bg-color, #ffffff);
    color: var(--tg-theme-text-color, #222222);
    text-align: center;
  }
  h1 { font-size: 20px; margin: 6px 0 4px; }
  .sub { margin: 0 0 16px; font-size: 14px; opacity: .72; }
  #stage {
    position: relative; width: 320px; max-width: 100%; aspect-ratio: 2 / 1;
    margin: 0 auto; border-radius: 12px; overflow: hidden;
    background: var(--tg-theme-secondary-bg-color, #f0f0f2);
    box-shadow: 0 2px 14px rgba(0,0,0,.18);
    touch-action: none; user-select: none; -webkit-user-select: none;
  }
  #bg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  #piece {
    position: absolute; width: 15%; aspect-ratio: 1 / 1; display: block;
    filter: drop-shadow(0 2px 5px rgba(0,0,0,.45)); pointer-events: none;
  }
  #track {
    position: relative; width: 320px; max-width: 100%; height: 46px;
    margin: 18px auto 4px; border-radius: 23px;
    background: var(--tg-theme-secondary-bg-color, #f0f0f2);
    box-shadow: inset 0 1px 4px rgba(0,0,0,.15);
    touch-action: none; user-select: none; -webkit-user-select: none;
  }
  #trackHint {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 13px; opacity: .45; pointer-events: none;
  }
  #handle {
    position: absolute; top: 3px; left: 0; width: 58px; height: 40px; border-radius: 20px;
    background: var(--tg-theme-button-color, #2481cc);
    color: var(--tg-theme-button-text-color, #ffffff);
    display: flex; align-items: center; justify-content: center;
    font-size: 19px; cursor: grab; box-shadow: 0 2px 8px rgba(0,0,0,.3);
  }
  #status { min-height: 22px; margin: 12px 0 6px; font-size: 15px; }
  #status.err { color: #d33; }
  #status.ok { color: #2a9d3a; font-weight: 600; }
  .linkbtn {
    border: none; background: none; font-size: 14px; cursor: pointer;
    color: var(--tg-theme-link-color, #2481cc); padding: 8px 12px;
  }
  .linkbtn:disabled { opacity: .4; cursor: default; }
</style>
</head>
<body>
  <h1>🧩 真人验证</h1>
  <p class="sub">拖动滑块，把拼图块对准图中的缺口</p>
  <div id="sliderBox">
    <div id="stage"><img id="bg" alt=""><img id="piece" alt=""></div>
    <div id="track"><div id="trackHint">拖动滑块完成拼图</div><div id="handle">⇆</div></div>
  </div>
  <p id="status">加载中…</p>
  <button id="refresh" class="linkbtn" type="button">换一张</button>
  <button id="toQuiz" class="linkbtn" type="button">遇到问题？改用答题验证</button>
<script>
(function () {
  var tg = window.Telegram && window.Telegram.WebApp;
  var initData = tg ? (tg.initData || "") : "";
  var stage = document.getElementById("stage");
  var bg = document.getElementById("bg");
  var piece = document.getElementById("piece");
  var track = document.getElementById("track");
  var handle = document.getElementById("handle");
  var status = document.getElementById("status");
  var refreshBtn = document.getElementById("refresh");
  var toQuizBtn = document.getElementById("toQuiz");
  var S = null; // { nonce, w, h, piece, py }
  var dragT = 0, dragging = false, busy = false;

  function setStatus(text, cls) {
    status.textContent = text;
    status.className = cls || "";
  }
  function layout() {
    if (!S) return;
    var stageW = stage.clientWidth;
    var scale = stageW / S.w;
    piece.style.top = (S.py * scale) + "px";
    piece.style.left = (dragT * (S.w - S.piece) * scale) + "px";
    var trackW = track.clientWidth;
    handle.style.left = (dragT * (trackW - handle.offsetWidth)) + "px";
  }
  function loadChallenge() {
    busy = true; refreshBtn.disabled = true;
    setStatus("加载中…");
    fetch("/verify/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false; refreshBtn.disabled = false;
      if (!data || !data.ok) {
        if (data && data.error === "cooldown") {
          setStatus("错误次数过多，请 1 分钟后再试。", "err");
        }
        else if (data && data.error === "banned") setStatus("你目前无法使用此机器人。", "err");
        else setStatus("加载失败，请关闭后重试。", "err");
        return;
      }
      S = data; dragT = 0;
      bg.src = "/verify/img?nonce=" + S.nonce + "&part=bg";
      piece.src = "/verify/img?nonce=" + S.nonce + "&part=piece";
      layout();
      setStatus("拖动滑块，把拼图块对准缺口。");
    }).catch(function () {
      busy = false; refreshBtn.disabled = false;
      setStatus("网络错误，请重试。", "err");
    });
  }
  function submit() {
    if (!S || busy) return;
    busy = true;
    var x = Math.round(dragT * (S.w - S.piece));
    fetch("/verify/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData, nonce: S.nonce, x: x })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false;
      if (data && data.ok) {
        setStatus("✅ 验证通过！正在返回聊天…", "ok");
        if (tg) { try { tg.close(); } catch (e) {} }
        return;
      }
      if (data && data.error === "locked") {
        setStatus("滑块错误次数过多，请关闭页面改用答题验证，或 1 分钟后再试。", "err");
        S = null;
        return;
      }
      if (data && data.error === "expired") {
        setStatus("拼图已过期，已为你换一张。", "err");
        loadChallenge();
        return;
      }
      setStatus("位置不对，再试一次。", "err");
      dragT = 0; layout();
    }).catch(function () {
      busy = false;
      setStatus("网络错误，请重试。", "err");
    });
  }
  function pointerX(evt) {
    if (evt.touches && evt.touches.length) return evt.touches[0].clientX;
    return evt.clientX;
  }
  function onMove(evt) {
    if (!dragging || !S) return;
    var rect = track.getBoundingClientRect();
    var usable = rect.width - handle.offsetWidth;
    var t = (pointerX(evt) - rect.left - handle.offsetWidth / 2) / usable;
    dragT = Math.max(0, Math.min(1, t));
    layout();
    if (evt.cancelable) evt.preventDefault();
  }
  function onDown(evt) {
    if (!S || busy) return;
    dragging = true;
    onMove(evt);
    if (evt.cancelable) evt.preventDefault();
  }
  function onUp() {
    if (!dragging) return;
    dragging = false;
    submit();
  }
  [track, stage].forEach(function (el) {
    el.addEventListener("pointerdown", onDown);
  });
  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("resize", layout);
  refreshBtn.addEventListener("click", function () {
    if (busy) return;
    loadChallenge();
  });
  toQuizBtn.addEventListener("click", function () {
    if (busy) return;
    busy = true; toQuizBtn.disabled = true;
    setStatus("正在发送答题验证到聊天…");
    fetch("/verify/toquiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false; toQuizBtn.disabled = false;
      if (data && data.ok) {
        setStatus("✅ 已发送到聊天，返回聊天答题即可。", "ok");
        if (tg) { try { tg.close(); } catch (e) {} }
        return;
      }
      if (data && data.error === "cooldown") setStatus("错误次数过多，请 1 分钟后再试。", "err");
      else if (data && data.error === "banned") setStatus("你目前无法使用此机器人。", "err");
      else setStatus("发送失败，请重试。", "err");
    }).catch(function () {
      busy = false; toQuizBtn.disabled = false;
      setStatus("网络错误，请重试。", "err");
    });
  });

  if (tg) { try { tg.ready(); tg.expand(); } catch (e) {} }
  if (!initData) {
    setStatus("请从 Telegram 里打开本页完成验证。", "err");
    refreshBtn.disabled = true;
    toQuizBtn.disabled = true;
    return;
  }
  loadChallenge();
})();
</script>
</body>
</html>
`;

// ================= 私聊真人验证（滑动验证 / 答题验证） =================
// 流程：未验证用户（含老用户）私聊发消息 → 消息先扣在 KV（vhold:），
// 机器人回一条带两个并排按钮的验证提示：「🧩 滑动验证」打开小程序
// 验证页，只做滑块拼图（/verify/submit 核对，拼图缺口坐标只存
// 服务端）；「🧮 答题验证」直接在聊天里答三数加减题（答案 0–20，
// 正确答案只存服务端 vquiz:）。通过后写入 verified:（永久免验证），并把
// 扣下的消息按原顺序走正常流程补转发。
// BotFather 无需任何设置：内联按钮的 web_app 直接打开 Worker 的
// /verify 页面。答错 3 次与滑块共用 60 秒冷却（vcool:）；题目 5 分钟过期。
// 存储键（D1 hot_kv，旧 KV 同名键只读迁移）：vhold:<userId> /
// vprompt:<userId> / vprompt_msgs:<userId> / vquiz_msgs:<userId> /
// vchal:<nonce> / vchal_user:<userId> / vquiz:<userId> / vcool:<userId>；
// verified 标记在 D1 user_state，并低频同步一份 KV verified:<userId>。

let selfOrigin = "";

async function isVerified(userId, env, state = null) {
  if (state) return Boolean(state.verified);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.verified);
  return (await env.BOT_DATA.get(`verified:${userId}`)) === "1";
}

async function holdMessage(message, env, state = null) {
  const userId = String(message.from.id);
  const key = `vhold:${userId}`;
  let list = [];
  try {
    list = JSON.parse((await hotGet(env, key)) || "[]");
  } catch {
    list = [];
  }
  if (Array.isArray(list) && list.length < 5) {
    list.push(message);
    await hotPut(env, key, JSON.stringify(list), 86400);
    if (state) state.heldRaw = JSON.stringify(list);
  }
}

// 删除之前发出的验证消息（带滑动/答题按钮的提示、聊天答题题目），
// 避免用户验证通过后还留着旧按钮/旧题目重复点。消息 ID 分别存在
// vprompt_msgs:（提示）与 vquiz_msgs:（答题题目）。
async function deleteVerifyMessages(userId, env, keys, beforeTs = Infinity) {
  for (const key of keys) {
    let list = [];
    try {
      list = JSON.parse((await hotGet(env, `${key}:${userId}`)) || "[]");
    } catch {
      list = [];
    }
    if (!Array.isArray(list)) list = [];
    // 只删 beforeTs 之前发出的；之后新发的（如下一轮验证）保留。
    const targets = list.filter(item => item && item.chat_id && item.message_id &&
      (typeof item.ts !== "number" || item.ts <= beforeTs));
    const remaining = list.filter(item => !targets.includes(item));
    if (remaining.length === 0) {
      if (list.length > 0) await hotDelete(env, `${key}:${userId}`);
    } else if (targets.length > 0) {
      await hotPut(env, `${key}:${userId}`, JSON.stringify(remaining),
        7 * 24 * 3600);
    }
    for (const item of targets) {
      try {
        await tg("deleteMessage", { chat_id: item.chat_id, message_id: item.message_id }, env);
      } catch {}
    }
  }
}

async function deleteVerifyPrompts(userId, env, beforeTs = Infinity) {
  await deleteVerifyMessages(userId, env, ["vprompt_msgs", "vquiz_msgs"], beforeTs);
}

async function sendVerifyPrompt(message, env, force = false) {
  const userId = String(message.from.id);
  const now = Date.now();
  if (!force) {
    const last = Number((await hotGet(env, `vprompt:${userId}`)) || 0);
    if (now - last < 10 * 60 * 1000) return;
  }
  await hotPut(env, `vprompt:${userId}`, String(now), 3600);
  const keyboard = {
    inline_keyboard: [[
      ...(selfOrigin
        ? [{ text: "🧩 滑动验证", web_app: { url: `${selfOrigin}/verify` } }]
        : []),
      { text: "🧮 答题验证", callback_data: "vnet" }
    ]]
  };
  // 发新提示前先删掉旧提示，聊天里只留最新一条验证消息。
  await deleteVerifyPrompts(userId, env);
  const sent = await tg("sendMessage", {
    chat_id: message.chat.id,
    text: [
      "👋 第一次联系需要先完成一次真人验证。",
      "",
      "点击下方按钮，滑动验证或答题即可通过验证——只需这一次，之后直接聊天。",
      "",
      "验证完成后，你刚才发送的消息会自动转给管理员。"
    ].join("\n"),
    reply_markup: keyboard
  }, env);
  if (sent && sent.message_id) {
    await hotPut(env, `vprompt_msgs:${userId}`,
      JSON.stringify([{ chat_id: message.chat.id, message_id: sent.message_id, ts: Date.now() }]),
      7 * 24 * 3600);
  }
}

async function replayHeldMessages(userId, env, state = null) {
  const key = `vhold:${userId}`;
  const raw = state && state.heldRaw !== undefined
    ? state.heldRaw : await hotGet(env, key);
  let list = [];
  try {
    list = JSON.parse(raw || "[]");
  } catch {
    list = [];
  }
  if (!Array.isArray(list) || list.length === 0) return;
  // 成功一条才删一条：先转发、后清理。旧实现先删后转，一条失败
  // （如建话题撞上 Telegram 临时错误）整批扣留消息就永久卡死，
  // 用户却已收到「已转给管理员」的通知（2026-12-02 实测事故）。
  const doneIds = new Set();
  for (const held of list) {
    if (held && held.from && held.chat) {
      // 逐条隔离：一条补转发失败不能连累后面几条一起丢。
      try {
        await processUserMessage(held, env, { skipAck: true, state });
        doneIds.add(held.message_id);
      } catch (e) {
        console.error("replay held message failed", userId, e && e.message);
      }
    } else if (held) {
      doneIds.add(held.message_id);
    }
  }
  if (doneIds.size === 0) return;
  // 重新读取当前扣留列表再删已成功的：回放期间新扣下的消息
  // 不能被误删。
  let current = [];
  try {
    current = JSON.parse((await hotGet(env, key)) || "[]");
  } catch {
    current = [];
  }
  if (!Array.isArray(current)) current = [];
  const remaining = current.filter(m => !doneIds.has(m && m.message_id));
  if (remaining.length === 0) {
    await hotDelete(env, key);
    if (state) state.heldRaw = null;
  } else if (remaining.length !== current.length) {
    await hotPut(env, key, JSON.stringify(remaining), 86400);
    if (state) state.heldRaw = JSON.stringify(remaining);
  }
}

async function validateInitData(initData, botToken) {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const encoder = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const secretBytes = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken));
    const key = await crypto.subtle.importKey(
      "raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(checkString));
    const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== hash) return null;
    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Date.now() / 1000 - authDate > 3600) return null;
    const user = JSON.parse(params.get("user") || "null");
    if (!user || !user.id) return null;
    return user;
  } catch {
    return null;
  }
}

// ---------- 拼图图片生成（种子确定性渲染，Worker 本地出 PNG） ----------
const PUZZLE_W = 320;
const PUZZLE_H = 160;
const PIECE_SIZE = 48;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PUZZLE_PALETTES = [
  { top: [43, 72, 128], bottom: [122, 178, 224], accents: [[255, 183, 77], [129, 212, 250], [255, 138, 128], [179, 157, 217]] },
  { top: [27, 94, 79], bottom: [129, 199, 168], accents: [[255, 213, 79], [255, 138, 128], [144, 202, 249], [255, 255, 255]] },
  { top: [84, 52, 128], bottom: [186, 143, 216], accents: [[255, 171, 145], [128, 222, 234], [255, 241, 118], [255, 255, 255]] },
  { top: [146, 74, 42], bottom: [240, 178, 106], accents: [[129, 212, 250], [255, 255, 255], [179, 157, 217], [255, 110, 110]] }
];

function renderScene(seed) {
  const rnd = mulberry32(seed);
  const palette = PUZZLE_PALETTES[Math.floor(rnd() * PUZZLE_PALETTES.length)];
  const px = new Uint8Array(PUZZLE_W * PUZZLE_H * 4);
  for (let y = 0; y < PUZZLE_H; y++) {
    const t = y / (PUZZLE_H - 1);
    const r = Math.round(palette.top[0] + (palette.bottom[0] - palette.top[0]) * t);
    const g = Math.round(palette.top[1] + (palette.bottom[1] - palette.top[1]) * t);
    const b = Math.round(palette.top[2] + (palette.bottom[2] - palette.top[2]) * t);
    for (let x = 0; x < PUZZLE_W; x++) {
      const i = (y * PUZZLE_W + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
    }
  }
  const blend = (x, y, color, alpha) => {
    if (x < 0 || y < 0 || x >= PUZZLE_W || y >= PUZZLE_H) return;
    const i = (y * PUZZLE_W + x) * 4;
    px[i] = Math.round(px[i] * (1 - alpha) + color[0] * alpha);
    px[i + 1] = Math.round(px[i + 1] * (1 - alpha) + color[1] * alpha);
    px[i + 2] = Math.round(px[i + 2] * (1 - alpha) + color[2] * alpha);
  };
  for (let c = 0; c < 26; c++) {
    const cx = Math.floor(rnd() * PUZZLE_W);
    const cy = Math.floor(rnd() * PUZZLE_H);
    const radius = 8 + Math.floor(rnd() * 34);
    const color = palette.accents[Math.floor(rnd() * palette.accents.length)];
    const alpha = 0.1 + rnd() * 0.2;
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= radius * radius) blend(x, y, color, alpha);
      }
    }
  }
  for (let s = 0; s < 350; s++) {
    const x = Math.floor(rnd() * PUZZLE_W);
    const y = Math.floor(rnd() * PUZZLE_H);
    blend(x, y, rnd() > 0.5 ? [255, 255, 255] : [0, 0, 0], 0.05 + rnd() * 0.08);
  }
  return px;
}

function insideRoundedRect(x, y, rx, ry, w, h, r) {
  const cx = Math.max(rx + r, Math.min(x, rx + w - r));
  const cy = Math.max(ry + r, Math.min(y, ry + h - r));
  const dx = x - cx, dy = y - cy;
  return x >= rx && x < rx + w && y >= ry && y < ry + h && dx * dx + dy * dy <= r * r;
}

function drawGap(px, gx, gy) {
  for (let y = gy - 2; y < gy + PIECE_SIZE + 2; y++) {
    for (let x = gx - 2; x < gx + PIECE_SIZE + 2; x++) {
      if (x < 0 || y < 0 || x >= PUZZLE_W || y >= PUZZLE_H) continue;
      const outer = insideRoundedRect(x, y, gx, gy, PIECE_SIZE, PIECE_SIZE, 9);
      const inner = insideRoundedRect(x, y, gx + 2, gy + 2, PIECE_SIZE - 4, PIECE_SIZE - 4, 7);
      const i = (y * PUZZLE_W + x) * 4;
      if (outer && !inner) {
        px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = 235;
      } else if (inner) {
        px[i] = Math.round(px[i] * 0.35);
        px[i + 1] = Math.round(px[i + 1] * 0.35);
        px[i + 2] = Math.round(px[i + 2] * 0.35);
      }
    }
  }
}

function cropPiece(px, gx, gy) {
  const out = new Uint8Array(PIECE_SIZE * PIECE_SIZE * 4);
  for (let y = 0; y < PIECE_SIZE; y++) {
    for (let x = 0; x < PIECE_SIZE; x++) {
      const oi = (y * PIECE_SIZE + x) * 4;
      if (!insideRoundedRect(x, y, 0, 0, PIECE_SIZE, PIECE_SIZE, 9)) {
        out[oi + 3] = 0;
        continue;
      }
      const si = ((gy + y) * PUZZLE_W + (gx + x)) * 4;
      out[oi] = px[si]; out[oi + 1] = px[si + 1]; out[oi + 2] = px[si + 2]; out[oi + 3] = 255;
      const inner = insideRoundedRect(x, y, 2, 2, PIECE_SIZE - 4, PIECE_SIZE - 4, 7);
      if (!inner) {
        out[oi] = 255; out[oi + 1] = 255; out[oi + 2] = 255; out[oi + 3] = 225;
      }
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8), 0);
  crcData.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

async function encodePNG(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  const compressedStream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  const compressed = new Uint8Array(await new Response(compressedStream).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

// ---------- 验证接口 ----------

// ---------- 答题验证（三数加减，聊天内答题） ----------
// 题目由服务端随机生成：a ± b ± c = ?（a 取 2–12，b、c 取 1–9，两个
// 运算符随机、加法略多；中间结果与最终答案都必须 >= 0，最终答案
// <= 20，不满足就重新生成）。正确答案只存服务端 vquiz:；4 个选项是
// 答案加 3 个相近的干扰数（0–30 内、互不重复、顺序打乱）。答错换
// 新题，答错 3 次与滑块共用 60 秒
// 冷却（vcool:）；题目 5 分钟过期。
function makeQuizQuestion() {
  let a, b, c, op1, op2, mid, ans;
  do {
    a = 2 + Math.floor(Math.random() * 11); // 2..12
    b = 1 + Math.floor(Math.random() * 9); // 1..9
    c = 1 + Math.floor(Math.random() * 9); // 1..9
    op1 = Math.random() < 0.6 ? 1 : -1;
    op2 = Math.random() < 0.6 ? 1 : -1;
    mid = a + op1 * b;
    ans = mid + op2 * c;
  } while (mid < 0 || ans < 0 || ans > 20);
  const picked = new Set();
  const offsets = [1, -1, 2, -2, 3, -3, 10, -10, 4, -4, 5, -5];
  for (let i = offsets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [offsets[i], offsets[j]] = [offsets[j], offsets[i]];
  }
  for (const off of offsets) {
    if (picked.size >= 3) break;
    const v = ans + off;
    if (v >= 0 && v <= 30 && v !== ans) picked.add(v);
  }
  // 偏移凑不齐 3 个时从 0..30 顺序补足（ans <= 20，必然补得齐）。
  for (let v = 0; picked.size < 3 && v <= 30; v++) {
    if (v !== ans) picked.add(v);
  }
  const options = [String(ans), ...[...picked].map(String)];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return {
    q: `${a} ${op1 > 0 ? "+" : "-"} ${b} ${op2 > 0 ? "+" : "-"} ${c} = ?`,
    options,
    correct: options.indexOf(String(ans))
  };
}

async function sliderFailTotal(userId, env) {
  return Number((await hotGet(env, `vfail:${userId}`)) || 0);
}

// 验证通过的统一收尾（滑块与答题共用）：删验证提示消息、打标、
// 清失败计数、发确认、补转发扣下的消息；封禁用户只清扣留并提示。
// 已验证过再走进来（旧按钮重复点）只删提示，不重复发通过通知。
async function completeVerification(userId, env, ctx, extraMsgs = [], state = null) {
  const passTs = Date.now();
  // 已知 ID 的验证消息（如刚答对的那道题）直接删，不依赖存储记录。
  for (const item of extraMsgs) {
    if (!item || !item.chat_id || !item.message_id) continue;
    try {
      await tg("deleteMessage", { chat_id: item.chat_id, message_id: item.message_id }, env);
    } catch {}
  }
  await deleteVerifyPrompts(userId, env, passTs);
  // 刚写入的题目/提示记录在 KV 兜底路径可能还没同步到本次读取，
  // 当场删不到。后台延迟重试几轮，只删通过时刻之前发出的验证消息，
  // 不会误删下一轮验证的新消息。
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil((async () => {
      for (const delay of [3000, 10000, 30000]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        try {
          if (await isVerified(userId, env)) {
            await deleteVerifyPrompts(userId, env, passTs);
          }
        } catch {}
      }
    })());
  }
  await hotDelete(env, `vprompt:${userId}`);
  if (!state) state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) return;
  await markVerified(env, userId, state);
  await hotDelete(env, `vfail:${userId}`);
  if (await isBanned(userId, env, state)) {
    await hotDelete(env, `vhold:${userId}`);
    if (state) state.heldRaw = null;
    await tg("sendMessage", {
      chat_id: Number(userId),
      text: "你目前无法向此机器人发送消息。"
    }, env);
    return;
  }
  // 先补转发再发通知：旧顺序先通知后补发，补发失败时用户已被告知
  // 「已转给管理员」而消息实际卡死（2026-12-02 实测）。补发后仍有
  // 残留时改用如实文案，残留会在用户下次发消息时自愈补发。
  await replayHeldMessages(userId, env, state);
  // 回放中触发自动封禁：封禁提醒已按静默设置处理，这里不再发
  // 「验证通过、消息已转发」的成功通知。
  const fresh = await loadUserState(env, userId);
  if (fresh ? fresh.banned : await isBanned(userId, env)) return;
  const stillHeld = state && state.heldRaw !== undefined
    ? state.heldRaw : await hotGet(env, `vhold:${userId}`);
  const passNotice = await tg("sendMessage", {
    chat_id: Number(userId),
    text: stillHeld
      ? "✅ 验证通过！你的消息已收到，管理员会尽快查看。之后直接发消息即可，不用再验证。"
      : "✅ 验证通过！你的消息已转给管理员，之后直接发消息即可，不用再验证。"
  }, env);
  // 验证通过通知 10 秒后自动删除，保持聊天干净。
  if (passNotice && passNotice.message_id && ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil((async () => {
      await new Promise(resolve => setTimeout(resolve, 10000));
      try {
        await tg("deleteMessage", {
          chat_id: Number(userId),
          message_id: passNotice.message_id
        }, env);
      } catch {}
    })());
  }
}

// ---------- 聊天答题验证（验证页打不开时的全网通入口） ----------
// 验证页托管在 workers.dev，部分网络打不开。提示消息上的
// 「🧮 答题验证」按钮走 callback，全程在 Telegram 内出题点选，
// 不依赖任何外部网络。题目生成器、vquiz: 状态和
// completeVerification 收尾与滑动验证共用防刷规则。
async function sendChatQuiz(userId, chatId, env) {
  let fails = 0;
  try {
    const existing = JSON.parse((await hotGet(env, `vquiz:${userId}`)) || "null");
    if (existing && typeof existing.fails === "number") fails = existing.fails;
  } catch {}
  const question = makeQuizQuestion();
  const record = { correct: question.correct, fails, exp: Date.now() + 5 * 60 * 1000 };
  await hotPut(env, `vquiz:${userId}`, JSON.stringify(record), 360);
  // 发新题前先删旧题，聊天里只留一道题；新题 ID 记录下来，
  // 验证通过时与提示消息一起删除。
  await deleteVerifyMessages(userId, env, ["vquiz_msgs"]);
  const sent = await tg("sendMessage", {
    chat_id: chatId,
    text: `答题验证（答对即可通过）：\n\n${question.q}`,
    reply_markup: {
      inline_keyboard: question.options.map((opt, i) => [{ text: opt, callback_data: `vq:${i}` }])
    }
  }, env);
  if (sent && sent.message_id) {
    await hotPut(env, `vquiz_msgs:${userId}`,
      JSON.stringify([{ chat_id: chatId, message_id: sent.message_id, ts: Date.now() }]),
      7 * 24 * 3600);
  }
}

// 滑动验证页「遇到问题？改用答题验证」：把答题题目发到聊天里。
async function handleVerifyToQuiz(request, env) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) return Response.json({ ok: true, already: true });
  if (await isBanned(userId, env, state)) {
    return Response.json({ ok: false, error: "banned" }, { status: 403 });
  }
  const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
  if (Date.now() < cooldownUntil) {
    return Response.json({ ok: false, error: "cooldown" }, { status: 429 });
  }
  await sendChatQuiz(userId, Number(userId), env);
  return Response.json({ ok: true });
}

async function handleCallbackQuery(query, env, ctx) {
  const userId = String(query.from?.id || "");
  const chat = query.message?.chat;
  const messageId = query.message?.message_id;
  const data = query.data || "";
  const answer = async (text) => {
    try {
      await tg("answerCallbackQuery", {
        callback_query_id: query.id,
        ...(text ? { text } : {})
      }, env);
    } catch {}
  };
  if (data.startsWith("card:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以操作。");
      return;
    }
    const [, action, targetId] = data.split(":");
    if (!/^\d+$/.test(targetId || "")) { await answer(); return; }
    if (action === "wl") {
      if (await isWhitelisted(targetId, env)) {
        await answer("该用户已在白名单。");
      } else {
        await addWhitelist(targetId, env);
        await answer("已加入白名单，全部豁免。");
      }
      return;
    }
    if (action === "ban") {
      if (await isBanned(targetId, env)) {
        await answer("该用户已被封禁。");
      } else {
        await banUser(targetId, {
          reason: "管理员手动封禁（资料卡）", text: "", source: "manual"
        }, env);
        await answer("已拉黑该用户。");
      }
      return;
    }
    if (action === "clear") {
      // 清空不可恢复，先把卡片按钮换成确认/取消，防误触。
      await answer("确认要清空该用户侧能删的全部消息吗？");
      if (messageId) {
        try {
          await tg("editMessageReplyMarkup", {
            chat_id: chat.id, message_id: messageId,
            reply_markup: { inline_keyboard: [[
              { text: "确认清空", callback_data: `card:clearok:${targetId}` },
              { text: "取消", callback_data: `card:cancel:${targetId}` }
            ]] }
          }, env);
        } catch {}
      }
      return;
    }
    if (action === "cancel") {
      await answer("已取消。");
      if (messageId) {
        try {
          await tg("editMessageReplyMarkup", {
            chat_id: chat.id, message_id: messageId,
            reply_markup: userCardButtons(targetId)
          }, env);
        } catch {}
      }
      return;
    }
    if (action === "clearok") {
      const count = await clearUserMessages(targetId, env);
      await answer(`已清空（48 小时外的删不了）。`);
      if (messageId) {
        try {
          await tg("editMessageReplyMarkup", {
            chat_id: chat.id, message_id: messageId,
            reply_markup: userCardButtons(targetId)
          }, env);
        } catch {}
      }
      return;
    }
    await answer();
    return;
  }
  if (data.startsWith("banned:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以查看封禁名单。");
      return;
    }
    const page = Number(data.slice("banned:".length));
    const listed = await buildBannedListPage(page, env);
    await answer();
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id,
          message_id: messageId,
          text: listed.text,
          ...(listed.replyMarkup ? { reply_markup: listed.replyMarkup } : {})
        }, env);
      } catch (e) {
        console.error("banned list page edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data.startsWith("whitelist:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以查看白名单。");
      return;
    }
    const page = Number(data.slice("whitelist:".length));
    const listed = await buildWhitelistPage(page, env);
    await answer();
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id,
          message_id: messageId,
          text: listed.text,
          ...(listed.replyMarkup ? { reply_markup: listed.replyMarkup } : {})
        }, env);
      } catch (e) {
        console.error("whitelist page edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data.startsWith("antispam:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以调整拦截强度。");
      return;
    }
    const level = data.slice("antispam:".length);
    if (!ANTISPAM_LEVELS.some(item => item.key === level)) {
      await answer();
      return;
    }
    await env.BOT_DATA.put("config:antispam_level", level);
    invalidateConfig(env, "antispam_level");
    await answer(`拦截强度已切换为：${antispamLevelLabel(level)}`);
    const panel = await buildAntispamPanel(env);
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: panel.text, reply_markup: panel.replyMarkup
        }, env);
      } catch (e) {
        console.error("antispam panel edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data.startsWith("kwgroup:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以调整屏蔽词预设。");
      return;
    }
    const group = KEYWORD_PRESET_GROUPS.find(
      item => item.id === data.slice("kwgroup:".length));
    if (!group) {
      await answer();
      return;
    }
    const words = await getWords(env);
    let next;
    let toast;
    if (keywordGroupEnabled(group, words)) {
      const remove = new Set(group.keywords.map(word => word.toLowerCase()));
      next = words.filter(word => !remove.has(String(word).toLowerCase()));
      toast = `已停用「${group.label}」，移出 ${words.length - next.length} 个词`;
    } else {
      const existing = new Set(words.map(word => String(word).toLowerCase()));
      const added = group.keywords.filter(word => !existing.has(word.toLowerCase()));
      next = [...words, ...added];
      toast = `已启用「${group.label}」，加入 ${added.length} 个词`;
    }
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(next));
    invalidateConfig(env, "blocked_words");
    await answer(toast);
    const panel = await buildAntispamPanel(env);
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: panel.text, reply_markup: panel.replyMarkup
        }, env);
      } catch (e) {
        console.error("kwgroup panel edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data === "appeal:start") {
    if (!chat || chat.type !== "private") {
      await answer();
      return;
    }
    const info = await getBanInfo(userId, env);
    if (!(await isBanned(userId, env)) || info?.source !== "antispam") {
      await answer("你当前没有可申诉的封禁。");
      return;
    }
    const appeal = await getAppeal(userId, env);
    if (appeal?.status === "pending") {
      await answer("解封申请已提交，等待管理员审核。");
      return;
    }
    if (appeal?.status === "rejected") {
      await answer("解封申请未通过，无法再申请。");
      return;
    }
    await setAppealState(env, userId, "await_slider");
    await answer();
    await tg("sendMessage", {
      chat_id: chat.id,
      text: "申请解封前请先完成滑动验证，验证通过后按提示提交解封说明。",
      reply_markup: selfOrigin ? {
        inline_keyboard: [[
          { text: "🧩 滑动验证", web_app: { url: `${selfOrigin}/verify` } }
        ]]
      } : undefined
    }, env);
    return;
  }
  if (data.startsWith("appeal:ok:") || data.startsWith("appeal:no:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有管理群管理员可以审核解封申请。");
      return;
    }
    const approved = data.startsWith("appeal:ok:");
    const targetId = data.slice("appeal:ok:".length);
    const appeal = await getAppeal(targetId, env);
    if (!appeal || appeal.status !== "pending") {
      await answer("这条申请已处理或不存在。");
      return;
    }
    appeal.status = approved ? "approved" : "rejected";
    appeal.decidedAt = Date.now();
    await saveAppeal(targetId, appeal, env);
    await setAppealState(env, targetId, null);
    if (approved) await unbanUser(targetId, env);
    await answer(approved ? "已通过解封。" : "已驳回，继续封禁。");
    if (messageId && query.message?.text) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: query.message.text +
            `\n\n${approved ? "✅ 已通过解封" : "❌ 未通过，继续封禁"}（审核人：${displayName(query.from)}）`
        }, env);
      } catch (e) {
        console.error("appeal card edit failed:", e?.message || String(e));
      }
    }
    try {
      await tg("sendMessage", {
        chat_id: Number(targetId),
        text: approved
          ? "✅ 你的解封申请已通过，封禁已解除，现在可以直接发消息联系管理员。"
          : "❌ 你的解封申请未通过审核，封禁继续有效，无法再申请。"
      }, env);
    } catch {}
    return;
  }
  if (!userId || !chat || chat.type !== "private") {
    await answer();
    return;
  }
  const state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) {
    await answer("你已经验证过了，可以直接发消息。");
    // 残留的验证消息（提示/旧题目）顺手删掉，不留重复验证入口。
    if ((data === "vnet" || data.startsWith("vq:")) && messageId) {
      try {
        await tg("deleteMessage", { chat_id: chat.id, message_id: messageId }, env);
      } catch {}
      await deleteVerifyPrompts(userId, env);
    }
    return;
  }
  if (await isBanned(userId, env, state)) {
    await answer("你目前无法使用此机器人。");
    return;
  }
  if (data === "vnet") {
    const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
    if (Date.now() < cooldownUntil) {
      await answer("错误次数过多，请 1 分钟后再试。");
      return;
    }
    await answer();
    await sendChatQuiz(userId, chat.id, env);
    return;
  }
  if (data.startsWith("vq:")) {
    const choice = Number(data.slice(3));
    const raw = await hotGet(env, `vquiz:${userId}`);
    if (!raw) {
      await answer("题目已过期，请重新点验证按钮。");
      return;
    }
    const record = JSON.parse(raw);
    if (Date.now() > record.exp) {
      await hotDelete(env, `vquiz:${userId}`);
      await answer("题目已过期，请重新点验证按钮。");
      return;
    }
    if (choice === record.correct) {
      await hotDelete(env, `vquiz:${userId}`);
      await answer("✅ 答对了！");
      await completeVerification(userId, env, ctx,
        messageId ? [{ chat_id: chat.id, message_id: messageId }] : [], state);
      return;
    }
    record.fails += 1;
    if (record.fails >= 3) {
      await hotDelete(env, `vquiz:${userId}`);
      await hotPut(env, `vcool:${userId}`, String(Date.now() + 60 * 1000), 120);
      await answer("答错次数过多，请 1 分钟后再试。");
      if (messageId) {
        try {
          await tg("editMessageText", {
            chat_id: chat.id,
            message_id: messageId,
            text: "❌ 答错次数过多，请 1 分钟后重新验证。"
          }, env);
        } catch {}
      }
      return;
    }
    const question = makeQuizQuestion();
    const next = { correct: question.correct, fails: record.fails, exp: record.exp };
    await hotPut(env, `vquiz:${userId}`, JSON.stringify(next), 360);
    await answer("答错了，换一题再试。");
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id,
          message_id: messageId,
          text: `答题验证（答对即可通过）：\n\n${question.q}`,
          reply_markup: {
            inline_keyboard: question.options.map((opt, i) => [{ text: opt, callback_data: `vq:${i}` }])
          }
        }, env);
      } catch {}
    }
    return;
  }
  await answer();
}

async function handleVerifyChallenge(request, env) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const state = await loadUserState(env, userId);
  if (await isBanned(userId, env, state)) {
    // 反广告申诉人就是被封状态，滑动验证是申诉前置步骤，放行拿题。
    const appealState = await getAppealState(env, userId, state);
    if (appealState !== "await_slider") {
      return Response.json({ ok: false, error: "banned" }, { status: 403 });
    }
  }
  const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
  if (Date.now() < cooldownUntil) {
    return Response.json({ ok: false, error: "cooldown" }, { status: 429 });
  }
  const oldNonce = await hotGet(env, `vchal_user:${userId}`);
  if (oldNonce) await hotDelete(env, `vchal:${oldNonce}`);
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  const gx = 56 + Math.floor(rnd() * (PUZZLE_W - PIECE_SIZE - 72));
  const gy = 14 + Math.floor(rnd() * (PUZZLE_H - PIECE_SIZE - 28));
  const record = {
    userId, seed, gx, gy,
    exp: Date.now() + 5 * 60 * 1000,
    fails: 0,
    createdAt: Date.now()
  };
  await hotPut(env, `vchal:${nonce}`, JSON.stringify(record), 360);
  await hotPut(env, `vchal_user:${userId}`, nonce, 360);
  // 只下发拼图块的纵向位置（gy），横向缺口坐标 gx 只存服务端。
  const failsTotal = await sliderFailTotal(userId, env);
  return Response.json({ ok: true, nonce, w: PUZZLE_W, h: PUZZLE_H, piece: PIECE_SIZE, py: gy, failsTotal });
}

async function handleVerifyImg(url, env) {
  const nonce = url.searchParams.get("nonce") || "";
  const part = url.searchParams.get("part");
  const raw = nonce ? await hotGet(env, `vchal:${nonce}`) : null;
  if (!raw) return new Response("Not found", { status: 404 });
  const record = JSON.parse(raw);
  if (Date.now() > record.exp) return new Response("Gone", { status: 410 });
  const scene = renderScene(record.seed);
  let png;
  if (part === "piece") {
    png = await encodePNG(PIECE_SIZE, PIECE_SIZE, cropPiece(scene, record.gx, record.gy));
  } else {
    drawGap(scene, record.gx, record.gy);
    png = await encodePNG(PUZZLE_W, PUZZLE_H, scene);
  }
  return new Response(png, {
    headers: { "content-type": "image/png", "cache-control": "no-store" }
  });
}

async function handleVerifySubmit(request, env, ctx) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const nonce = String(body?.nonce || "");
  const raw = nonce ? await hotGet(env, `vchal:${nonce}`) : null;
  if (!raw) return Response.json({ ok: false, error: "expired" });
  const record = JSON.parse(raw);
  if (record.userId !== userId || Date.now() > record.exp) {
    return Response.json({ ok: false, error: "expired" });
  }
  const x = Number(body?.x);
  const elapsed = Date.now() - record.createdAt;
  const passed = Number.isFinite(x) && Math.abs(x - record.gx) <= 8 && elapsed >= 700;
  if (!passed) {
    record.fails += 1;
    const failsTotal = (await sliderFailTotal(userId, env)) + 1;
    await hotPut(env, `vfail:${userId}`, String(failsTotal), 3600);
    if (record.fails >= 3) {
      await hotDelete(env, `vchal:${nonce}`);
      await hotDelete(env, `vchal_user:${userId}`);
      await hotPut(env, `vcool:${userId}`, String(Date.now() + 60 * 1000), 120);
      return Response.json({ ok: false, error: "locked", failsTotal });
    }
    await hotPut(env, `vchal:${nonce}`, JSON.stringify(record), 360);
    return Response.json({ ok: false, error: "wrong", fails: record.fails, failsTotal });
  }
  await hotDelete(env, `vchal:${nonce}`);
  await hotDelete(env, `vchal_user:${userId}`);
  const state = await loadUserState(env, userId);
  // 申诉滑动验证通过：推进到提交说明一步，不走普通验证收尾
  // （普通收尾对封禁用户只会回一句无法发送）。
  if ((await getAppealState(env, userId, state)) === "await_slider") {
    await setAppealState(env, userId, "await_text", state);
    await markVerified(env, userId, state);
    await deleteVerifyPrompts(userId, env);
    await tg("sendMessage", {
      chat_id: Number(userId),
      text: "✅ 滑动验证通过。请直接发送你的解封说明（一条文字消息即可），说明会转发给管理员审核，通过后解除封禁。"
    }, env);
    return Response.json({ ok: true });
  }
  await completeVerification(userId, env, ctx, [], state);
  return Response.json({ ok: true });
}

// 验证通过后的正常处理：存资料、建/取话题、关键词过滤、转发。
// handleMessage 在验证闸门之后调用；回放扣留消息时也走这里（skipAck）。
async function processUserMessage(message, env, opts = {}) {
  const userId = String(message.from.id);
  const adminId = adminChatId(env);
  const state = opts.state || await loadUserState(env, userId);

  // 已封禁直接丢弃：验证回放时前一条触发自动封禁，后面的扣留
  // 消息不能再被转发进管理群（state 共享，banUser 会同步标记）。
  if (await isBanned(userId, env, state)) return;

  const saved = await saveProfile(message.from, env, state);
  const text = message.text || message.caption || "";
  // 转发/引用带进来的内容也扫：引用块文字、外部回复引用文字。
  const quotedText = [
    message.quote?.text,
    message.external_reply?.quote?.text
  ].filter(Boolean).join("\n");
  const scanText = quotedText ? `${text}\n${quotedText}` : text;
  // 白名单全部豁免：屏蔽词不检测、刷屏不计数。
  const whitelisted = await isWhitelisted(userId, env, state);
  const blocked = whitelisted ? null : await containsBlockedWord(scanText, env);

  // 过滤开启时命中屏蔽词即封禁，先于建话题处理：
  // 静默封禁开启时不建话题、不发新用户卡、两边都不提醒，
  // 只留封禁记录；关闭时照常建话题并在话题里提醒。
  if (blocked) {
    await banUser(userId, {
      reason: `命中屏蔽词「${blocked}」`,
      text: scanText,
      source: "autoban"
    }, env, state);
    if (await getSilentBanEnabled(env)) return;

    const threadId = await getTopicForUser(userId, message.from, env, state);
    await tg("sendMessage", {
      chat_id: message.chat.id,
      text: "你的消息命中屏蔽规则，已被系统自动封禁。"
    }, env);
    await withTopicRetry(userId, message.from, env, threadId, tid =>
      tg("sendMessage", {
        chat_id: adminId,
        message_thread_id: tid,
        text: [
          "🚫 用户已触发自动封禁",
          `命中关键词：${blocked}`,
          `用户 ID：${userId}`,
          `查看原文：/banned ${userId}`
        ].join("\n")
      }, env), state
    );
    return;
  }

  let threadId = await getTopicForUser(userId, message.from, env, state);

  if (!saved.isNew && saved.changed) {
    // 资料更新卡片：话题失效则重建后重发。
    const r = await withTopicRetry(userId, message.from, env, threadId, tid =>
      updateTopicProfile(userId, saved.profile, tid, env), state
    );
    threadId = r.threadId;
  }

  // 刷屏计数：每条实际处理的消息计一次（验证回放的扣留消息不计，
  // 它们是同一批旧消息，不能在回放瞬间被压成刷屏）。触发禁言时
  // 本条不转发，并通知用户本人和其话题。
  if (!opts.skipAck && !whitelisted) {
    const spam = await recordSpamMessage(userId, env, state);
    if (spam.muted) {
      await tg("sendMessage", {
        chat_id: message.chat.id,
        text: spam.config.muteMs > 0
          ? `你发送消息过于频繁，已被禁言 ${formatDuration(spam.config.muteMs)}。禁言期间的消息不会转发给管理员。`
          : "你发送消息过于频繁，已被永久禁言。如有疑问，请等待管理员处理。"
      }, env);
      const r = await withTopicRetry(userId, message.from, env, threadId, tid =>
        tg("sendMessage", {
          chat_id: adminId,
          message_thread_id: tid,
          text: [
            "🔇 用户触发刷屏禁言",
            `统计窗口：${formatDuration(spam.config.windowMs)} 内发送 ${spam.count} 条`,
            `禁言时长：${spam.config.muteMs > 0 ? formatDuration(spam.config.muteMs) : "永久"}`,
            `用户 ID：${userId}`,
            "解除：/spam_reset 用户ID"
          ].join("\n")
        }, env), state
      );
      threadId = r.threadId;
      return;
    }
  }

  // 用户在私聊里引用了某条消息时，把它解析成话题里对应的消息 id，
  // 让转过去的副本在管理群那边也显示为对那条消息的引用。
  let replyToTopicMessageId = null;
  const userReplied = message.reply_to_message;
  if (userReplied && userReplied.message_id) {
    const target = await resolveReplyTarget(env, message.chat.id, userReplied.message_id);
    if (target && Number(target.c) === Number(adminId)) {
      replyToTopicMessageId = target.m;
    }
  }

  // 真正转发用户消息；话题被删时自动重建后再转一次。
  const forward = await withTopicRetry(userId, message.from, env, threadId, async tid => {
    // 探活：删话题不通知机器人，传播延迟期内 copyMessage 会静默
    // 落 General。先把资料卡按钮原样编辑一遍：成功或「未修改」
    // 说明话题活着；报消息不存在说明话题已删，抛错触发重建。
    // 界面无痕，不闪不多消息。老话题没存锚点则跳过（可能漏一条）。
    const cardId = await env.BOT_DATA.get(`topic_card:${tid}`);
    if (!cardId) {
      // 缺锚点话题（老话题/建话题时资料卡发送失败）：不补发新用户
      // 卡，发一个「.」探活——落点话题对不上说明话题已删（消息
      // 静默落 General），删掉探活点并抛错触发重建；落点对了删掉
      // 探活点照常转发，转发副本随后存为锚点（见下方）。
      let probe = null;
      try {
        probe = await tg("sendMessage", {
          chat_id: adminId, message_thread_id: tid, text: "."
        }, env);
      } catch (e) {
        if (isMissingTopicError(e)) {
          throw new Error(`topic card gone for thread ${tid} (thread not found)`);
        }
        console.warn("[topic] dot probe failed, forwarding anyway", e && e.message);
      }
      if (probe?.message_id) {
        const landedWrong = probe.message_thread_id
          && Number(probe.message_thread_id) !== Number(tid);
        try {
          await tg("deleteMessage", {
            chat_id: adminId, message_id: probe.message_id
          }, env);
        } catch {}
        if (landedWrong) {
          throw new Error(`topic card gone for thread ${tid} (thread not found)`);
        }
      }
    }
    if (cardId) {
      const noButton = String(cardId).endsWith(":nobutton");
      try {
        await tg("editMessageReplyMarkup", {
          chat_id: adminId, message_id: Number(String(cardId).split(":")[0]),
          reply_markup: noButton ? { inline_keyboard: [] } : userCardButtons(userId)
        }, env);
      } catch (e) {
        const m = String(e && e.message || "").toLowerCase();
        if (/not modified/.test(m)) {
          // 按钮未变 = 资料卡还在，话题活着。
        } else if (/message.*not found|message_id_invalid|message to edit not found/.test(m)) {
          throw new Error(`topic card gone for thread ${tid} (thread not found)`);
        } else {
          console.warn("[topic] card probe failed, forwarding anyway", e && e.message);
        }
      }
    }
    const body = {
      chat_id: adminId,
      from_chat_id: message.chat.id,
      message_id: message.message_id,
      message_thread_id: tid
    };
    if (replyToTopicMessageId) body.reply_to_message_id = replyToTopicMessageId;
    return tg("copyMessage", body, env);
  }, state);
  if (forward.closed) {
    // 话题已被管理员关闭：不重建、不转发，告诉用户会话已关闭。
    // 与关话题标记路径共用 asnotice 节流，10 分钟内只回一次。
    const last = Number((await hotGet(env, `asnotice:${userId}`)) || 0);
    if (Date.now() - last >= 10 * 60 * 1000) {
      await hotPut(env, `asnotice:${userId}`, String(Date.now()), 3600);
      await tg("sendMessage", {
        chat_id: message.chat.id,
        text: "该会话已被管理员关闭，你目前无法发送消息。"
      }, env);
    }
    return;
  }
  threadId = forward.threadId;
  const copied = forward.result;

  // 缺锚点话题探活通过后，拿转发副本当锚点：之后探活编辑它的
  // 空键盘即可，不再发探活点、也不补新用户卡。
  try {
    if (copied?.message_id &&
        !(await env.BOT_DATA.get(`topic_card:${threadId}`))) {
      await env.BOT_DATA.put(`topic_card:${threadId}`,
        `${copied.message_id}:nobutton`);
    }
  } catch {}

  // 老用户资料卡一次性升级四按钮：锚点是带按钮资料卡的，探活编辑
  // 已顺带换成四按钮；锚点是无按钮卡/转发副本的，补发一张四按钮
  // 资料卡并换作锚点。card4 标记保证每个用户只补一次。
  try {
    if (!(await hotGet(env, `card4:${userId}`))) {
      const anchor = await env.BOT_DATA.get(`topic_card:${threadId}`);
      if (!anchor || String(anchor).endsWith(":nobutton")) {
        const info = [
          "📩 新用户会话",
          `昵称：${displayName(message.from)}`,
          `用户名：${usernameText(message.from)}`,
          `用户 ID：${userId}`,
          "",
          "直接在本话题内回复，即可发送给用户。",
          "管理命令也可在本话题或 General 中使用。"
        ].join("\n");
        await sendTopicInfoCard(userId, info, env, threadId);
      }
      await hotPut(env, `card4:${userId}`, "1", null);
    }
  } catch (e) {
    console.error("card4 upgrade failed:", e?.message || String(e));
  }

  // 宽松档单平台标记提醒（只提醒不封禁），发一次就清标记。
  // 标记随 loadUserState 一次查回，不再每条消息单独读。
  const warnRaw = state && state.aswarnRaw !== undefined
    ? state.aswarnRaw : await hotGet(env, `aswarn:${userId}`);
  if (warnRaw) {
    await hotDelete(env, `aswarn:${userId}`);
    if (state) state.aswarnRaw = null;
    let warnPlatforms = [];
    try { warnPlatforms = JSON.parse(warnRaw); } catch {}
    try {
      await tg("sendMessage", {
        chat_id: adminId,
        message_thread_id: threadId,
        text: [
          "⚠️ 反广告平台标记提醒（宽松档，未封禁）",
          `标记平台：${warnPlatforms.join("、") || "反广告平台"}`,
          `用户 ID：${userId}`,
          "如确认是广告号，可 /ban 封禁；调强度发 /antispam。"
        ].join("\n")
      }, env);
    } catch (e) {
      console.error("antispam warn notice failed:", e?.message || String(e));
    }
  }

  // 记录原消息与话题副本的对应关系，供编辑同步查找（见 handleEditedMessage）。
  await linkMessages(env, message.chat.id, message.message_id, adminId, copied?.message_id);

  if (saved.isNew && !opts.skipAck) {
    const ack = await tg("sendMessage", {
      chat_id: message.chat.id,
      text: "已收到你的消息，请稍候，管理员会尽快回复。"
    }, env);
    // 这条提示 5 秒后自动删除，不留在用户聊天里。
    const ctx = opts.ctx;
    if (ack && ack.message_id && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil((async () => {
        try {
          await new Promise(resolve => setTimeout(resolve, 5000));
          await tg("deleteMessage", {
            chat_id: message.chat.id,
            message_id: ack.message_id
          }, env);
        } catch (e) {
          // 删除失败不影响主流程（比如用户已先删了这条消息）。
          console.error("delete ack failed:", e?.message || String(e));
        }
      })());
    }
  }
}

async function handleMessage(message, env, ctx) {
  if (!message || !message.from || message.from.is_bot) return;

  const adminId = adminChatId(env);

  // 管理群消息：无论 General 还是用户话题，先识别管理命令。
  if (message.chat?.id === adminId) {
    await handleAdminMessage(message, env, ctx);
    return;
  }

  // 只处理用户私聊。
  if (message.chat?.type !== "private") return;

  // 记录用户侧原消息 ID，「清空用户」时一并删除（48 小时内可删）。
  try {
    await hotPut(env, `umsg:${message.chat.id}:${message.message_id}`,
      "1", 3 * 24 * 3600);
  } catch {}

  const userId = String(message.from.id);

  // 私聊 /start 返回说明。/help 已去掉，不再是用户指令。
  if (message.text) {
    const privateCommand = message.text.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
    if (privateCommand === "/start") {
      // 未验证用户发 /start：先发欢迎语，再给验证提示（验证一次，之后免验证）。
      const state = await loadUserState(env, userId);
      if (!(await isVerified(userId, env, state)) &&
          !(await isWhitelisted(userId, env, state))) {
        const lastStart = Number((await hotGet(env, `startnotice:${userId}`)) || 0);
        if (Date.now() - lastStart >= 10 * 60 * 1000) {
          await hotPut(env, `startnotice:${userId}`, String(Date.now()), 3600);
          await sendWelcome(env, message.chat.id);
        }
        await sendVerifyPrompt(message, env, true);
        return;
      }
      // /start 欢迎语 10 分钟内只回一次，避免连发刷屏对刷。
      const lastStart = Number((await hotGet(env, `startnotice:${userId}`)) || 0);
      if (Date.now() - lastStart >= 10 * 60 * 1000) {
        await hotPut(env, `startnotice:${userId}`, String(Date.now()), 3600);
        await sendWelcome(env, message.chat.id);
      }
      return;
    }
    // /help 已去掉：用户发来就静默丢弃，不回复也不转发给管理员。
    if (privateCommand === "/help") {
      return;
    }
    // 管理命令不向普通用户开放：不执行、不转发到管理群话题，只回用户说明。
    if (ADMIN_COMMAND_NAMES.has(privateCommand)) {
      const lastStart = Number((await hotGet(env, `startnotice:${userId}`)) || 0);
      if (Date.now() - lastStart >= 10 * 60 * 1000) {
        await hotPut(env, `startnotice:${userId}`, String(Date.now()), 3600);
        await sendWelcome(env, message.chat.id);
      }
      return;
    }
  }

  // 一次查询拿到用户全部状态，后续判定与转发全程传递，
  // 不再逐项读 KV（无 D1 时 state 为 null，走原 KV 判定）。
  const state = await loadUserState(env, userId);

  // 话题已关闭（= 封禁）：只回一句提醒，不转发、不重建。
  // 放在封禁判断前面，关话题的用户收到的是会话已关闭的提醒。
  if (await isTopicClosed(userId, env, state)) {
    const last = Number((await hotGet(env, `asnotice:${userId}`)) || 0);
    if (Date.now() - last >= 10 * 60 * 1000) {
      await hotPut(env, `asnotice:${userId}`, String(Date.now()), 3600);
      await tg("sendMessage", {
        chat_id: message.chat.id,
        text: "该会话已被管理员关闭，你目前无法发送消息。"
      }, env);
    }
    return;
  }

  // 解封申诉说明捕获：滑动验证已通过、正在等说明时，
  // 用户发的文字就是申诉说明，转发管理群等管理员按钮审核。
  if (message.text &&
      (await getAppealState(env, userId, state)) === "await_text") {
    const explanation = message.text.trim().slice(0, 1000);
    const info = await getBanInfo(userId, env);
    const platforms = (info?.reason || "").match(/（(.+)）/)?.[1] || "";
    await saveAppeal(userId, {
      status: "pending", platforms, explanation, createdAt: Date.now()
    }, env);
    await setAppealState(env, userId, null, state);
    await saveProfile(message.from, env, state);
    await tg("sendMessage", {
      chat_id: adminId,
      text: [
        "📝 解封申请（反广告平台标记）",
        `昵称：${displayName(message.from)}`,
        `用户名：${message.from.username ? "@" + message.from.username : "未设置"}`,
        `用户 ID：${userId}`,
        `标记平台：${platforms || "反广告平台"}`,
        `封禁时间：${info ? formatBanTime(info.time) : "无记录"}`,
        "",
        "解封说明：",
        explanation
      ].join("\n"),
      reply_markup: {
        inline_keyboard: [[
          { text: "✅ 通过解封", callback_data: `appeal:ok:${userId}` },
          { text: "❌ 不通过", callback_data: `appeal:no:${userId}` }
        ]]
      }
    }, env);
    await tg("sendMessage", {
      chat_id: message.chat.id,
      text: "📨 解封说明已提交给管理员审核，结果会通知你。审核期间封禁继续有效。"
    }, env);
    return;
  }

  if (await isBanned(userId, env, state)) {
    const info = await getBanInfo(userId, env);
    if (info?.source === "antispam") {
      // 反广告封禁：回原因 + 申诉入口，10 分钟内不重复发。
      const last = Number((await hotGet(env, `asnotice:${userId}`)) || 0);
      if (Date.now() - last >= 10 * 60 * 1000) {
        await hotPut(env, `asnotice:${userId}`, String(Date.now()), 3600);
        const platforms = (info.reason || "").match(/（(.+)）/)?.[1]
          ?.split("、") || [];
        await sendAntispamBanNotice(message.chat.id, userId, platforms, env);
      }
      return;
    }
    // 普通封禁回复同样 10 分钟节流，与反广告封禁一致。
    const last = Number((await hotGet(env, `asnotice:${userId}`)) || 0);
    if (Date.now() - last >= 10 * 60 * 1000) {
      await hotPut(env, `asnotice:${userId}`, String(Date.now()), 3600);
      await tg("sendMessage", {
        chat_id: message.chat.id,
        text: "你目前无法向此机器人发送消息。"
      }, env);
    }
    return;
  }

  // 反广告平台检查：宽松/标准只查未验证的新用户（首次联系），
  // 严格连已验证老用户也查（结果有缓存，不会每条都问平台）。
  let verifiedKnown = null;
  {
    const level = await getAntispamLevel(env);
    if (level !== "off") {
      verifiedKnown = await isVerified(userId, env, state);
    }
    if (level !== "off" && (level === "strict" || !verifiedKnown)) {
      const verdict = await evaluateAntispam(userId, env, state);
      if (verdict.action === "ban") {
        await antispamBan(message, verdict.platforms, env, state);
        return;
      }
      if (verdict.action === "warn") {
        const warnRaw = JSON.stringify(verdict.platforms);
        await hotPut(env, `aswarn:${userId}`, warnRaw, 86400);
        if (state) state.aswarnRaw = warnRaw;
      }
    }
  }

  // 白名单全部豁免：禁言不拦、人机验证不拦（反广告在
  // evaluateAntispam 里已豁免，屏蔽词/刷屏计数在
  // processUserMessage 里豁免）。
  const whitelisted = await isWhitelisted(userId, env, state);

  // 刷屏禁言中：消息静默丢弃（不转发、不回复，避免越回越刷）。
  if (!whitelisted && await isMuted(userId, env, state)) {
    return;
  }

  // 真人验证闸门：未验证（新老用户一视同仁）的消息先扣下，只发验证
  // 提示；通过验证后由回放逻辑走 processUserMessage 补转发。
  if (!whitelisted && !(verifiedKnown ?? await isVerified(userId, env, state))) {
    await holdMessage(message, env, state);
    await sendVerifyPrompt(message, env);
    return;
  }

  // 自愈补发：扣留区有残留时先按原顺序补转发再处理本条。残留来源：
  // 回放中途失败、验证标记同步延迟导致刚通过验证的消息又被扣下。
  // D1 模式下扣留内容随 loadUserState 一次查回，无残留零额外查询。
  if (!state || state.heldRaw) {
    try {
      await replayHeldMessages(userId, env, state);
    } catch (e) {
      console.error("self-heal replay failed", userId, e && e.message);
    }
  }

  await processUserMessage(message, env, { ctx, state });
}

// 话题关闭/解锁事件：关闭话题 = /ban，解锁话题 = /unban。
// Telegram 以服务消息下发 forum_topic_closed / forum_topic_reopened；
// message_thread_id 就是被操作的话题。收到后记一个 topic_closed 标记，
// 该用户再发消息时只回一句提醒，不转发、不重建。
async function handleTopicCloseEvent(message, env) {
  const closed = Boolean(message.forum_topic_closed);
  const reopened = Boolean(message.forum_topic_reopened);
  if (!closed && !reopened) return false;
  let userId = null;
  const threadId = message.message_thread_id;
  if (threadId) {
    userId = await getTopicUser(env, threadId);
  }
  if (!userId) {
    // 兜底：从话题名里取用户 ID（话题名格式是“昵称 · 用户ID”）。
    const name = (closed ? message.forum_topic_closed : message.forum_topic_reopened)?.name || "";
    const m = String(name).match(/(\d+)\s*$/);
    if (m) userId = m[1];
  }
  if (!userId) return true;
  if (closed) {
    await env.BOT_DATA.put(`topic_closed:${userId}`, "1");
    await updateUserState(env, userId, { topicClosed: true });
    // 关话题 = 封禁：写入封禁名单并记录原因。已因自动封禁/
    // 手动封禁在名单里的保留原记录，不被关话题覆盖。
    if (!(await isBanned(userId, env))) {
      await banUser(userId, {
        reason: "管理员关闭话题",
        text: "",
        source: "topic_close"
      }, env);
    }
    console.warn(`[topic] closed for user ${userId}, thread ${threadId}`);
  } else {
    await env.BOT_DATA.delete(`topic_closed:${userId}`);
    await updateUserState(env, userId, { topicClosed: false });
    // 解锁话题 = 解除封禁，但只解除关话题带来的那次封禁；
    // 自动封禁/手动封禁的记录不因重开话题被清掉。
    const info = await getBanInfo(userId, env);
    if (info?.source === "topic_close") {
      await hotDelete(env, `asnotice:${userId}`);
      await hotDelete(env, `startnotice:${userId}`);
      await env.BOT_DATA.delete(`ban:${userId}`);
      await env.BOT_DATA.delete(`ban_info:${userId}`);
      await updateUserState(env, userId, { banned: false });
    }
    console.warn(`[topic] reopened for user ${userId}, thread ${threadId}`);
  }
  return true;
}

async function handleAdminMessage(message, env, ctx) {
  if (await handleTopicCloseEvent(message, env)) return;
  const threadId = message.message_thread_id || null;
  const text = message.text || "";

  // 自定义欢迎语设置流程：管理员发 /welcome 后，下一条非指令消息
  // 就是新欢迎语草稿（文字/图片/视频/动图/贴纸，可带说明），
  // 先存下来等 /welcome 确认，不转发给用户。
  if ((!text || !text.startsWith("/")) && message.from?.id) {
    const pendingKey = `welcome_pending:${message.from.id}`;
    const pending = await env.BOT_DATA.get(pendingKey);
    if (pending === "waiting" || (pending && pending.startsWith("{"))) {
      const replyHere = async (value) => tg("sendMessage", {
        chat_id: adminChatId(env),
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: value
      }, env);
      let draft = null;
      if (text) {
        if (text.length > 1000) {
          await replyHere("欢迎语太长了，最多 1000 字，请重新发送。");
          return;
        }
        draft = { type: "text", text };
        if (message.entities && message.entities.length) draft.entities = message.entities;
      } else if (message.photo && message.photo.length) {
        draft = { type: "photo", file_id: message.photo[message.photo.length - 1].file_id };
      } else if (message.video) {
        draft = { type: "video", file_id: message.video.file_id };
      } else if (message.animation) {
        draft = { type: "animation", file_id: message.animation.file_id };
      } else if (message.sticker) {
        draft = { type: "sticker", file_id: message.sticker.file_id };
      }
      if (!draft) {
        await replyHere("只支持文字、图片、视频、动图或贴纸，请重新发送。");
        return;
      }
      if (draft.type !== "text" && draft.type !== "sticker" && message.caption) {
        if (message.caption.length > 1024) {
          await replyHere("说明文字太长了，最多 1024 字，请重新发送。");
          return;
        }
        draft.caption = message.caption;
        if (message.caption_entities && message.caption_entities.length) {
          draft.caption_entities = message.caption_entities;
        }
      }
      // 可连续发送多条（如先发图片、再发文字），逐条追加为草稿，
      // /welcome 确认 后按顺序逐条发送给新用户。
      let items = [];
      if (pending && pending.startsWith("{")) {
        try { items = JSON.parse(pending).items || []; } catch {}
      }
      if (items.length >= 5) {
        await replyHere("欢迎语最多 5 条，发送 /welcome 确认 完成设置，发送 /welcome 取消 放弃。");
        return;
      }
      items.push(draft);
      await env.BOT_DATA.put(pendingKey, JSON.stringify({ items }), { expirationTtl: 600 });
      await replyHere([
        `已收到第 ${items.length} 条。`,
        "可继续发送下一条（最多 5 条），或发送 /welcome 确认 完成设置",
        "发送 /welcome 取消 放弃。"
      ].join("\n"));
      return;
    }
  }

  // 关键修复：先处理管理命令，不再因 General 没有 topic_user 映射而直接 return。
  if (text.startsWith("/")) {
    const handled = await handleAdminCommand(message, text, env, ctx);
    if (handled) return;
  }

  // 普通消息仅在用户专属话题内转发，General 的普通聊天不转发。
  if (!threadId || !message.message_id) return;

  const userId = await getTopicUser(env, threadId);
  if (!userId) return;

  // 管理员在话题里引用了某条消息时，把它解析成用户侧对应的消息 id，
  // 让转过去的副本在用户那边也显示为对那条消息的引用。
  let replyToUserMessageId = null;
  const replied = message.reply_to_message;
  if (replied && replied.message_id) {
    const target = await resolveReplyTarget(env, adminChatId(env), replied.message_id);
    if (target && Number(target.c) === Number(userId)) {
      replyToUserMessageId = target.m;
    }
  }

  const copyBody = {
    chat_id: Number(userId),
    from_chat_id: adminChatId(env),
    message_id: message.message_id
  };
  if (replyToUserMessageId) copyBody.reply_to_message_id = replyToUserMessageId;
  const copied = await tg("copyMessage", copyBody, env);

  // 记录话题原消息与用户侧副本的对应关系，供编辑同步查找。
  await linkMessages(env, adminChatId(env), message.message_id, Number(userId), copied?.message_id);
}

async function handleAdminCommand(message, text, env, ctx) {
  const chatId = adminChatId(env);
  const threadId = message.message_thread_id || null;
  const parts = text.trim().split(/\s+/);
  const command = parts[0].split("@")[0].toLowerCase();
  const arg = parts.slice(1).join(" ");

  const knownCommands = new Set([
    "/start", "/help", "/ping", "/stats", "/setmenu",
    "/ban", "/unban", "/banned", "/del", "/clear", "/ban_clear",
    "/whitelist", "/whitelist_add", "/whitelist_del",
    "/silent_ban_on", "/silent_ban_off", "/antispam", "/welcome",
    "/addword", "/delword", "/words",
    "/filter_on", "/filter_off",
    "/spam_set", "/spam_on",
    "/spam_off", "/spam_reset"
  ]);

  const reply = async (value, replyMarkup, parseMode, extra) => {
    const body = { chat_id: chatId, text: value, ...(extra || {}) };
    if (parseMode) body.parse_mode = parseMode;
    // General 中有些客户端会传入 thread_id；有值就回复到原话题，没有则发到群主聊天区。
    if (threadId) body.message_thread_id = threadId;
    if (replyMarkup) body.reply_markup = replyMarkup;
    return tg("sendMessage", body, env);
  };

  // 仅允许管理群创建者或管理员使用管理命令。
  if (!(await isGroupAdmin(message, env))) {
    await reply("⛔ 只有管理群管理员可以使用管理指令。");
    return true;
  }

  // 没有的指令统一这样回，不转发给用户。
  if (!knownCommands.has(command)) {
    await reply("没这个指令，点左下角菜单或发 /help 查看全部指令。");
    return true;
  }

  // 用户专属话题存在 topic_user 映射；General 通常没有。
  const topicUserId = threadId
    ? await getTopicUser(env, threadId)
    : null;

  if (command === "/start" || command === "/help") {
    await reply(ADMIN_HELP_TEXT);
    return true;
  }

  if (command === "/welcome") {
    const pendingKey = `welcome_pending:${message.from.id}`;
    if (arg === "确认") {
      const pending = await env.BOT_DATA.get(pendingKey);
      let items = null;
      try { items = JSON.parse(pending || "{}").items || null; } catch {}
      if (!items || !items.length) {
        await reply("没有待确认的欢迎语。先发送 /welcome，再发送新的欢迎语。");
        return true;
      }
      const config = items.length === 1 ? items[0] : { type: "multi", items };
      await env.BOT_DATA.put("welcome_config", JSON.stringify(config));
      await env.BOT_DATA.delete("welcome_text");
      await env.BOT_DATA.delete(pendingKey);
      await reply("✅ 欢迎语已更新，新用户发 /start 就会看到新的。");
      return true;
    }
    if (arg === "取消") {
      await env.BOT_DATA.delete(pendingKey);
      await reply("已取消，欢迎语保持不变。");
      return true;
    }
    if (arg === "默认" || arg.toLowerCase() === "reset") {
      await env.BOT_DATA.delete("welcome_config");
      await env.BOT_DATA.delete("welcome_text");
      await env.BOT_DATA.delete(pendingKey);
      await reply("✅ 欢迎语已恢复默认。");
      return true;
    }
    await env.BOT_DATA.put(pendingKey, "waiting", { expirationTtl: 600 });
    await reply([
      "当前欢迎语：",
      "",
      await getWelcomeText(env),
      "",
      "请直接发送编辑好的新的欢迎语（文字可换行、最多 1000 字；也可发图片、视频、动图或贴纸，可带说明文字；可连续发送多条，最多 5 条）",
      "",
      "发送后用 /welcome 确认 完成设置。",
      "恢复默认：发送 /welcome 默认",
      "放弃设置：发送 /welcome 取消"
    ].join("\n"));
    return true;
  }

  if (command === "/ping") {
    await reply("pong：机器人运行正常。");
    return true;
  }

  if (command === "/setmenu") {
    const result = await registerCommands(env);
    await ensureWebhook(env);
    await reply(
      `✅ 命令菜单已刷新\n管理员菜单（${result.adminCommands} 个命令）仅管理群管理员可见；\n普通用户只显示 /start。`
    );
    return true;
  }

  if (command === "/stats") {
    const countKeys = async prefix => {
      let total = 0;
      let cursor;
      do {
        const page = await env.BOT_DATA.list({
          prefix,
          limit: 1000,
          ...(cursor ? { cursor } : {})
        });
        total += page.keys.length;
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return total;
    };

    const [userCount, banCount, whiteCount, words, filterEnabled, silentBanEnabled, spam, antispamLevel] = await Promise.all([
      countRegisteredUsers(env),
      countKeys("ban:"),
      countKeys("aswhite:"),
      getWords(env),
      getFilterEnabled(env),
      getSilentBanEnabled(env),
      getSpamConfig(env),
      getAntispamLevel(env)
    ]);

    // 表格版：等宽代码块两列。iOS 等宽字体里中文不是双宽，
    // 画完整框线会爆开，只保留列分隔线，标签用全角空格补齐。
    const rows = [
      ["注册用户", String(userCount)],
      ["封禁用户", String(banCount)],
      ["白名单", String(whiteCount)],
      ["屏蔽词", `${words.length} 个`],
      ["关键过滤", filterEnabled ? "开启" : "关闭"],
      ["静默封禁", silentBanEnabled ? "开启" : "关闭"],
      ["广告拦截", `${antispamLevelLabel(antispamLevel)}（${env.CAS_API_KEY ? "CAS+LOLS+神膠" : "LOLS+神膠"}）`],
      ["刷屏禁言", spam.enabled ? `开启（${formatDuration(spam.windowMs)}内 ${spam.threshold} 条，禁言 ${spam.muteMs > 0 ? formatDuration(spam.muteMs) : "永久"}）` : "关闭"]
    ];
    const table = rows
      .map(([k, v]) => `${k.padEnd(4, "　")} │ ${v}`)
      .join("\n");
    await reply(`📊 统计与设置\n<pre>${table}</pre>`, null, "HTML");
    return true;
  }

  if (command === "/del") {
    const replied = message.reply_to_message;
    if (!replied?.message_id) {
      await reply("回复你发错的那条消息，再发 /del，即可删除用户那边收到的那条。");
      return true;
    }
    const target = await resolveReplyTarget(env, chatId, replied.message_id);
    if (!target || Number(target.c) <= 0) {
      await reply("这条消息没有对应的用户侧副本（资料卡、机器人消息或超过 3 天的旧消息删不了）。");
      return true;
    }
    let deleted = true;
    try {
      await tg("deleteMessage", {
        chat_id: Number(target.c), message_id: Number(target.m)
      }, env);
    } catch (e) {
      deleted = false;
      console.error("/del delete user copy failed:", e?.message || String(e));
    }
    // 话题里原消息与 /del 指令一并清掉，保持话题干净。
    for (const mid of [replied.message_id, message.message_id]) {
      try {
        await tg("deleteMessage", { chat_id: chatId, message_id: mid }, env);
      } catch {}
    }
    if (!deleted) {
      await reply("用户那边那条没删掉（可能超过 48 小时），话题里的已清除。");
    }
    return true;
  }

  if (command === "/clear") {
    let targetId = null;
    if (arg) {
      targetId = await resolveUserId(arg, env);
      if (!targetId) {
        await reply(`无法找到用户：${arg}\n请检查用户名或改用数字 ID。`);
        return true;
      }
    } else if (topicUserId) {
      targetId = String(topicUserId);
    } else {
      await reply("请在用户话题里发送 /clear，或用 /clear 用户ID / @用户名。");
      return true;
    }
    const progress = await reply(`🧹 正在清空用户 ${targetId} 侧能删的消息…`);
    // 提示消息 3 秒后自动清除，不留在话题里。
    if (progress?.message_id && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil((async () => {
        await new Promise(resolve => setTimeout(resolve, 3000));
        try {
          await tg("deleteMessage", {
            chat_id: chatId, message_id: progress.message_id
          }, env);
        } catch {}
      })());
    }
    const count = await clearUserMessages(targetId, env);
    await reply(`✅ 已清空用户 ${targetId} 侧能删的消息（48 小时外的删不了）。`);
    return true;
  }

  if (command === "/ban_clear") {
    let targetId = null;
    if (arg) {
      targetId = await resolveUserId(arg, env);
      if (!targetId) {
        await reply(`无法找到用户：${arg}\n请检查用户名或改用数字 ID。`);
        return true;
      }
    } else if (topicUserId) {
      targetId = String(topicUserId);
    } else {
      await reply("请在用户话题里发送 /ban_clear，或用 /ban_clear 用户ID / @用户名。");
      return true;
    }
    await banUser(targetId, {
      reason: "管理员手动封禁（封禁并清空）", text: "", source: "manual"
    }, env);
    const progress = await reply(`🧹 已封禁用户 ${targetId}，正在清空其侧能删的消息…`);
    if (progress?.message_id && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil((async () => {
        await new Promise(resolve => setTimeout(resolve, 3000));
        try {
          await tg("deleteMessage", {
            chat_id: chatId, message_id: progress.message_id
          }, env);
        } catch {}
      })());
    }
    const count = await clearUserMessages(targetId, env);
    await reply(`🚫 已封禁并清空用户 ${targetId}（48 小时外的删不了）。`);
    return true;
  }

  if (command === "/ban" || command === "/unban") {
    let targetId = null;

    if (arg) {
      targetId = await resolveUserId(arg, env);
      if (!targetId) {
        await reply(
          `无法找到用户：${arg}\n` +
          "用户名方式仅支持曾经向机器人发送过消息、已保存资料的用户；请检查用户名或改用数字 ID。"
        );
        return true;
      }
    } else if (topicUserId) {
      targetId = String(topicUserId);
    } else {
      await reply(`请提供用户名或 ID，例如：${command} 123456789 或 ${command} @用户名`);
      return true;
    }

    if (!/^\d+$/.test(targetId)) {
      await reply("无法识别用户 ID，请检查目标用户。");
      return true;
    }

    if (command === "/ban") {
      await banUser(targetId, {
        reason: "管理员手动封禁",
        // 管理员引用某条消息发 /ban 时，把被引用消息记为原文。
        text: message.reply_to_message?.text || message.reply_to_message?.caption || "",
        source: "manual"
      }, env);
      const profile = await getProfile(env, targetId);
      let label = `用户 ID：${targetId}`;
      if (profile) {
        label = [
          `昵称：${profile.display || "未设置"}`,
          `用户名：${profile.username ? "@" + profile.username : "未设置"}`,
          `用户 ID：${targetId}`
        ].join("\n");
      }
      await reply(`🚫 已封禁用户\n${label}`);
    } else {
      if (!(await isBanned(targetId, env))) {
        await reply(`用户 ${targetId} 没有被封禁，不用解封。`);
        return true;
      }
      await unbanUser(targetId, env);
      await reply(`✅ 已解除用户 ${targetId} 的封禁。`);
    }
    return true;
  }

  if (command === "/banned") {
    // 不带参数：名单分页，每页 20 个 ID，超过一页带翻页按钮。
    if (!arg) {
      const listed = await buildBannedListPage(1, env);
      await reply(listed.text, listed.replyMarkup);
      return true;
    }
    // 带 ID 或 @用户名：封禁详情（时间、原因、原文、主页按钮）。
    const targetId = await resolveUserId(arg, env);
    if (!targetId) {
      await reply(
        `无法找到用户：${arg}\n` +
        "用户名方式仅支持曾经向机器人发送过消息、已保存资料的用户；请检查用户名或改用数字 ID。"
      );
      return true;
    }
    if (!(await isBanned(targetId, env))) {
      await reply(`用户 ${targetId} 不在封禁名单里。`);
      return true;
    }
    const info = await getBanInfo(targetId, env);
    let nickname = "未设置";
    let username = "未设置";
    const profile = await getProfile(env, targetId);
    if (profile) {
      nickname = profile.display || "未设置";
      username = profile.username ? "@" + profile.username : "未设置";
    }
    const original = info?.text
      ? (info.text.length > 1000 ? info.text.slice(0, 1000) + "…" : info.text)
      : "无记录";
    // 原文遮罩（spoiler）：广告原文不直接露出来，点一下才显示。
    const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    await reply([
      "🚫 封禁详情",
      `用户 ID：${targetId}`,
      `昵称：${esc(nickname)}`,
      `用户名：${esc(username)}`,
      `封禁时间：${info ? formatBanTime(info.time) : "无记录（记录功能上线前封禁）"}`,
      `封禁原因：${esc(info?.reason || "无记录（记录功能上线前封禁）")}`,
      `当时原文：\n<tg-spoiler>${esc(original)}</tg-spoiler>`
    ].join("\n"), profileButton(targetId), "HTML",
    { link_preview_options: { is_disabled: true } });
    return true;
  }

  if (command === "/whitelist") {
    const listed = await buildWhitelistPage(1, env);
    await reply(listed.text, listed.replyMarkup);
    return true;
  }

  if (command === "/whitelist_add" || command === "/whitelist_del") {
    let targetId = null;
    if (arg) {
      targetId = await resolveUserId(arg, env);
      if (!targetId) {
        await reply(
          `无法找到用户：${arg}\n` +
          "用户名方式仅支持曾经向机器人发送过消息、已保存资料的用户；请检查用户名或改用数字 ID。"
        );
        return true;
      }
    } else if (topicUserId) {
      targetId = String(topicUserId);
    } else {
      await reply(`请提供用户名或 ID，例如：${command} 123456789 或 ${command} @用户名`);
      return true;
    }
    if (!/^\d+$/.test(targetId)) {
      await reply("无法识别用户 ID，请检查目标用户。");
      return true;
    }
    if (command === "/whitelist_add") {
      if (await isWhitelisted(targetId, env)) {
        await reply(`用户 ${targetId} 已经在白名单里了。`);
        return true;
      }
      await addWhitelist(targetId, env);
      await reply(`✅ 已把用户 ${targetId} 加入白名单，全部豁免（反广告拦截、人机验证、屏蔽词、刷屏禁言都不拦），已有封禁一并解除。`);
    } else {
      if (!(await isWhitelisted(targetId, env))) {
        await reply(`用户 ${targetId} 不在白名单里。`);
        return true;
      }
      await removeWhitelist(targetId, env);
      await reply(`✅ 已把用户 ${targetId} 移出白名单，恢复正常拦截。`);
    }
    return true;
  }

  if (command === "/silent_ban_on") {
    await setSilentBanEnabled(true, env);
    await reply("🔕 静默封禁已开启：自动封禁时不再发提醒，封禁记录用 /banned 查看。");
    return true;
  }

  if (command === "/silent_ban_off") {
    await setSilentBanEnabled(false, env);
    await reply("🔔 静默封禁已关闭：自动封禁时会在话题里提醒。");
    return true;
  }

  if (command === "/antispam") {
    const panel = await buildAntispamPanel(env);
    await reply(panel.text, panel.replyMarkup);
    return true;
  }

  if (command === "/addword") {
    if (!arg) {
      await reply("用法：/addword 关键词");
      return true;
    }
    const words = await getWords(env);
    if (!words.some(word => String(word).toLowerCase() === arg.toLowerCase())) {
      words.push(arg);
      await env.BOT_DATA.put("config:blocked_words", JSON.stringify(words));
      invalidateConfig(env, "blocked_words");
      await reply(`✅ 已添加屏蔽词：${arg}`);
    } else {
      await reply(`屏蔽词已存在：${arg}`);
    }
    return true;
  }

  if (command === "/delword") {
    if (!arg) {
      await reply("用法：/delword 关键词");
      return true;
    }
    const words = (await getWords(env)).filter(
      word => String(word).toLowerCase() !== arg.toLowerCase()
    );
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(words));
    invalidateConfig(env, "blocked_words");
    await reply(`✅ 已删除屏蔽词：${arg}`);
    return true;
  }

  if (command === "/words") {
    const words = await getWords(env);
    await reply(words.length
      ? `📚 屏蔽词列表（共 ${words.length} 个）：\n${words.map((word, index) => `${index + 1}. ${word}`).join("\n")}`
      : "屏蔽词列表为空。");
    return true;
  }

  if (command === "/filter_on") {
    await env.BOT_DATA.put("config:filter_enabled", "1");
    invalidateConfig(env, "filter_enabled");
    await reply("✅ 关键词过滤已开启。");
    return true;
  }

  if (command === "/filter_off") {
    await env.BOT_DATA.put("config:filter_enabled", "0");
    invalidateConfig(env, "filter_enabled");
    await reply("⏸ 关键词过滤已关闭。");
    return true;
  }

  if (command === "/spam_set") {
    const match = arg.match(/^(\d+[smhd])\s+(\d+)(?:\s+(\d+[smhd]))?$/i);
    if (!match) {
      await reply("用法：/spam_set 1m 5 10m\n含义：1 分钟内发 5 条消息，禁言 10 分钟。\n禁言时长可省略，省略 = 永久禁言，如 /spam_set 1m 5。\n时间单位：s 秒、m 分钟、h 小时、d 天；最大 30 天。");
      return true;
    }

    const windowMs = parseDuration(match[1]);
    const threshold = Number(match[2]);
    const muteMs = match[3] ? parseDuration(match[3]) : 0;
    if (!windowMs || muteMs === null || !Number.isSafeInteger(threshold) || threshold < 2 || threshold > 1000) {
      await reply("规则无效：时间窗口与禁言时长最大 30 天，触发次数必须为 2 至 1000。");
      return true;
    }

    const old = await getSpamConfig(env);
    await saveSpamConfig({
      enabled: old.enabled,
      windowMs,
      threshold,
      muteMs
    }, env);

    await reply(
      `✅ 刷屏禁言规则已设置\n${formatDuration(windowMs)} 内发送 ${threshold} 条消息，禁言 ${muteMs > 0 ? formatDuration(muteMs) : "永久"}。\n当前状态：${old.enabled ? "已开启" : "未开启"}`
    );
    return true;
  }

  if (command === "/spam_on") {
    const config = await getSpamConfig(env);
    config.enabled = true;
    await saveSpamConfig(config, env);
    await reply("✅ 刷屏禁言已开启。");
    return true;
  }

  if (command === "/spam_off") {
    const config = await getSpamConfig(env);
    config.enabled = false;
    await saveSpamConfig(config, env);
    await reply("⏸ 刷屏禁言已关闭；已生效的禁言不会自动解除，可用 /spam_reset 解除。");
    return true;
  }

  if (command === "/spam_reset") {
    const target = arg || topicUserId || "";
    if (!target) {
      await reply("用法：/spam_reset 用户ID 或 @用户名（在用户话题里发可省略参数）");
      return true;
    }

    const targetId = await resolveUserId(target, env);
    if (!targetId) {
      await reply(`无法找到用户：${target}\n请确认该用户曾向机器人发送过消息，且用户名正确。`);
      return true;
    }

    await clearSpamState(targetId, env);
    await reply(`✅ 已清空用户 ${targetId} 的刷屏计数，并解除其禁言（如有）。`);
    return true;
  }

  return false;
}

