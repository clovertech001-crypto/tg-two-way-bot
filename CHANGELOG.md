# 更新日志

作者： [TG @ziixiix](https://t.me/ziixiix)

## v1.2.0

- 接入三个反广告平台（LOLS、神膠 GKY、Combot CAS 可选密钥），`/antispam` 面板切换四档拦截强度；被标记静默封禁并给一次滑动验证申诉机会，管理群按钮审核，通过加白名单。查询缓存与申诉记录存 D1（`BOT_DB`，可选绑定，不绑退回 KV），额度优化：只查新用户、结果长缓存、表情回应跳过去重写入。
- 新部署自动配置默认屏蔽词（28 个）并通知一次；面板可按组勾选 7 组屏蔽词预设。
- 表情回应双向同步；`/help` 与菜单新增 `/antispam - 反广告拦截强度🛡️`，`/stats` 新增广告拦截一行。
- 三种部署方式按推荐顺序重排：方式一 Fork 一键同步部署（新增 `wrangler.toml`）→ 方式二手动粘贴部署 → 方式三 AI 部署（附可整段复制的提示词）。
- 新增老用户升级方案：手动重新粘贴 / Fork 点 Sync fork / 手动转 Fork 连现有 Worker，数据不丢，菜单与 webhook 自动刷新。

## 2026-12-20：静默封禁与封禁详情，移除自动封禁配置

- 移除自动封禁整套指令（`/autoban_set`、`/autoban_reset`、`/autoban_on`、`/autoban_off`）：关键词过滤开启即命中屏蔽词永久封禁，关闭则不检测。
- 新增静默封禁 `/silent_ban_on`、`/silent_ban_off`；每次封禁记录时间、原因与原文，`/banned` 分页看名单、带 ID/用户名看详情。
- 管理群发不存在的指令统一回复「没这个指令，点左下角菜单或发 /help 查看全部指令。」；用户端只有 `/start` 一个指令。

## 2026-12-10：话题反复重建的大 Bug

**现象**：用户每发一条消息，管理群就新建一个话题，一分钟能刷出六七个同名话题，General 里连刷重建通知。

**原因**：机器人判断“消息是不是被悄悄送到 General”的检查太严——`copyMessage` 有时不回话题 ID，`Number(undefined)` 是 `NaN`，`NaN` 跟任何话题 ID 都不相等，于是每条消息都被误判为“话题丢了”，触发重建。

**修复**：只有回来的话题 ID 明确存在、而且跟要发的不一样时，才算送错了、才重建；没回 ID 就按成功算。另外加了 60 秒重建节流，话题真删了也只重建一次，不会连刷。

---

# English

## v1.2.0

- Three anti-spam platforms (LOLS, GKY, Combot CAS with optional key) with a four-level `/antispam` strength panel; flagged users are silently banned with one slider-verified appeal reviewed by admin buttons, and approvals are whitelisted. Query cache and appeals live in D1 (`BOT_DB`, optional binding, KV fallback), with quota optimizations: new users only, long-lived cache, reactions skip the dedup write.
- Fresh deployments seed a default blocked-word list (28 words) with a one-time notice; the panel toggles 7 preset word groups.
- Two-way reaction sync; `/help` and the menu gain `/antispam`, and `/stats` gains an anti-spam line.
- Three deployment options in recommended order: Option one Fork with one-click sync updates (new `wrangler.toml`) → Option two manual paste → Option three AI deployment (with a copy-paste prompt).
- Added an upgrade guide for existing deployments: re-paste manually / Sync fork / switch from manual to Fork on the existing Worker, with data intact and menu/webhook auto-refresh.

## 2026-12-20: silent ban and ban details; auto-ban configuration removed

- Removed the whole auto-ban command set (`/autoban_set`, `/autoban_reset`, `/autoban_on`, `/autoban_off`): with keyword filtering on, a blocked-word hit permanently bans; with it off, nothing is checked.
- Added silent ban (`/silent_ban_on`, `/silent_ban_off`); every ban records time, reason and original message, and `/banned` pages the list or shows details by ID/username.
- A nonexistent command in the admin group gets one uniform reply pointing to the menu and `/help`; regular users only have `/start`.

## 2026-12-10: topic rebuild loop (major bug)

**Symptom**: every message from a user created a new topic in the admin group — six or seven same-named topics within a minute, with rebuild notices flooding General.

**Cause**: the check for "was this message silently delivered to General instead of the topic" was too strict — `copyMessage` sometimes returns no topic ID, `Number(undefined)` is `NaN`, and `NaN` never equals any topic ID, so every message was misread as "topic lost" and triggered a rebuild.

**Fix**: only treat it as a misdelivery when the returned topic ID is present AND different from the requested one; a missing topic ID now counts as success. Plus a 60-second rebuild throttle, so a genuinely deleted topic is rebuilt only once instead of once per message.
