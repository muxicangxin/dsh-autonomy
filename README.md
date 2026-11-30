# dsh-autonomy · 生活插件

## 0. 三层架构（2026-11-27 定，加功能前先读）

汐的插件分三层，**职责不越界**：

| 层 | 插件 | 只负责 | 不负责 |
|---|---|---|---|
| **思想层** | `dsh-persona-core` | 她是谁、怎么想、什么感受、想要什么（人格 / 情绪 / 关系 / 心智：驱力·念头·意图·目标·反思·兴趣） | 不执行、不调渠道工具、不写「发生的事」 |
| **记忆层** | `dsh-memory-core` | 记住一切（事实 / 情节 / 偏好 / 关系 / 原话 / 思想与情绪留档 / 画像 / 检索） | 不做判断、不驱动行动、不替她说话 |
| **行动层** | `dsh-autonomy`（未来 `dsh-life-core`） | 做事与生活（唤醒 / 工具箱 / 通道 / 执行与守卫 / 经历与记录） | 不定义「她想要什么」、不写人格与情绪 |

**加新功能时的判断顺序**：

1. 它回答「她是谁 / 怎么想 / 想要什么」 → **思想层**（persona）；
2. 它回答「记得住 / 想得起」 → **记忆层**（memory）；
3. 它回答「做没做 / 怎么做 / 什么时候做」 → **行动层**（life）；
4. 横跨两层的：**数据归一层、动作归另一层**，中间只走**服务接口或事件**（不 import 对方 lib、不直接开对方 db）；
5. 渠道/工具类（QQ 桥、抖音、邮件、媒体、设备）属行动层的**工具**：只做收发与执行，不做「该不该说 / 该不该做」的判断。

> 本插件位置：**行动层本体（唤醒 / 工具箱 / 通道 / 执行 / 记录；未来重命名为 dsh-life-core）**
> 框架全文与待定项：`reports/lead/plugin-framework-draft-2026-11-27.md`（工作区 repo）。

---


> 她除了回话，也可以有自己的生活：驱动力、目标、自己的家（home 会话）、主动行动、学习、邮件。
> 本插件不定义「她是谁」（dsh-persona-core），也不保存记忆正文（dsh-memory-core）；它管状态、节奏、行动与审计。

## 1. 定位

| 管 | 不管 |
|---|---|
| 驱动力（好奇/社交/精通/照顾）涨落、目标、行动目录 | 人格、语气、身份（persona） |
| home 影子会话：创建/恢复/轮换/自愈/唤醒循环/骰子 | 记忆正文、日记文件、联系人（memory） |
| 抖音私信路由：主人 → home，所有非主人 → 统一会话（总接待室，不占 home 上下文） | 抖音协议与 dm 事件读取（dsh-douyin 的只读 watcher） |
| 主动行动（手动工具 + 自驱练习 + 邮件） | QQ / 抖音协议（channel-bridge） |
| 审计、暂停、状态、日志、通知 | 宿主 agent/session/timer 的实现 |

关键原则：**建议不等于执行**。tick 的自动执行器目前全是 mock/演练；真实写文件、发邮件只在她主动调用工具时发生。

## 2. 工具清单

所有 `dy_life_*` / `dy_mail_*` / `dy_logs` 默认 **owner/home 会话**可用；普通群/陌生人调用会被门禁拒绝。

### 2.1 状态与暂停

- `dy_life_status()`：无参数，只读返回驱动力、目标、最近行动、反思、配额、暂停、home 状态、`suggestion`、`mail`；不执行行动、不扣配额。
- `dy_life_pause({scope, kind?, on?, until?, by?})`：
  - `scope`: `all` | `kind` | `dry_run`；`kind` 在 `scope=kind` 时必填。
  - `on` 默认 true；`until` 为 Unix 毫秒；写 `meta.pause.*`，重启后仍有效。

### 2.2 目标

| 工具 | 参数 | 说明 |
|---|---|---|
| `dy_life_goal_add` | `title, note?, priority?(0..1), kindHint?, dueAt?` | 新建 open 目标 |
| `dy_life_goal_list` | `status?(open/doing/done/dropped/blocked/all), limit?` | 列目标 |
| `dy_life_goal_done` | `id, note?` | 终态、幂等 |
| `dy_life_goal_drop` | `id, note?` | 放弃，只改状态不删数据 |

### 2.3 主动行动（她手动调用才执行）

`dy_life_action_run({kind, reason?, text?, goalId?, channel?})`
- `kind`: `read_archive` / `write_diary` / `organize_memory` / `find_sticker` / `browse_douyin` / `send_qq`。
- `goalId` 必须是 open/doing，否则 `GOAL_NOT_FOUND/GOAL_CLOSED`。
- 过 pause + 防刷屏（同 kind 10 分钟、每小时 20、每天 200；可配）。
- 真实执行：读档案/只读整理/saveDiary；无表情包/外部通道返回 `UNAVAILABLE`，不假成功。
- 返回 `{ok,kind,evidence,episodeText?,result?,actionId}`；结果写 `actions` + `evidence_json`。

`dy_life_reflect({text, importance?, goalId?})`
- 写 `reflections(status=done)`，消费一条 pending；正文 ≤500 字；空文本 `EMPTY_TEXT`。
- 审计 `action_log(event='reflection')`，不记正文。

### 2.4 home 与旧房间

| 工具 | 参数 | 说明 |
|---|---|---|
| `dy_life_home_status` | 无 | home_sessions 行、tokens/轮换/卡死/队列/骰子/邮件摘要；不含对话正文 |
| `dy_life_home_awake` | `reason?` | 手动叫醒；走 enabled→pause→dryRun→单飞/忙门 |
| `dy_life_home_rotate` | `reason?` | 手动轮换：seed 最近 50 条 + 结构化简报 + handoff + `home.agentPreset`；旧会话留档；忙时拒绝 |
| `dy_life_room_list` | 无 | home_rooms 最近 10 个：session 前缀/时间/来源/档案首末摘要 |
| `dy_life_room_read` | `sessionId, limit?(1..50)` | 只读该旧房间最近 N 条 user/assistant，每条截断 200 字 |

### 2.5 日志

`dy_logs({name?, lines?, grep?, since?})`
- `name`: `web` / `bridge` / `bridge-outbox` / `memory` / `home` / `autonomy` / `list`（默认 list）。
- `lines` 默认 50、上限 200；`grep` 子串；`since` ISO，按行首时间尽力过滤。
- 只读白名单；无文件 `NO_LOG`；非法 name `BAD_NAME`；每行截断 500 字。

### 2.6 邮件

- `dy_mail_send({subject?, body})`：只发白名单 `MAIL_TO`；默认不限流（可配）；body 走 stdin；审计只记 to/subject_len，不记正文。
- `dy_mail_reply({body, subject?})`：回复最后一封主人邮件，To=该邮件 From（必须 owner）；Subject 默认 `Re: <原标题>`；带 `In-Reply-To/References`；正文 ≤5000；失败不重试。
- `dy_mail_poll()`：手动补拉一次 IMAP（按 UID 游标），用于定时器异常。

### 2.7 学习与兴趣

- `dy_life_practice({topic?, note?, minutes?})`：在 `practiceDir` 同名/模糊匹配 `.md`；无 topic `NO_TOPIC` + 主题列表；追加 `练习-YYYY-MM-DD.md`（时间/topic/材料/minutes/note≤500）；不调模型、不写记忆库。
- `dy_life_interest({action, topic?, note?, source?})`：`add/list/drop`；add 默认 `source=self`，owner 建议可传 `source=owner`（不强制练）；drop 只写 `dropped_at`，不删行。
- `dy_life_diary_append({text,title?,mood?,tags?})`：安全新建日记到 `/sdcard/DSHA/记忆/数据/diary/YYYY-MM-DD/HHMMSS-SS.md`（文件名＝`HHMMSS-两位序号`）。写侧**走记忆层服务 `dyMemory.saveDiary`**（落盘在 `memory/lib/diary/store.js`）：原子新建、撞名换序号、**绝不覆盖已有文件**、不改已有条目，文件格式与 `id/date/at/seq/author/mood/tags/title/schema` frontmatter 全由记忆层负责；autonomy 侧不再自己直写盘。正文≤20000（超出截断），日期/时钟按**本地时区**（本机 `TZ=Asia/Shanghai`，与旧实现逐字节一致；**唯一已知差异**：正文第 20000 字正好是空白时，记忆层会对入参再 trim 一次 ⇒ 比旧实现少末尾那 1 个空格，其余逐字节相同，见契约 §17.7）；owner/home。**只写当天，不许补记旧日期**（2026-11-30 主人定，硬规矩）。

## 3. 服务

### dyHome
- `version`、`isHomeSession(sessionId)`、`status(personaId?)`、`deliver(payload)`。
- `deliver({channel, kind='private', contactId, contactName, text, at, messageId, handoverText?, priority?})`：
  - 串行 owner/normal 队列；owner 优先、FIFO；忙时排队（上限 `home.deliveryQueueMax`）。
  - `kind='group'` → `E_GROUP_NOT_UNIFIED`；`priority='owner'` 由桥传入。
  - 返回 `{ok, queued?, delivered?, code, position?, priority?, firstInSession?}`；**只有 followup 成功才 delivered=true**。
  - 失败重试 3 次后进 `failedDeliveries` + `E_DELIVER_FAILED`；排队超时 `E_DELIVER_TIMEOUT`。

### dyMail
- `send({to, subject?, body})`：`to` 必须在 owner 集合；默认主题「汐的邮件」；body ≤5000。
- `reply({body, subject?})`：复用 lastOwner + 引用头。
- `ownerAddresses()`：当前 owner 地址（小写）。
- 邮件禁用/缺 env 时服务仍存在，返回 `MAIL_DISABLED`/`MAIL_ENV_MISSING`。

### 抖音私信路由（douyinInbox，2026-11-14，v4 统一「总接待室」）

`lib/run/douyin-inbox.js`。事件源只读：`ctx.get('dyDouyin')` 的
`dmWatchSubscribe(fn)`（优先）/ `dmWatch({action:'poll'})`（退回轮询）/ `dmWatchStatus()`；
`dsh-douyin` 的 watcher 只给会话列表事件，**不打开会话、不标已读、不发送**。

- **主人事件**（`owner/isOwner=true`：样例主号/样例小号/dm-owner.txt）→ `dyHome.deliver({channel:'douyin', kind:'private', contactId, contactName, text, priority:'owner', messageId})`；
  **不另开会话**，home 的暂停/dryRun/去重/队列/轮换闸门全部照旧（它自己判）。
- **其他联系人事件** → **统一进一个抖音会话**（总接待室，2026-11-14 19:07 主人改定；不按联系人拆会话）：
  - key 固定 `douyin:others`，cwd 固定 `/sdcard/DSHA/渠道/douyin`（`douyinInbox.cwd` 可改；不再拼联系人子目录，
    目录必须落在 `douyinInbox.cwdRoot` 默认 `/sdcard/DSHA` 内）；
  - 消息按**到达顺序**以 `user` 投进同一会话；每条消息的 `source` 保留该事件自己的
    `conversationId` / `contactName`（自动回复精确回到对应私信，不同联系人绝不串）；
  - 会话解析顺序照 QQ 标准：内存缓存（宿主仍活）→ `agents.get(prevId)` live → `agents.resume` → 最后才 `agents.create`；
    新建/恢复都必须带 `agentOptions:{provider,model}`（模型取 `agentDefaultModel.currentSelection()`），
    预设走 `agentPresets.mount`（`agentPreset` 可配），可选 `denyTools` 用 `tools.restrict({deny})` 裁工具面（fail-open）；
  - **不调 `home.deliver`**，home 上下文完全隔离；不登记 workspace（GUI 不显示）；
  - 指针在 `autonomy.db` 的 `douyin_sessions` 表（统一会话一行：`session_id`/`prev_session_id`/`cwd`/`messages`）；
    resume 失败 → 新建接管，旧 id 写 `prev_session_id`（并记 `meta['douyin.inbox.replacedFrom']`）。
- **首轮基线不投**：第一次成功轮询只记 seen；**同一事件去重**：优先 `event.id`，无 id 时
  `conversationId + dedupeKey`（跨联系人相同指纹不误判）；seen 集合落 `meta['douyin.inbox.seen']`（跨重启也去重），
  订阅+轮询双通道重复也只投一次。
- **非主人自动回复**（QQ auto 标准，v3/v4）：每条入站事件进入待回复队列（保留自己的 `conversationId`）；
  宿主的 `session/event`（assistant/message + turn/end）或兜底轮询 `agent.session.log`（`reply.pollMs`）到回合结束后，
  取**最后一段 `type:'text'` 分块**，按待回复事件**各自动 conversationId 分别**调
  `ctx.get('dyDouyin').dmSend({conversationId, text, confirm:true})`。
  - **一个入站事件最多回一次**：回合结束发完即清队列；同一 conversationId 一轮只发一条；重复 `turn/end` 无效。
  - **同一回合多个联系人**：即使只有一段文本，也按各事件的 conversationId 分别发（不只回第一条、不串目标）；
    某个目标失败/未验证不影响其他目标；失败不重试。
  - **只发 text 分块**：reasoning/tool 分块一律不发；`[SILENT]`、空文本、tool-only、错误回合不发。
  - 回合 180s 不结束 → 超时整批不发；目标只用事件 `conversationId`（没有 id 跳过 `NO_CONVERSATION_ID`，不按昵称猜）。
  - 发送前仍过 `enabled`/`pause.all`/`respectDryRun` 闸门（不绕过暂停）；不经过 home、不占 home 队列。
  - `verified` 结果记 `status().douyinInbox.replies.last.targets` 与 `meta['douyin.inbox.last'].replies`（只记 chars/textHash，不记正文）。
- **通知事件源**（dyDouyin `notifyWatchSubscribe(fn)` / `notifyWatchStatus()`，事件 `{id, actor, type, text, time, ageMs, isOwner, replyable}`）：
  - `isOwner=true` → `home.deliver`（priority=owner，`messageId='notify:<id>'`）；
  - 其他 → **同一个统一会话** `douyin:others`；消息 `source` 保留 `notifyId/actor/notifyType/replyable`；
    **同一条通知只投一处**（owner home / 非 owner 会话，二选一），不会既投 home 又投会话；
  - **通知只做“投入会话/提示”，不自动回复、不拿它发私信**（通知没有 conversationId；需要回复时由主人/工具按稳定 id 精准回复，
    `replyable=true` 时消息文本会带 `[通知id: …]`）；
  - **首轮基线不投**：`notifyWatchStatus().primed === false`（源还没建好基线）时只记 seen、不投，源就绪后恢复；
  - **去重按事件 id**（无 id 时 actor+type+text+time 兜底），与私信 seen **分开存**（`meta['douyin.inbox.notifySeen']`），
    同一字符串 id 在私信/通知两条通道不算重复；
  - **缺少 `notifyWatchSubscribe` 时明确降级**：`status().douyinInbox.notify` 给出 `supported=false / lastErrorCode='NOTIFY_UNAVAILABLE'`，
    每 `attachRetryMs` 重试等 API 上线；私信路由/自动回复完全不受影响。
- **fromMe**（她自己用 web 发的消息）默认跳过（`douyinInbox.skipFromMe=false` 可关）。
- **环境不具备**：无 `dyDouyin`/无 `dmWatch`、无 `agents`、无默认模型、cwd 越界 → 明确返回
  `{ok:false, code:'UNAVAILABLE', reason:'SERVICE_UNAVAILABLE'|'AGENTS_UNAVAILABLE'|'NO_MODEL'|'HOME_UNAVAILABLE'|'CWD_UNAVAILABLE'|...}`，
  同时记 `status().douyinInbox.stats.failed/lastError` 与 `meta['douyin.inbox.last']`，不静默丢。
- **不抢 home**：不改 home 的聊天闸门/轮换/骰子；非主人消息不触发 home 任何路径；主人消息只走 `deliver` 这一条既有入口。
- 可观测：`api.douyinInboxStatus()` / `dy_life_status().douyinInbox`（`sessions.active` 恒为 0/1，
  `replies.pending/pendingTargets` 给待回复事件数与会话数，`notify` 给订阅状态/去重/基线计数；`last` 不含正文）；手动 `api.pollDouyinInbox()`。

> 生效条件：profile 里 `autonomy.config.douyinInbox.enabled=true`（默认 false，需主人/统筹者点头后改配置并重启）。
> `dsh-douyin` 侧需 `dmWatchEnabled=true`（当前 profile 已开 3s）；通知事件源需要新版 dsh-douyin 提供
> `notifyWatchSubscribe/notifyWatchStatus`，未提供时按上面「明确降级」处理，不影响私信。
> 轮换/TTL（QQ 的 `rotation`/3 天归档）暂未接，属后续阶段。

## 4. 主要配置默认值

| 配置 | 默认 | 说明 |
|---|---|---|
| `enabled` | false | 插件总开关 |
| `dryRun` | true | 演练；tick 不调真实执行器 |
| `tick.enabled` | true | tick 独立开关；false 不影响 home |
| `sendEnabled` | false | 真实外发总闸（QQ/抖音） |
| `home.enabled` | false | home 家开关 |
| `home.minIntervalMin/maxIntervalMin` | 120/240 | 唤醒间隔 |
| `home.startupDelayMs` | 15000 | 启动补醒延迟 |
| `home.chatIdleMin` | 5 | 聊天活动闸门：最后一条 user/assistant 消息或渠道入站后，至少空闲 N 分钟才允许骰子/自主唤醒；0=关 |
| `home.agentPreset` | `standard` | 新建会话 preset；空=不带 |
| `home.respectDryRun` | true | dryRun 时 home 不醒 |
| `home.contextLimit/rotateRatio` | 500000/0.7 | 500k 或 70% 轮换；到线在**回合结束**量 |
| `home.turnRotateDelayMs` | 1500 | 回合结束后延迟多久量一次（0=立即；有主人在等/投递中/回合未收尾则跳过，等下一回合） |
| `home.dice.enabled` | false | 骰子自主唤醒 |
| `home.dice.baseChance/bonusPerMiss/maxBonus` | 0.55/0.15/0.45 | 命中率/没中加成 |
| `home.dice.peakHours/peakChanceDelta` | 9–12,14–18 / -0.15 | 峰时降低命中 |
| `home.dice.quietHours` | 00:00–08:00, enabled=false | 夜间静默（只挡骰子） |
| `home.nudge` | enabled true / minDrive 0.6 / goalBonus 0.15 | 唤醒建议 |
| `home.deliveryTimeoutMin` | 10 | 投递排队超时 |
| `home.deliveryQueueMax` | 50 | 投递队列上限 |
| `douyinInbox.enabled` | false | 抖音私信路由总开关（主人→home，所有非主人→同一个抖音会话） |
| `douyinInbox.mode` | auto | auto=优先订阅 dmWatch、退回轮询；subscribe=只订阅；poll=只轮询 |
| `douyinInbox.pollMs/attachRetryMs` | 3000/5000 | 轮询间隔 / 服务晚到时的重试间隔 |
| `douyinInbox.cwd` | `/sdcard/DSHA/渠道/douyin` | 统一会话 cwd（固定，不再按联系人拆子目录） |
| `douyinInbox.cwdRoot` | `/sdcard/DSHA` | cwd 白名单根；越界返回 `CWD_UNAVAILABLE` |
| `douyinInbox.agentPreset` | `''` | 统一会话的 preset；空=宿主默认 |
| `douyinInbox.denyTools` | `[]` | 可选：会话里裁掉的工具名（同 QQ `tools.restrict` deny，fail-open） |
| `douyinInbox.limit/maxSeen` | 20/1000 | 单轮取事件上限 / 去重集合上限 |
| `douyinInbox.skipFromMe` | true | 她自己用 web 发出的消息不投 |
| `douyinInbox.respectDryRun` | true | dryRun 时不建会话（不花模型调用） |
| `douyinInbox.reply.enabled` | true | 非主人自动回复（QQ auto 标准；owner 永不走这条） |
| `douyinInbox.reply.maxChars` | 500 | 单条回复上限（dmSend 上限 500；超长截断，只发一条） |
| `douyinInbox.reply.timeoutMs` | 180000 | 回合迟迟不结束：超时不发、不重试 |
| `douyinInbox.reply.pollMs` | 1000 | push 事件漏收时扫 `agent.session.log` 的兜底间隔 |
| `douyinInbox.notify.enabled` | true | 通知事件源开关（owner 通知→home；其他→统一会话；只投递不自动回复） |
| `practice.curiosityThreshold/energyMin` | 0.6/0.3 | 自驱练习阈值 |
| `mail.enabled` | true | 邮件通道 |
| `mail.envFile` | `/opt/qqai/run/mail.env` | 凭据文件；不写代码/日志 |
| `mail.pollSeconds` | 300 | IMAP 轮询 |
| `mail.minGapSec/maxPerHour` | 0/0 | 0=发件不限流 |
| `mail.maxBody` | 8000 | 入站正文截断 |
| `mail.replyHint` | false | 入站回信提示（默认无） |
| `mail.ownerAddresses` | 主人邮箱列表 | 与 MAIL_TO 合并 |
| `quietHours` | enabled=false | D-007 后默认不静默 tick |
| `ownerActiveEnabled` | false | 主人在场跳过默认关 |
| `antiSpam` | 10min/20 每小时/200 每天 | 唯一保留的防刷屏 |
| `allowedKinds` | read_archive, organize_memory | tick 候选 |
| `model.dailyCap` | null | 默认不限 |

完整默认值见 `lib/config.js`。

## 5. 数据、日志与凭据

- 数据库 `生活/数据/autonomy.db`：`meta`、`drives`、`goals`、`actions`、`action_log`、`tick_runs`、`reflections`、`home_sessions`、`home_rooms`、`douyin_sessions`、`interests`。
- 抖音路由状态：`meta['douyin.inbox.seen']`（私信去重键：id 或 conversationId+指纹）、`meta['douyin.inbox.notifySeen']`（通知去重键，独立一份）、`meta['douyin.inbox.last']`（计数/最后错误/`replies`/`notify` 统计：sent/failed/skipped/timeout + last.targets（各 conversationId 的 ok/verified）/chars/textHash，**不含正文**）、`meta['douyin.inbox.replacedFrom']`（resume 失败后新建的留档）；会话指针在 `douyin_sessions`（**`key='douyin:others'` 一行**：`session_id`、`prev_session_id`、`cwd`、`messages`）。
- 生活日志：`/sdcard/DSHA/生活/数据/logs/autonomy.log`（>5MB 轮转 `.1`）。
- 投递日志：`/sdcard/DSHA/生活/数据/home/deliver.log`。
- 学习材料/练习：`/sdcard/DSHA/生活/数据/学习/*.md`、`练习-YYYY-MM-DD.md`。
- 邮件凭据：`/opt/qqai/run/mail.env`（0600；SMTP_USER/SMTP_PASS/MAIL_TO）。
- 轮换交接：`生活/数据/home/记忆区/压缩记忆/home-*.md`；档案修复备份 `*.bak-<ts>`。
- 日志清理备份：`生活/数据/logs/备份/clean-test-fixtures-*`。

## 6. 典型用法

1. **她醒来自己决定做什么**：home 唤醒 → 状态卡 + nudge 建议 → 她自己调 `dy_life_action_run` / `dy_life_practice`；系统不替她执行。
2. **主人看状态**：`dy_life_status()` 看驱动力/目标/行动/建议/邮件；`dy_life_home_status()` 看家和队列。
3. **补拉邮件**：`dy_mail_poll()`；她可在 home 用 `dy_mail_reply`，或桥用 `dy_say channel:'email'` 回复。
4. **换房**：阈值自动或 `dy_life_home_rotate({reason})`；旧提醒迁移到新家，旧会话进 `home_rooms`。
5. **暂停主动行为**：`dy_life_pause({scope:'all'})`；`scope:'kind'` 只停某类；`scope:'dry_run'` 切演练。

## 7. 边界与停止方式

- **会真执行**：手动 `dy_life_action_run`（读档案/只读整理/saveDiary）、`dy_life_practice` 写练习记录、`dy_mail_send/reply` 真发邮件、home 轮换/自愈、`douyinInbox.enabled` 时的抖音私信路由（主人消息进 home；所有非主人按到达顺序进统一会话，消耗模型调用）**以及非主人自动回复**（回合结束把最后一段文本经 `dyDouyin.dmSend(confirm:true)` **真发**回各入站事件的 conversationId；一事件最多一次，同一回合多联系人分别发，失败/错误/空文本不重试）。
- **只记录/dry-run**：tick 默认真实执行器是 mock；`dryRun=true` 时 home 不醒、tick 不真执行、抖音统一会话不建、自动回复也被闸门挡下（不发送）；
- **不会做**：不删记忆库、不直接写 `memory.db`、不发 QQ、不替她调用行动工具；抖音只在「非主人私信 → 统一会话 → 按事件 conversationId 回复」这一条自动回复路径外发，且不带推理过程。
- **通知只提示不回复**：通知事件只投 home/统一会话（source 带 notifyId/actor/type/replyable），不挂自动回复、不拿通知发私信；要回复仍由主人/工具按稳定 id 精准操作。
- 停止：`dy_life_pause({scope:'all'})` 停自主行动；`home.enabled=false` 停家；`enabled=false` 停插件（需重启生效）；`dy_life_home_rotate` 只换房不删旧档。
- 忙/卡死：home 忙时 `awake/deliver` 返回 `BUSY/IN_FLIGHT/OWNER_PENDING/STUCK_TURN`；卡死只拒绝新回合，不杀宿主/不自动重建。

## 8. 测试与同步

```bash
cd /root/.dsh/plugin-src/dsh-autonomy
node --test --test-concurrency=1 tests/*.test.mjs
sh /sdcard/DSHA/插件开发/自建插件/sync-from-ubuntu.sh
```

- 测试默认写临时目录；`startPlugin` 会把 home 日志重定向到 tmp。
- 同步后确认 `插件开发/自建插件/MANIFEST.md` 与 `.last-sync` 更新。
- 不自行重启、不改 profile；重启前跑 `node /sdcard/DSHA/工作区/统筹/verify-restart.mjs`。
