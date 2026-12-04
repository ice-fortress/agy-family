# agy-family

**零隐私泄露的 Antigravity Google 家庭组透明用量看板 & 共享额度公平使用工具**

[English](./README.md) · **简体中文**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

![Antigravity 家庭组透明看板预览](https://raw.githubusercontent.com/xy-tuoren/agy-family/main/assets/dashboard-preview.png)

---

## 为什么做 `agy-family`？

Google One（AI Pro / AI Ultra）家庭组（最多 6 人：1 位家庭组管理员 + 最多 5 位家庭成员）没有提供官方的“按成员查看 Antigravity 用量”或“按成员设定共享额度上限”后台——家庭成员各自使用自己的 Google 账号（Desktop IDE + CLI 混用）共享同一池子时，经常遇到：
- 谁用了多少、谁用高耗模型（Opus / Neon）完全黑盒，缺少透明依据；
- 有人开着循环 Agent 忘了关，不知不觉把家庭组共享 AI Credits / 共享池烧穿；
- 家庭成员大多只用 **Antigravity 桌面版 IDE**，既不会折腾命令行，也不可能把 Google 密码、OAuth Token 或代码/聊天记录交出来。

`agy-family` 用一套**纯开源、零隐私、30 秒上手**的方案解决这个问题：
1. **单一纯命令行 CLI（`agy-family`）通吃桌面 IDE 与 CLI**：家庭成员在 Windows / macOS / Linux 粘贴管理员发来的一行命令即可完成接入，自动在后台同步本机 **Antigravity 桌面版 IDE + `agy` CLI** 的用量与配额，并全局注册零 Token 的 `/family` 指令，无需任何额外 IDE 扩展插件。
2. **严格隐私边界 + 实时 WAL 捕获（成员随时肉眼可查）**：客户端以只读模式解析本机 `conversations/*.db` 与实时 `.db-wal` 事务帧中的**数值统计字段**（小时时间桶、模型名、Token 计数、估算等值 API 美元），**绝不上传任何 Prompt、回复正文、文件路径或 Google 凭据**。为同步你本人的 5h/周订阅额度，客户端会在本机只读读取 Antigravity 桌面版的 Google 登录凭证（系统钥匙串 / Windows 凭据管理器，或 `~/.gemini` 兜底 Token 文件），并用 Antigravity 内置的安装版 OAuth client secret 刷新 access token 后调用 Cloud Code 额度接口——**看板收到的是额度百分比、重置时间、套餐和账号标识，Google 凭据仅用于调用 Google 服务**；随时可通过 `agy-family audit` 或 `/family audit` **一键查看最近上报原始 JSON**。
3. **百分比优先的 Google 家庭组透明看板 + `/family` 零 Token 指令 + CSV 导出**：内置 **6 人上限（1 位家庭组管理员 + 最多 5 位家庭成员）**与月度账单重置周期；以**组内使用占比（`%`）与分配配额比例（`%`，留空自动均分，也支持自定义比例或 AI Pro `1,000` / AI Ultra `25,000` 共享总池比例追踪）**为核心，折算参考金额（`$`）与可选月费分摊仅作次要展示；支持在 IDE 与 `agy` CLI 对话框直接输入 `/family`（0 Token）、展开多窗口占比与缓存命中效率、一键导出 UTF-8 CSV 报表，以及飞书 / 钉钉 / 企微 / Telegram / Discord 群通知。
4. **共享 AI Credits 总池对账（防篡改与离线巡检）**：家庭组管理员可在后台登记共享 AI Credits 余额并查看历史水位/审计流水，系统自动比对「共享池实际减少」与「家庭组同窗口上报消耗」，出现大额**未归因消耗（Unattributed）**立刻标红并列出期间离线或假在线 0 上报成员。
5. **超省配额的双部署支持（零成本或自建）**：客户端默认**增量脏桶同步（Delta Sync）** + 服务端 **D1 `batch()` / SQLite 事务批量写入** + Worker isolate 建表缓存，将 Cloudflare D1 写入量压缩 **98%+**，轻松长驻 **Cloudflare Workers + D1 永久免费层** 或 **Docker 一键自部署**。

---

## 架构一览

```text
packages/
├── core/          # 零依赖只读 SQLite+Protobuf 数值解析器、定价折算、隐私安全小时桶聚合、agyfam:// 邀请码
├── server-core/   # 共享服务端核心（API + Notion 风格明/暗中英看板 + 家庭组管理抽屉 + Webhook 告警 + 对账）
├── worker/        # Cloudflare Workers + D1 适配层（永久免费层部署）
├── server-node/   # Node.js >=22.13 内置 SQLite 服务端（零第三方运行依赖，Docker 直接运行）
└── cli/           # 纯 CLI 家庭成员 & 管理员统一命令行（join / sync / audit / status / ls / open / deploy / serve）
```

---

## 一、一个 CLI：管理家庭组与加入家庭组全集成（零外部依赖、零密码）

只需全局安装一次 `agy-family`，**成员加入**、**主号订阅余量同步**、**免密打开网页看板**和**管理员部署/发邀请/自托管**全部由这一个包独立完成（免 `git clone`、不依赖任何其他工具）：

```sh
npm i -g agy-family
```

- **🏠 管理员免费部署家庭组看板**（Cloudflare Workers + D1 永久免费层，自动创建 D1、跑迁移、默认开启 `cli-only` 隐私保护、生成 Admin Key、同步 `models.dev` 三级定价，加 `--self` 顺便把自己加为主号成员）：
  ```sh
  agy-family deploy --self --member "你的名字" --email "主号@gmail.com"
  ```
- **⚡ 绑定主号实时订阅额度**（内置 `statusLine` 官方被动采集钩子，零外部工具依赖、自动透明串联保留你原有的终端状态栏；成员即使只用桌面 IDE、从不登录 `agy` CLI，也能从系统钥匙串读取本机 Google 凭证刷新并上传自己的 5h/周额度）：
  ```sh
  agy-family master bind     # 绑定主号并自动捕获同步 5h / 周订阅余量
  ```
- **🔐 零密码打开网页看板**（一次性 60s 票据换取 7 天 `HttpOnly` 会话，主号电脑自动免密解锁「家庭组管理」后台）：
  ```sh
  agy-family open                     # 自动打开当前默认家庭组看板
  agy-family open <组名或序号>         # 管理多个家庭组时指定打开某一个
  agy-family open --joined            # 打开当前「我加入的家庭组」
  agy-family open --link              # 生成 5 分钟单次有效链接（方便手机临时看）
  ```
- **📋 一览全部家庭组与账号信息 & 多组切换**：
  ```sh
  agy-family ls                       # 一条命令列出所有管理/加入的家庭组、网址、主号与成员（对话内也可发 /family ls）
  agy-family host use <组名或序号>     # 切换当前默认管理的家庭组
  agy-family invite "成员名" --email "member@gmail.com" --quota 20   # 生成一行加入命令（可加 --group <组名>）
  npm i -g agy-family@latest && agy-family deploy                    # 一键平滑升级云端看板（保留数据与密钥）
  ```
- **👥 家庭成员加入 & 查看面板**（桌面 IDE 和 `agy` CLI 通用）：
  ```sh
  agy-family join "agyfam://join?d=..."   # 加入家庭组并开启对话级自动同步
  agy-family open                         # 零密码打开网页看板
  ```
- **🖥️ 本地 / VPS 自托管部署**（零依赖内置 SQLite）：
  ```sh
  agy-family serve --port 8787
  ```

---

## 二、家庭组管理员其他部署方式

### 方式 A：Cloudflare Workers + D1 一键网页部署（免命令行）

直接点击下方按钮，Cloudflare 会自动在你的账号里创建免费 D1 数据库、弹窗让你填写管理员密码 `AGY_FAMILY_ADMIN_KEY` 并完成上线（首次访问自动建表）：

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

如果已通过网页按钮部署，也可以用 `agy-family host link --url https://你的看板.workers.dev --admin-key adm_...` 绑定到本地 CLI，之后就能直接 `agy-family invite` 和 `agy-family deploy` 一键升级。

### 方式 B：Docker 一行脚本部署（自动拉取 GHCR 多架构镜像，免 `git clone`）

```sh
curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/docker-deploy.sh | bash
```

脚本会自动生成强随机 `AGY_FAMILY_ADMIN_KEY`、写入 `~/agy-family/.env`（`0600` 权限）、拉取官方多架构镜像 `ghcr.io/xy-tuoren/agy-family:latest`（支持 `amd64` / `arm64`）并启动，终端会直接打印看板地址与管理员密码。

也可以直接一条 `docker run` 启动：

```sh
# 生成管理员密钥并保存到密码管理器
export AGY_FAMILY_ADMIN_KEY="$(openssl rand -hex 32)"
docker run -d --name agy-family --restart unless-stopped \
  -p 8787:8787 \
  -e AGY_FAMILY_ADMIN_KEY \
  -e BOARD_TITLE="Antigravity 家庭组透明看板" \
  -v agy_family_data:/data \
  ghcr.io/xy-tuoren/agy-family:latest
```

打开看板后点右上角 **「家庭组管理」** 即可：
- 添加最多 6 位成员（1 位家庭组管理员 + 最多 5 位家庭成员），一键复制专属邀请码 `agyfam://join?d=...` 或一键拉起 IDE 链接（若开启查看密码，新邀请码会自动携带）；
- 随时行内编辑成员姓名 / 家庭组角色 / 标识色 / 个人三档上限、暂停或恢复成员、重置或吊销邀请码；
- 配置默认日/周/周期约定上限、月度重置日、时区、Credits 换算率、家庭组查看密码、离线判定时长与群 Webhook 告警；
- 定期登记家庭组共享 AI Credits 真实余额、查看历史水位与防篡改审计流水，并一键导出周期 CSV 报表。

### 本地秒级试跑（开发 / 体验）

```sh
HOST=127.0.0.1 npm run serve
# 访问 http://127.0.0.1:8787。未配置管理员密钥时，服务端会在启动时打印临时密钥。
```

---

## 三、家庭成员加入（1 行命令，IDE 与 CLI 同时生效）

### 统一 CLI + 原生 `/family` 零 Token 指令（通吃 Antigravity IDE 与 `agy` CLI）

通过 npm 安装（Windows / macOS / Linux 全平台通用，需 Node.js ≥ 22.13）：

```sh
npm i -g agy-family
agy-family join "agyfam://join?d=..."
```

或者在 macOS / Linux 上直接跑一行安装脚本（无需 `git clone`）：

```sh
curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."
```

这 1 行会自动完成：**安装轻量全局命令 `agy-family` → 绑定邀请码 → 在 Antigravity IDE 与 `agy` CLI 全局注册 `/family` 指令与 `Stop` 自动同步 Hook（每轮对话结束自动增量同步）**。

**装好后，无论在 Antigravity IDE 对话框还是 `agy` CLI 终端里都可以随时使用：**
- `/family` 或 `/family 7d` / `/family cycle` — **0 Token 消耗、毫秒级直接查看**家庭组实时用量榜与个人额度进度；
- `/family sync` — 立即手动增量同步；
- `/family audit` — 查看最近一次上报的原始 JSON（隐私审计）；
- 每轮对话结束自动后台增量同步（防抖非阻塞）；随时 `agy-family uninstall` 一键彻底清理。

---

## 四、AI Agent Skill（让 AI 一步帮你部署、邀请与排障）

仓库内置了标准 Agent Skill（[`skills/agy-family/SKILL.md`](./skills/agy-family/SKILL.md) + 完整参考手册 [`REFERENCE.md`](./skills/agy-family/REFERENCE.md)），新用户可以直接装到 Antigravity / Claude Code / Codex / Cursor，把需求丢给 AI 即可全程自动完成部署、邀请、加入和排障：

```sh
npx skills add xy-tuoren/agy-family
```

已经安装 CLI 并执行过 `agy-family join` 或 `agy-family hook on` 的用户，本机 `~/.gemini/skills/family/SKILL.md` 也会自动同步内置操作指南与 `/family` 零 Token 指令说明。

---

## 五、家庭成员隐私承诺与透明边界

| 问题 | `agy-family` 的做法 |
| :--- | :--- |
| 会读取我的代码、聊天记录或文件路径吗？ | **绝不**。仅以 `readOnly` 读取 `steps` 表中 `step_type = 15` 的数值元数据（时间、模型枚举、Token 计数），按小时桶聚合后丢弃全部会话 ID。 |
| 会碰我的 Google 账号或 OAuth Token 吗？ | **只在本机读取，凭据仅用于访问 Google 服务**。仅为同步你本人的 5h/周订阅额度，客户端会只读读取 Antigravity 已有的 Google 登录凭证（系统钥匙串 / Windows 凭据管理器，或 `~/.gemini` 兜底 Token 文件），用 Antigravity 内置的安装版 client secret 刷新 access token 后调用官方 Cloud Code 额度接口。客户端从不发起 Google 登录、不改你的凭证、不劫持代理。看板收到额度百分比、重置时间、套餐和账号标识。切到非家庭组账号时自动免计。 |
| 怎么确认没有偷偷上传别的东西？ | 100% MIT 开源，CLI 内置 `agy-family audit` / `/family audit` 功能，发出前也可用 `--dry-run` 逐字节审查。 |
| 成员如果切到自己的非家庭组账号，会被算进家庭组吗？ | **支持 SHA-256 邮箱指纹绑定 + 切其他号自动免计**。管理员添加/编辑成员时可选填其家庭组 Google 邮箱。服务端保存管理员填写的邮箱原文、用于比对的 SHA-256 指纹，以及设备同步时的 IP。看板默认对邮箱和 IP 脱敏，管理员可分别开启完整显示。客户端只读比对当前活跃账号 `SHA-256`，切其他号期间产生的增量自动写入本地排除偏移量并跳过上报（显示 `非家庭组号 · 免计`），切回家庭组号后精准续算。 |
| 客户端数据能防止恶意篡改或停用同步偷跑吗？ | **四重防线**：① 服务端强制用可信单价重算 `$`；② **高水位单调锁（`MAX()`）**确保已上报用量永不允许被改小/回退，尝试回退立刻记入防篡改审计并群告警；③ **零隐私本地里程表**监测本机对话库异常删库；④ **定时离线巡检（6h Cron）+ 共享 AI Credits 总池对账**，出现未归因掉血时同时列出「期间离线」与「假在线 0 上报」成员。 |

---

## 本地开发与测试

```sh
# 运行全部核心 / 服务端 / Cloudflare D1 适配测试
npm test
```

## License

MIT
