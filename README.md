# 记忆延续 · dsh-memory-continuum

> 给 DeepSeek Harness 0.4 的独立长期记忆插件：**新会话继承旧记忆**。  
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
- **不依赖新会话里“先让它记”**：旧会话索引自动提供回溯片段；任何新会话开始时都有一份受字符预算限制的旧记忆摘要。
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

## 安装

要求：DeepSeek Harness 0.4 系列（当前验证 `0.4.0-rc.1`），Node.js ≥ 22.15（使用内置 zstd 读取压缩会话日志；桌面版运行时自带 24.x）。

从 GitHub 安装到 `desktop` profile（把 `desktop` 换成 `web` 等同理）：

```sh
dsh plugin --profile desktop add github:1953056507/dsh-memory-continuum
```

或使用 Release 里的 tarball：

```sh
dsh plugin --profile desktop add https://github.com/1953056507/dsh-memory-continuum/releases/download/v0.1.0/dsh-memory-continuum-0.1.0.tgz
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
- 点“**重新扫描旧记忆**”立即刷新旧版记忆目录和所有会话日志。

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

## 数据位置与隐私

本插件只写自己的目录（默认 `~/.dsh/memory-continuum/`）：

- `store.json`：长期记忆（含来源、范围、项目路径、归档/固定标记、哈希）。
- `history.json`：旧会话索引（标题、项目路径、一问一答文本）。
- `*.lock` / `*.tmp.*`：短生命周期并发锁和原子写临时文件；异常时可能留下 `.corrupt-*` 备份。

没有外部网络请求、没有遥测、没有跨设备同步。索引后的旧会话正文会在当前 DSH 进程组装提示词时被送给当前模型供应商——这是“让 AI 记得”所必需的数据流；如果你不希望某个历史会话进入上下文，请在 DSH 中删除它或关闭 `autoImportSessions`。旧会话原文在导入时不会离开本机，除上述提示词组装外不会被上传。

## 与其他插件共存

详细对照见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。摘要：

| 维度 | 本插件 | 现有其他插件 |
| --- | --- | --- |
| 包名 / 配置行 | `dsh-memory-continuum` / `memory-continuum` | `dsh-plugin-butler` / `plugin-butler`；`@kagurazakayashi/dsh-delete-session` / `delete-session`；`dsh-purge-community` / `dsh-purge` |
| AI 工具名 | 全部 `continuum_*` | 原工具名不带 continuity，不冲突 |
| HTTP 路由 | `/memory-continuum/api/{state,import,memory}` | `/delete-session/delete`、`/memory-evolve/api/*`、purge 自有路由 |
| Plugins 页子标签 | `plugins.tab` → id `memory-continuum` | `plugins.tab` → id `plugin-butler` |
| CSS | 仅 `.mc-*` + 一个 `style[data-plugin-css="dsh-memory-continuum/ui.css"]` | 各自前缀（`.dshpb-*`、`.dshds-*` 等） |
| 存储 | `$DSH_HOME/memory-continuum/`（旧目录只读） | butler 走官方 pluginManager；delete-session 管自己的 pending；purge 自有目录 |

不会调用其他插件的内部 API，不注册同名的工具/路由/slot，不修改其他插件文件或 profile 清单。旧版 `dsh-memory-evolve` 若仍安装且能被旧宿主加载，两者数据/工具本身也隔离；但为免重复注入，建议只保留一个记忆注入器。

## 卸载与回退

```sh
dsh plugin --profile desktop remove dsh-memory-continuum
```

卸载后工具、路由、标签页自动移除。`$DSH_HOME/memory-continuum/` 数据目录保留，方便重装继续用；不再需要可手动删除。旧版 `dsh-memory-evolve` 目录和所有会话日志始终未被本插件改写。

## 已知边界

- **检索是本地子串 + 分词/中文 n-gram 评分**，不是向量语义检索；换个说法可能搜不到，换关键词即可。
- **上下文预算有上限**：长会话会被截断成摘要片段，完整内容用 `continuum_recall` 取。自动摘要不会替你做复杂总结。
- **脱敏非绝对保证**：只覆盖常见密钥前缀、Bearer/JWT、`password/api_key` 赋值等形态；无法识别自由文本里的所有敏感信息。重要凭据不要发进对话。
- **不跨设备同步**：没有 git/云同步，数据只在本机 `$DSH_HOME`。
- **不物理删除**：归档为默认，UI/工具不提供硬删；需要彻底清除可停插件后删除自己的数据目录。
- **默认 JSONL 会话日志**：DSH 0.4 默认 JSONL zstd；若换用 SQLite 等后端，会自动尝试 `sessionPersistence` 只读补充，非 JSONL 场景需以该服务可见会话为准。
- **插件自身不调用 LLM**：自动记忆内容来自旧数据索引与显式 `continuum_remember`，不会在后台词用模型改写你的档案。

## 开发与测试

```sh
npm test          # 30 个单测：存储、旧版导入、会话回溯、快照预算、工具、HTTP、客户端注册
npm run check     # 校验包清单、行 id、路由/客户端隔离约束
```

测试使用合成会话与临时目录，不触碰真实会话内容。完整兼容性实测记录见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。

## License

MIT。上游 `dsh-memory-evolve` 的署名与旧格式兼容说明见 [NOTICE.md](NOTICE.md)。
