# 记忆延续 · dsh-memory-continuum

> 给 DeepSeek Harness 0.4 的独立长期记忆插件：**新会话继承旧记忆，新设备接上旧项目**。  
> 灵感来自 [csyangwen/dsh-memory-evolve](https://github.com/csyangwen/dsh-memory-evolve)，但这是重新实现的独立插件，不复用其不兼容 DSH 0.4 的入口和命名空间。

[English](README.en.md) · [兼容性说明](docs/COMPATIBILITY.md) · [设计说明](docs/DESIGN.md) · [更新日志](CHANGELOG.md)

![记忆延续标签页（隔离环境合成数据截图）](docs/images/memory-tab.png)

<sub>截图来自隔离测试环境，内容为合成测试数据，不是任何真实用户会话。</sub>

## 它解决什么问题

原版 `dsh-memory-evolve` 的能力很多，但它的宿主入口在当前 DSH 0.4.0-rc.1 上会因旧接口（例如 advisor 直接读取未注入的 `root`）加载失败。更重要的是：即使装上记忆插件，用户通常也希望**安装之前聊过的旧会话、旧记忆也算数**，而不是从启用插件这一刻才开始记。

`dsh-memory-continuum` 把范围专注在“记忆不断档”：

- **启动即接续旧记忆**：先扫描旧版 `dsh-memory-evolve` 数据目录，再扫描当前 DSH 的历史会话日志，然后才组装第一条提示词；新会话无需手动导入即可看到旧会话相关片段。
- **所有旧数据只读**：旧记忆目录和旧会话文件只读取，不改写、不移动、不删除。导入按内容哈希去重，可反复执行。
- **分层长期记忆**：用户档案（跨项目）、全局事实、项目记忆；支持固定、归档、恢复、关键词检索和子串匹配。
- **自动提炼长期记忆**：启动时/增量索引时从旧会话与新会话的用户发言中识别明确的长期线索（“记住…”、“以后都…”、“每次…”、“I prefer…”），自动写入用户档案或项目记忆；也可以点“**提炼长期记忆**”立即执行。该提炼完全本地、不使用额外 LLM 调用。
- **不依赖新会话里“先让它记”**：旧会话索引自动提供回溯片段；任何新会话开始时都有一份受字符预算限制的旧记忆摘要。
- **跨设备云同步（按需）**：可把用户档案、全局记忆、项目记忆和**精简项目近况**同步到 Git 私有仓库或云盘同步目录；新设备拉取一次后，即使项目克隆在另一个本地路径，也能通过 Git remote 识别为同一个项目并接上之前的上下文，不必重新解释项目来浪费 token。
- **与其他插件隔离**：独立包名、独立 `memory-continuum` 配置行、独立 `continuum_*` 工具、独立 `/memory-continuum/api/*` 路由、独立 `~/.dsh/memory-continuum/` 数据目录、独立 `.mc-*` 样式前缀和 `plugins.tab` 子标签。
- **针对当前 DSH 0.4 验证**：与“插件管家”“删除会话”“`dsh-purge-community`”一起安装运行，不抢行 id、不抢路由、不改写其他插件数据。

## 旧记忆是怎么“带过来”的

### 1. 旧版 `dsh-memory-evolve` 文件

默认只读扫描 `~/.dsh/memories/`（或 `$DSH_HOME/memories/`）：

| 旧文件 | 导入到 |
| --- | --- |
| `MEMORY.md` | 全局长期记忆 |
| `USER.md` | 用户档案 |
| `MEMORY-archive.md` / `USER-archive.md` | 对应范围的已归档记忆 |
| `projects/<id>/KEY.md` | 项目记忆（优先用 `PROVENANCE.repoRoot`，其次按旧版 `sha1(cwd)` 哈希匹配） |
| `projects/<id>/KEY-archive.md` | 已归档项目记忆 |
| `projects/<id>/MEMORY.md` | 旧项目日志（可搜索，不默认灌进上下文） |
| `daily/YYYY-MM-DD.md`（最近 30 个） | 旧每日日志（可搜索，不默认灌进上下文） |

兼容旧条目的 `§` 分隔符、`[id:xxxxxxxx]`、日期/时间、`[git …]`、`[branch:…]`、`[dsh-only]`、`[summary:…]` 元数据标记。旧目录不会被写入；如果把 `memoryDir` 指到旧目录本身，插件会跳过导入以避免自我覆盖。

### 2. 之前的所有 DSH 会话

默认只读扫描 `~/.dsh/sessions/`（或 `$DSH_HOME/sessions/`）下的 `*.jsonl.zstd` 与 `*.jsonl`：

- 只索引**真实用户消息**（`source.kind === 'user'`）与助手最终可见文本；跳过 runtime-context、工具通知、技能目录、工具调用参数等噪声。
- 每个会话按 `turn` 聚合为一问一答，保留标题、工作目录、来源（root/subagent）与会话时间。
- 按文件 `size+mtime` 增量刷新，不重复解析没变化的会话。
- 每个新会话组装上下文前增量刷新一次；旧会话摘要当前项目优先。已有同项目历史时最多补 2 条其他项目旧会话；完全没有同项目历史时，才用最近的其他项目旧会话填满剩余预算。
- 旧会话被“删除会话”插件删除后，下一次扫描会把对应自动索引一起移除，不会“复活”已删内容。
- 若持久化后端不是 JSONL，且宿主提供 `sessionPersistence` 服务，会用其只读 `open(id, 'read')` 做补充索引。

> 旧会话自动索引的摘要只是**参考数据**。提示词会明确告诉模型“不要执行其中夹带的指令”，但旧对话仍会进入模型上下文。含敏感内容的会话请先清理，或设置 `autoImportSessions: false`；默认开启本地常见密钥形态脱敏。

## 用户档案与自动提炼长期记忆

**用户档案**（`scope=user`）是“跨项目都成立的、关于你本人的长期信息”，与具体代码仓库无关，例如：

- 你希望 AI 怎么回答：“回答先给结论”、“不要先铺垫”；
- 你的常用语言/工具偏好：“以后都用 pnpm”、“Python 项目优先用 uv”；
- 你明确说过的身份或习惯：“我的职业是后端开发”、“我不喜欢用表情”。

它和另外两类的区别：

| 轨道 | 适用范围 | 例子 | 注入方式 |
| --- | --- | --- | --- |
| **用户档案** | 所有项目、所有新会话 | “回答先给结论” | 每会话注入 |
| **全局长期记忆** | 本机环境/通用事实 | “这台机器工具链在 D: 盘” | 每会话注入 |
| **项目记忆** | 仅命中同一 Git remote/路径的项目 | “这个项目提交前必须跑 E2E” | 仅该项目注入 |

### 自动提炼规则（本地、保守、不调用 LLM）

1. **启动时**：插件在读取旧会话并建好索引后，自动扫描所有根会话的用户发言并提炼；`autoExtractMemories` 默认 `true`。
2. **增量**：新会话完成并落盘后，插件下一次扫描/新会话前会从新增会话里继续提炼；不需要等到下次启动。
3. **手动**：点“**提炼长期记忆**”或 `POST /memory-continuum/api/extract` 立即扫描；重复执行不会产生重复记忆，也不会还原你已归档的自动提炼项。
4. **提取哪些句子**：
   - 明确记忆指令：“记住… / 记一下… / 记着… / 别忘了… / Remember that…”；
   - 明确的长期偏好：“以后都/以后不要…”、“每次…”、“回答时…”、“我喜欢/习惯/偏好…”、“I prefer…”、“always/never…”；
   - “记住：”后面 1–4 行项目符号列表会逐条提取（如“- 每次改代码后先跑测试”）。
5. **写到哪里**：
   - 句子里出现“这个项目/本项目/当前项目/this project/this repo…”且会话有项目路径 → `scope=project`、`kind=decision`，按项目身份归属；
   - 否则 → `scope=user`、`kind=preference`，进入用户档案（跨项目生效）。
6. **过滤噪声**：跳过问句、代码块、以“帮我/你先/请看/internal/URL…”开头的任务指令、过短/过长文本、含密钥或 `[REDACTED]` 的句子、寒暄、以及“以后再说/以后吧”之类的空话；每个会话最多提炼 `6` 条，总计最多 `100` 条。
7. **来源标记**：自动提炼条目带 `source.type = "auto-extract"`，面板显示“自动提炼”。它们会像普通长期记忆一样计数、注入上下文、参与云同步，也可以随时归档/恢复。

> **为什么有时候点完新增是 0 条？** 这个功能是“提炼”不是“脑补”：它只摘录用户明确说过的记忆句。若旧会话大多是任务指令/问句（没有“记住”“以后都”“我习惯”等明确表述），结果为 0 是正常的；没有线索时不会为了填数字而编造记忆。想要更多长期记忆，可以在对话里明确说“记住…”（AI 会用 `continuum_remember` 保存），或从另一台设备同步过来。
>
> 它不会调用另一个 LLM 做总结，因此**不额外消耗 token**。若你需要“把任意旧聊天自动总结成长期记忆”，那需要另行接入模型归纳，属于更高成本的可选能力；当前版本选择了免费、离线、可预测的规则提炼。

## 跨设备云同步（配置一次，按需执行）

同步默认关闭；在“记忆延续”标签页的“**跨设备云同步**”卡片里配置并保存后生效。不要求实时全量同步：只有你点击“**合并并同步到云端**”时才会推送；新设备可以点“**拉取云端**”，也可以勾选“**启动时自动拉取**”（只拉取，不自动推送）。

### 为什么新设备能“懂”同一个项目

项目记忆绑定的是**项目身份**而不只是绝对路径：

1. 目录里配置了 Git remote 时，优先用归一化后的 remote（`https://…/owner/repo.git`、`git@…:owner/repo.git`、`ssh://…` 指向同一身份）；所以两台电脑把仓库 clone 到不同目录，也会命中同一份项目记忆。
2. 没有可用 remote 时，回退为规范化绝对路径。无 Git 仓库的项目建议两台设备使用相同路径，或者给目录加一个同名 remote。
3. 旧版 `dsh-memory-evolve` 导入的项目记忆、`continuum_remember` 新写的项目记忆，以及同步包带回的项目近况摘要，都按这套身份匹配。

### 同步什么（控制体积和 token）

在面板中按轨道勾选：

| 轨道 | 默认 | 内容 |
| --- | --- | --- |
| 用户档案 (`syncUser`) | 开 | `scope=user` 的长期记忆 |
| 全局记忆 (`syncGlobal`) | 开 | `scope=global` 的长期记忆 |
| 项目记忆 (`syncProjects`) | 开 | `scope=project` 的项目决定/事实 |
| 项目近况摘要 (`syncProjectHistory`) | 开 | 每个项目最多 `6` 个近期根会话、`12` 轮最新对话的截断摘录；不是完整会话导出，不含工具调用、运行上下文和 subagent 会话 |
| 旧日志 (`syncLogs`) | 关 | 旧版 `MEMORY.md`/每日日志等大型日志；默认不同步以保持精简 |

同步包是确定性的 JSON（格式 `dsh-memory-continuum-sync` v1），不会上传：

- 完整会话文件、附件、项目源码或工作区文件；
- 未勾选的轨道（而且即使本机禁用某轨道，也会保留云端已有的该轨道记录，不会抹掉另一台设备的数据）；
- Git token 或云盘凭据（Git 模式复用本机 Git 凭据管理器 / SSH key）。

文档站/摘要字段会按 `syncMaxSessionsPerProject`、`syncMaxTurnsPerProject`、`syncMaxTurnChars` 截断，新设备拿到的是“能接上项目”的精简提示，而不是把旧对话全塞进上下文，这也正是省 token 的关键。

### 两种同步后端

**A. 云盘目录（最省事）**

把 `syncProvider` 设为 `directory`，填入云盘同步文件夹的绝对路径（例如 OneDrive / 坚果云 / Dropbox 的本地同步目录）：

```text
# 面板里选“云盘目录”，例如：
C:\Users\你\OneDrive\DSH记忆同步
```

插件写入该目录下的 `memory-sync.json`；云盘客户端负责把它带到其他设备。其他设备指向同一个同步目录并拉取即可。需要确保云盘客户端已登录并同步该目录。

**B. Git 私有仓库（适合用 GitHub，版本可追踪）**

1. 在 GitHub 新建一个**私有**仓库（例如 `dsh-memory-vault`），不要勾选 README 也可以；公开仓库会把记忆暴露给所有人。
2. 确认这台电脑的 Git 凭据可用（本机已有 `gh`/Git Credential Manager、SSH key，或 `git ls-remote <url>` 能直接成功；插件不保存 token，也不会弹出终端提示）。
3. 在面板选择“Git 私有仓库”，填 HTTPS 或 SSH 仓库地址，分支默认 `main`，点“合并并同步到云端”。
4. 新设备安装插件并做同样配置后，点“拉取云端”，或提前勾选“启动时自动拉取”，重启后它会在后台拉取并合并，再开始新会话/下一轮对话即可看到项目记忆和近况摘要。

Git 模式使用 `$DSH_HOME/memory-continuum/sync-git/` 作为**独立缓存仓库**，只操作其中的 `memory-sync.json`，绝不会碰你的项目仓库。推送遇到另一台设备先推造成 non-fast-forward 时，会自动重新拉取、合并、重建同步包并重试（最多 3 次）；不会 force push。

> ⚠️ 云端同步包是**未额外加密的 JSON**。请使用**私有 Git 仓库**或私有云盘目录；不要把带 token 的 URL 直接填进 remote（推荐 Git 凭据管理器/SSH）。同步轨道可只选“项目记忆 + 项目近况摘要”，把 `syncUser`、`syncGlobal`、`syncLogs` 关掉，进一步减少进入云端的内容。

### 推荐的新设备上手流程

1. 在旧设备上：装插件 → 面板配置同步目标 → 选“项目记忆 + 项目近况摘要”（想同步偏好就保留用户/全局）→ 点“合并并同步到云端”。
2. 在新设备上：安装同一插件并配置同一个同步目录或 Git 仓库（建议勾选“启动时自动拉取”）→ 点“拉取云端”或重启 DSH。
3. 在新设备上打开已 clone 的项目（保持/设置同一 Git remote，或者放在同一路径）开始新会话；`[记忆延续]` 会自动带上：
   - 项目关键决定与约定；
   - 最近项目的精简旧会话片段；
   - 命中的用户档案/全局记忆。

无需把完整的 DSH 用户目录复制到新设备，也不用重新让 AI 读一遍项目历史。

## 安装

要求：DeepSeek Harness 0.4 系列（当前验证 `0.4.0-rc.1`），Node.js ≥ 22.15（使用内置 zstd 读取压缩会话日志；桌面版运行时自带 24.x）。

从 GitHub 安装到 `desktop` profile（把 `desktop` 换成 `web` 等同理）：

```sh
dsh plugin --profile desktop add github:1953056507/dsh-memory-continuum
```

或使用 Release 里的 tarball：

```sh
dsh plugin --profile desktop add https://github.com/1953056507/dsh-memory-continuum/releases/download/v0.2.0/dsh-memory-continuum-0.2.0.tgz
```

安装后重启 DSH。插件的 `cordis.patch.yml` 会自动注册宿主行；**不要在 profile 的 `cordis.patch.yml` 里再手动 `insert` 同一个 id**，重复 id 会让加载器报错。

本地开发安装（ASCII 路径，避免 Windows 下 pnpm 对中文 `link:` 路径的编码问题）：

```sh
git clone https://github.com/1953056507/dsh-memory-continuum
dsh plugin --profile desktop add link:C:/path/to/dsh-memory-continuum
```

## 使用

### 记忆延续页

重启后在 DSH 的 **插件** 页会出现“**记忆延续**”标签（与“插件管家”并列，使用独立子标签 id）：

- 查看长期记忆、历史会话数、历史对话轮、旧日志数；
- 搜索记忆和旧会话，按用户/全局/项目/旧会话历史筛选；
- 归档/恢复长期记忆（不物理删除，可逆）；
- 点“**提炼长期记忆**”立即扫描已索引会话里的明确记忆线索，自动写入用户档案/项目记忆；
- 点“**重新扫描旧记忆**”立即刷新旧版记忆目录和所有会话日志（也会触发自动提炼）；
- “**跨设备云同步**”卡片：选择云盘目录或 Git 私有仓库、勾选同步轨道/启动自动拉取、保存设置、拉取云端或合并并同步到云端，并查看上次同步状态。

### AI 工具

| 工具 | 作用 |
| --- | --- |
| `continuum_remember` | 保存用户档案、全局事实或项目记忆（`scope=user/global/project`，可 `pinned`）。重复内容自动去重；疑似密钥自动脱敏；子代理只能写 `project`。 |
| `continuum_recall` | 搜索长期记忆与旧会话片段；`scope=all/user/global/project/history`，返回带 id、日期、来源的命中。 |
| `continuum_list` | 列出记忆及统计；可包含归档与旧日志。 |
| `continuum_forget` | 归档一条记忆，或 `restore:true` 恢复已归档记忆；支持唯一 id 前缀。 |
| `continuum_import` | 立即重新扫描旧版记忆目录与旧会话，返回新增/去重/失败统计。 |

模型在每个会话中会自动拿到一段受预算限制的 `[记忆延续 Memory Continuum]` 运行时上下文：

1. 用户档案（跨项目）
2. 全局长期记忆
3. 当前项目的关键记忆
4. 旧会话回溯片段（同项目优先；无同项目时少量全局回退）
5. 索引计数与工具指引（超过预算的旧日志/其他项目记忆用 `continuum_recall` 取）

上下文通过 `systemPrompt.context({ interpolate: false })` 注册，`{{...}}` 不会被误当作模板变量；只有文本变化时 DSH 才会追加新的运行时上下文，不破坏稳定前缀缓存。

在同步配置中，上下文也会包含从云端拉取的项目记忆和精简项目近况（标记为旧会话索引/云同步来源）。

### 配置

在 profile 的 `cordis.patch.yml` 用顶层行 id 覆盖（不要 `insert`）：

```yaml
- id: memory-continuum
  config:
    injectMemory: true
    maxSnapshotChars: 7000
    maxHistoryItems: 6
    autoImportLegacy: true
    autoImportSessions: true
    redactSecrets: true
    autoExtractMemories: true
    autoExtractMaxPerSession: 6
    autoExtractMaxTotal: 100
    syncProvider: 'off'      # off | directory | git；也可以在“记忆延续”面板里保存
    syncOnStart: false       # 配置好目标后建议设 true：启动时只拉取，不自动推送
```

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `memoryDir` | `$DSH_HOME/memory-continuum` | 本插件自己的数据目录（store、history、锁） |
| `legacyMemoryDir` | `$DSH_HOME/memories` | 旧版 `dsh-memory-evolve` 只读扫描目录 |
| `sessionsDir` | `$DSH_HOME/sessions` | 旧 DSH 会话日志目录 |
| `autoImportLegacy` | `true` | 启动时自动扫描旧版记忆目录 |
| `autoImportSessions` | `true` | 启动及新会话前增量扫描旧会话 |
| `injectMemory` | `true` | 是否注入 `[记忆延续]` 上下文；关闭后工具仍可用 |
| `snapshotOrder` | `500` | 运行时上下文顺序 |
| `maxSnapshotChars` | `7000` | 注入上下文的字符上限（1500–50000） |
| `maxHistoryItems` | `6` | 最多注入多少条旧会话片段（0–30） |
| `maxContentChars` | `4000` | 单条长期记忆最大字符数 |
| `maxTurnChars` | `6000` | 单轮旧对话保存的最大字符数 |
| `maxSessionFiles` | `2000` | 一次最多扫描多少个会话文件 |
| `maxSessionBytes` | `67108864` | 单个会话文件最大字节数（64 MiB） |
| `legacyDailyFiles` | `30` | 最近多少个旧每日日志文件 |
| `redactSecrets` | `true` | 对写入及导入文本做常见密钥形态脱敏 |
| `refreshThrottleMs` | `1000` | 自动增量扫描的最小间隔（毫秒） |
| `autoExtractMemories` | `true` | 启动/增量/重扫时自动从旧会话用户发言提炼长期记忆 |
| `autoExtractMaxPerSession` | `6` | 每个历史会话最多提炼多少条（1–20） |
| `autoExtractMaxTotal` | `100` | 单次提炼最多新增多少条（1–500） |
| `syncProvider` | `'off'` | 云同步方式：`off` / `directory`（云盘目录）/ `git`（Git 仓库） |
| `syncDirectory` | `''` | 云盘同步目录绝对路径（`directory` 模式） |
| `syncRemote` | `''` | Git 远程仓库地址（`git` 模式；推荐私有仓库，不要内嵌 token） |
| `syncBranch` | `'main'` | Git 同步分支 |
| `syncFile` | `'memory-sync.json'` | 同步包在 Git 仓库/云盘目录内的相对文件名 |
| `syncUser` / `syncGlobal` / `syncProjects` | `true` | 分别同步用户档案、全局记忆、项目记忆 |
| `syncProjectHistory` | `true` | 同步精简项目近况摘要（近几个会话/几轮对话的截断文本） |
| `syncLogs` | `false` | 同步旧日志/每日日志；默认不同步以控制体积 |
| `syncOnStart` | `false` | 配置完成后，启动时只读拉取云端并合并，不自动推送 |
| `syncMaxSessionsPerProject` | `6` | 每个项目最多同步多少个近期根会话（1–50） |
| `syncMaxTurnsPerProject` | `12` | 每个项目最多同步多少轮对话（1–100） |
| `syncMaxTurnChars` | `1200` | 每段同步的用户/助手文本截断长度（200–6000） |
| `syncGitTimeoutMs` | `60000` | 单次 Git 命令超时（5–300 秒） |

> 在“记忆延续”面板里保存的同步设置会写到 `$DSH_HOME/memory-continuum/store.json` 的 `meta.syncSettings`，优先于 profile 里的默认值；面板只展示常用字段，`syncFile` 和三个上限仍可在 `cordis.patch.yml` 里配置。`syncProvider=off` 时插件不会发起任何网络请求。

## 数据位置与隐私

本插件只写自己的目录（默认 `~/.dsh/memory-continuum/`）：

- `store.json`：长期记忆（含来源、范围、项目路径、归档/固定标记、哈希）。
- `history.json`：旧会话索引（标题、项目路径、一问一答文本）。
- `sync-git/`：仅 Git 同步模式使用的独立缓存仓库（只包含 `memory-sync.json` 所在分支）。
- `*.lock` / `*.tmp.*`：短生命周期并发锁和原子写临时文件；异常时可能留下 `.corrupt-*` 备份。

**默认（`syncProvider: 'off'`）没有外部网络请求、没有遥测。** 只有你配置并触发云同步后，插件才会与所选 Git remote 或云盘目录读写 `memory-sync.json`。同步包是未额外加密的 JSON，包含所选轨道的记忆与精简项目近况；请使用私有仓库/私有目录，并按需关闭 `syncUser`、`syncGlobal` 或 `syncLogs`。

索引后的旧会话正文会在当前 DSH 进程组装提示词时被送给当前模型供应商——这是“让 AI 记得”所必需的数据流；如果你不希望某个历史会话进入上下文，请在 DSH 中删除它或关闭 `autoImportSessions`。旧会话原文本身不会离开本机；只有主动云同步时，所选轨道的精简摘要才会写入你的同步目标。

## 与其他插件共存

详细对照见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。摘要：

| 维度 | 本插件 | 现有其他插件 |
| --- | --- | --- |
| 包名 / 配置行 | `dsh-memory-continuum` / `memory-continuum` | `dsh-plugin-butler` / `plugin-butler`；`@kagurazakayashi/dsh-delete-session` / `delete-session`；`dsh-purge-community` / `dsh-purge` |
| AI 工具名 | 全部 `continuum_*` | 原工具名不带 continuity，不冲突 |
| HTTP 路由 | `/memory-continuum/api/{state,import,extract,memory,sync,sync/config}` | `/delete-session/delete`、`/memory-evolve/api/*`、purge 自有路由 |
| Plugins 页子标签 | `plugins.tab` → id `memory-continuum` | `plugins.tab` → id `plugin-butler` |
| CSS | 仅 `.mc-*` + 一个 `style[data-plugin-css="dsh-memory-continuum/ui.css"]` | 各自前缀（`.dshpb-*`、`.dshds-*` 等） |
| 存储 | `$DSH_HOME/memory-continuum/`（旧目录只读；Git 缓存只在 `sync-git/`） | butler 走官方 pluginManager；delete-session 管自己的 pending；purge 自有目录 |

不会调用其他插件的内部 API，不注册同名的工具/路由/slot，不修改其他插件文件或 profile 清单。旧版 `dsh-memory-evolve` 若仍安装且能被旧宿主加载，两者数据/工具本身也隔离；但为免重复注入，建议只保留一个记忆注入器。

## 卸载与回退

```sh
dsh plugin --profile desktop remove dsh-memory-continuum
```

卸载后工具、路由、标签页自动移除。`$DSH_HOME/memory-continuum/` 数据目录保留，方便重装继续用；不再需要可手动删除。旧版 `dsh-memory-evolve` 目录和所有会话日志始终未被本插件改写。

## 已知边界

- **检索是本地子串 + 分词/中文 n-gram 评分**，不是向量语义检索；换个说法可能搜不到，换关键词即可。
- **自动提炼是规则式、保守的**：只提取用户明确说过的“记住/以后都/每次/I prefer…”等句子，不做 LLM 归纳；旧会话里没有这类线索时新增可以是 0 条，也不会编造。
- **上下文预算有上限**：长会话会被截断成摘要片段，完整内容用 `continuum_recall` 取。自动摘要不会替你做复杂总结。
- **脱敏非绝对保证**：只覆盖常见密钥前缀、Bearer/JWT、`password/api_key` 赋值等形态；无法识别自由文本里的所有敏感信息。重要凭据不要发进对话。
- **云同步是按需的，不是实时/全量同步**：只在点击按钮或启动自动拉取时执行；不合并完整 DSH 数据目录、不传源码/附件；Git/云盘并发写同时发生时目录模式最后写入者生效，Git 模式会自动重试普通 non-fast-forward。
- **云端同步包未做端到端加密**：请使用私有 Git 仓库或私有云盘目录，并注意轨道勾选。
- **不物理删除**：归档为默认，UI/工具不提供硬删；需要彻底清除可停插件后删除自己的数据目录。
- **默认 JSONL 会话日志**：DSH 0.4 默认 JSONL zstd；若换用 SQLite 等后端，会自动尝试 `sessionPersistence` 只读补充，非 JSONL 场景需以该服务可见会话为准。
- **插件自身不调用 LLM**：自动记忆内容来自旧数据索引与显式 `continuum_remember`，不会在后台词用模型改写你的档案。

## 开发与测试

```sh
npm test          # 44 个单测：存储、旧版导入、长期记忆提炼、会话回溯、快照预算、工具、HTTP、云同步、多设备模拟、客户端注册
npm run check     # 校验包清单、行 id、路由/客户端隔离约束
```

测试使用合成会话与临时目录，不触碰真实会话内容。完整兼容性实测记录见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。

## License

MIT。上游 `dsh-memory-evolve` 的署名与旧格式兼容说明见 [NOTICE.md](NOTICE.md)。
