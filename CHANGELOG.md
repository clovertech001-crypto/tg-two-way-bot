# 更新日志

作者： [TG @ziixiix](https://t.me/ziixiix)

## v1.3.6

- 新增 `/del`：在话题里回复自己发错的那条消息发 `/del`，用户那边收到的那条、话题里的原消息和指令本身一起删除（删除动作 Telegram 不通知机器人，手动删话题消息无法同步，只能用指令触发；48 小时内的消息可删）。
- 资料卡按钮改四按钮：加入白名单 / 用户主页 / 拉黑用户 / 清空用户。老用户下次发消息时资料卡自动更新成四按钮（卡还在的直接换按钮，卡没了的补发一张，每个用户只处理一次）。清空用户先变确认/取消防误触。
- 新增清空用户：资料卡按钮或 `/clear` 指令（话题里直接发，或 `/clear <ID或@用户名>`），删除用户侧聊天里能删的全部消息（机器人发的和用户发的，48 小时内；更早的 Telegram 不让机器人删）。机器人发给用户和用户发来的消息 ID 现在都会记录 3 天供清空使用。
- 新增 `/ban_clear`：封禁并清空该用户侧消息，用法同 `/clear`。清空过程提示 3 秒后自动删除，只留结果。
- 屏蔽词检查补上转发/引用带进来的内容：引用块文字、外部回复引用文字也扫，转发广告帖子带屏蔽词直接封（纯转发没引用文字的 Telegram 不给原文，仍扫不到）。

## v1.3.5

- 新增白名单：`/whitelist` 分页看名单，`/whitelist_add <ID或@用户名>` 加入、`/whitelist_del <ID或@用户名>` 移出（在用户话题里不带参数就是对该用户操作）。白名单全部豁免：反广告平台拦截、人机验证、屏蔽词、刷屏禁言都不拦，加入时顺带解除已有封禁。白名单只能管理员手动添加，`/unban` 和申诉通过不再自动加入（旧版本自动加入的人升级后仍在名单里，不想要的用 `/whitelist_del` 移出）。
- `/unban` 一个没有被封禁的人会提示「没有被封禁，不用解封」。
- `/banned <ID或@用户名>` 封禁详情里的当时原文改遮罩显示并换行，关闭链接预览，广告原文和链接不直接露出来。
- `/help` 按组排版（空行分隔），`/antispam` 说明改「反广告拦截设置🔰」，`/welcome` 挪到最后；菜单同步。
- `/stats` 改两列等宽表格，新增白名单一行。
- 修复老话题多发一张新用户卡：话题没有探活锚点时不再补发「新用户会话」卡，改发一个「.」探活后立刻删掉，转发副本存为锚点；资料更新卡也会直接当锚点。

## v1.3.4

- 修复隐私受限用户资料卡发不出去：用户把隐私「已转发的消息」设为不允许任何人时，资料卡上的主页按钮被 Telegram 拒绝（`BUTTON_USER_PRIVACY_RESTRICTED`），整张卡发不出去，话题缺卡、没有探活锚点，删话题后消息会漏进 General。现在遇到这个报错立刻改发无按钮资料卡，探活锚点会记住卡片带不带按钮；资料更新卡同样处理。
- 资料卡发送重试加到 3 次，还不行发极简卡兜底；缺卡的话题转发前先补发资料卡建立锚点，补卡发现话题已删（包括误落 General）会删掉误落的卡并立即重建话题。
- 关话题提醒节流补漏：转发时才发现话题已关闭的那条兜底路径也走 10 分钟节流，不再逐条回复。

## v1.3.3

- 新增自定义欢迎语：管理群发 `/welcome` 后发送新欢迎语（文字、图片、视频、动图、贴纸都行，可带说明文字，可连续发送多条、最多 5 条，如先发图片再发文字分开两条），发 `/welcome 确认` 完成设置，`/welcome 取消` 放弃，`/welcome 默认` 恢复默认。文字里的动态表情原样保留，机器人主人有 Premium 时正常显示。
- 新用户发 `/start` 时先收到欢迎语、再收到人机验证提示（欢迎语仍 10 分钟内只发一次）。
- 验证通过通知（「✅ 验证通过！你的消息已转给管理员…」）发送后 10 秒自动删除。
- 机器人简介与欢迎语彻底分开：代码不再自动设置简介，资料页顶部简介去 BotFather 用 `/setdescription` 改，刷新菜单不会覆盖。

## v1.3.2

- 回复节流统一：封禁回复、关话题提醒、`/start` 欢迎语、私聊发管理指令的说明，全部 10 分钟内只回一次，避免被封用户连发消息时机器人逐条对刷；解除封禁（`/unban`、重开话题、申诉通过）时清掉节流记录，再被封立刻回复。
- 删话题不再漏消息进 General：Telegram 删话题不通知机器人，删除传播延迟期内往已删话题转发会静默落到 General。现在建话题时存下资料卡消息 ID，转发前原样编辑一次资料卡按钮探活（界面无痕），资料卡没了就判定话题已删、立即重建再转发。老话题没有锚点时跳过探活，新建话题起生效。
- 重建话题的 60 秒节流不再复用刚失效的旧话题，避免重建后短时间内再删话题时消息丢失。

## v1.3.1

- D1 改为必填：未绑定 `BOT_DB` 时机器人拒绝处理更新、`/health` 明确报错，不再退回 KV。KV 免费版每天只有 1,000 次写入，聊天热数据（去重、消息对应关系、验证临时状态、反广告缓存）走 KV 很容易写爆；D1 免费版每天 10 万行写入。去掉 `STATE_BACKEND=kv` 逃生口与各处 KV 写托底，旧 KV 数据只读迁移回填，KV 只留设置、屏蔽词、封禁名单等低频数据。
- 还没绑 D1 的老用户升级前先建 D1 并以 `BOT_DB` 绑定；已绑的直接升级即可，数据自动回填不丢。
- `/antispam` 面板存储行改为「数据存储：D1 数据库（必填）」；中英文 README、Fork 部署 FAQ、`wrangler.toml` 注释同步。

## v1.3.0

- 聊天热数据迁 D1：去重改 D1 原子写入，消息对应关系、用户资料与状态、刷屏计数、验证临时状态入 D1，用户状态一次查询、配置内存缓存。绑 D1 后正常聊天几乎零 KV 读写，免费版 KV 写额度不再被聊天吃掉。
- 旧数据在用户首次发消息时自动从 KV 回填 D1，消息对应关系双读过渡（部署前 3 天内的消息编辑同步不断）；没绑 D1 或设置 `STATE_BACKEND=kv` 时自动退回 KV，功能不变。
- `/stats` 注册用户数改为 D1 + KV 合并计数（按 ID 去重），迁移期间数字不缩水。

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

## v1.3.1

- D1 is now required: without a `BOT_DB` binding the bot refuses to process updates and `/health` reports the missing binding; there is no KV fallback. KV's free plan allows only 1,000 writes/day, which chat hot data (dedup, message mappings, verification temp state, anti-spam cache) burns through fast; D1's free plan allows 100k row writes/day. Removed the `STATE_BACKEND=kv` escape hatch and all KV write fallbacks; legacy KV data is read-only for migration backfill, and KV now only holds low-frequency data such as settings, blocked words and the ban list.
- Existing deployments without D1 must create and bind one as `BOT_DB` before upgrading; deployments already on D1 upgrade as-is with automatic backfill.
- The `/antispam` panel storage line now reads "D1 数据库（必填）"; both READMEs, the Fork deployment FAQ and `wrangler.toml` comments are in sync.

## v1.3.0

- High-frequency chat data moves to D1: atomic dedup writes, message mappings, user profiles and state, spam counters and verification temp state in D1, user state fetched in one query, config cached in memory. With D1 bound, normal chatting uses almost zero KV reads/writes, so the free-plan KV write quota is no longer consumed by chatting.
- Existing data is backfilled from KV to D1 on each user's first message, and message mappings are dual-read during the transition (edit sync keeps working for messages from the 3 days before upgrading); without a D1 binding, or with `STATE_BACKEND=kv`, everything falls back to KV with identical behavior.
- `/stats` registered-user count now merges D1 + KV (deduplicated by ID) so the number doesn't shrink during migration.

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
