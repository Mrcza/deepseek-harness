# @local/dsh-3b-health (3B健康)

DeepSeek Harness (`dsh`) 原生健康管理与 AI 分析插件，读取 DataCenter 活动健康数据目录（`~/Library/Application Support/ThreeBody/DataCenter/center.json` 的 `root/data`，当前为 `/Volumes/DataDisk/DataCenter/data`）。

## 功能概览
- **左侧栏入口**：注册 `sidebar.panellist` (`id: '3b-health'`)，显示“3B健康”。
- **健康仪表盘**：7 日运动与睡眠卡片、可交互饮食记录与精力自评打卡、44 项指标 × 30/90/365 天六图趋势（后端持久化偏好）、健康阶段总结、近 7 日训练明细。
- **健康关注侧栏**（仪表盘右侧）：**五维健康雷达**（顶部，5 条轴 × 5 档）、生理基准（出生年份/性别/身高，保存于偏好并写入留痕）、六项二次派生指标（校准 BMI、脂肪量、FFMI、FMI、去脂基础代谢、步行心率负荷差）、五维 PAS 关注度 Top 6（五种选卡规则可选）、身体类型九宫格与近 15 天渐变轨迹（缺失日线性估算）、向健康改进的目标清单。全部数值由实时快照按固定公式计算，不写死。
- **手机同步**：只读展示 DataCenter 的 iCloud 健康导出同步状态与 SQLite 主库/增量库统计；导入与摘要由 `local.datacenter.health` 每 5 分钟执行。
- **AI 健康分析**：一键生成只读脱敏分析数据包并直接跳回 DSH 会话窗口填入提示词发起分析，支持直接读取 `outputs/report.md`。
- **写入留痕**：所有写入操作均标记 `通过 dsh 3B健康插件写入`，记录于活动 `life.sqlite3` (`dsh_plugin_traces` / `health_daily_checkins`) 与插件 `runtime/` 目录的 `dsh-plugin-traces.jsonl`。

## 数据源解析

`index.js` 的 `resolveStore()` 按以下顺序解析数据目录：

1. 环境变量 `THREEBODY_DATA_ROOT`（显式覆盖，便于测试）；
2. `~/Library/Application Support/ThreeBody/DataCenter/center.json` 的 `root/data`（当前活动库）；
3. 旧目录 `~/Documents/生活助手codex/data/private`（仅在未出现 `.datacenter-retired` 时可用）。

已配置但不可用的数据目录（数据盘未挂载、配置损坏）会显式报错，不回退到已停写的旧目录。首次读取活动库时，插件会把旧目录里的偏好、留痕与打卡一次性迁移到活动库（旧库只读，迁移失败会在仪表盘提示）。

## 数据流

```text
本地 Webhook 收件箱 (~/Library/Application Support/ThreeBody/HealthIngest/inbox/*.json)
  + iCloud Health Data Export/*.json（兼容兜底）
  → local.datacenter.health（每 5 分钟双源扫描）→ <store>/health-exports.sqlite3
  → health_summary.generate() → <store>/health-summary.json
  → 本插件只读 → 六图 / 七日卡 / 阶段总结 / AI 分析包
```

手动触发一次导入与摘要（该任务归 DataCenter 所有）：

```sh
cd /Users/brucechen/Documents/DataCenter
.venv/bin/python -B scripts/datacenter_jobs.py --config "$HOME/Library/Application Support/ThreeBody/DataCenter/center.json" health
```

## 「近 7 日」口径

所有「近 7 日」数值以快照自身的 `window`（最新资料日往前 7 个自然日）为锚点。DataCenter 的 `health_workouts.summary()` 也以该日期为 `workouts` 明细块的窗口终点；插件读取时仍按快照窗口重新归集 `workouts.recent` 作为兜底（兼容修复前生成的旧快照），侧栏「周运动时长」、仪表盘「7日运动汇总」与「训练记录 · 近 7 日」因此同口径。周运动时长取快照窗口累计 `exercise_total` 与重算后 `workouts.total_minutes` 的较大值；明细被截断（`recent` 最多 10 条）或窗口内没有训练时保留原块，不把缺失推成 0。

## 快照新鲜度

仪表盘显示 `资料截至`、`快照生成` 与数据目录；按 DataCenter 同步状态文件的 `pending`、`snapshot_pending`、`snapshot_error`，以及 `last_success` 晚于快照生成时间判断是否提示「有新导出未汇总」。最新资料日可能因导出截止时间而滞后于当天，图表只按有记录的数据点绘制，缺失不补零。

## 本地 runtime 副本

DataCenter 的本地化迁移把 `health-summary.json` 与 `health-export-sync.json` 写到插件 `runtime/` 目录。**插件只读这两个文件，绝不写回**；store 下的同名 JSON 是历史遗留副本，仅在 runtime 缺失时作为兜底。偏好（六图配置 + `profile` 生理基准）与 JSONL 留痕写入 runtime；缺失时从 store 复制一次。保存生理基准同样走 `POST /api/3b-health/preferences`，留痕摘要追加 `；生理基准：<年份>年(<年龄>岁)/<性别>/<身高>cm`。打卡与审计表仍写入活动 `life.sqlite3`。导出库统计按最近一次成功导入（`last_success`）缓存到 `runtime/dsh-health-export-stats.json`，新导入后自动重算。

## 每日侧栏推送（可选）

`scripts/focus-report.mjs` 从 `client.js` 的 `focus-engine` 区域提取关注引擎，用 `runtime/health-summary.json` 与 `runtime/dsh-health-preferences.json` 计算当日侧栏，并通过 DSH-IM 主动投递接口发送到企业微信等渠道。

```sh
node scripts/focus-report.mjs                 # 只打印消息，不发送
node scripts/focus-report.mjs --send          # 投递（需要已配置的投递目标）
```

投递参数保存在 `runtime/dsh-im-target.json`：`{"botId":"wecom_...","targetId":"..."}`，也可用 `--target=`、`--bot=`、`--base=` 或 `DSH_IM_TARGET_ID`、`DSH_WEB_BASE` 覆盖。该文本脚本用于手动补发；每日定时推送走下文的 launchd 开关。健康快照与偏好只读，发送仅在显式 `--send` 时发生。

### 图片版（JPEG）

`scripts/focus-report-image.mjs` 用同一份侧栏模型渲染一张 720px 宽（2x 输出 1440px）的 JPEG：

```sh
node scripts/focus-report-image.mjs          # 生成 runtime/focus-report-YYYY-MM-DD.jpg
node scripts/focus-report-image.mjs --send   # 投递到企业微信群机器人
```

渲染走 Playwright + 本机 Chromium（`DSH_PLAYWRIGHT_PATH`、`DSH_CHROMIUM_BIN` 可覆盖）。**DSH-IM 主动投递接口只接受文本**，图片因此直接走渠道自身的发送接口：

- **Telegram（默认）**：`runtime/dsh-delivery.json` 写 `{"channel":"telegram","botId":"telegram_...","targetId":"tgt_..."}`；脚本在发送时从 `~/.dsh/integrations/dsh-telegram` 解析 bot token 与目标 chatId，不把凭据写入插件。`mode: "document"` 用 `report-template.html`（1440×3586，保留原分辨率）；`mode: "photo"` 用 `report-template-photo.html`（1440×2512，长边在 Telegram 2560 上限内，不会被压到 1028 宽，正文更大更紧凑）。
- **企业微信群机器人**：`runtime/wecom-webhook.json` 写 `{"url":"https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."}`；图片上限 2MB，`--with-text` 追加一行摘要。
- **飞书（并行附加通道）**：`runtime/dsh-feishu-delivery.json` 写 `{"enabled":true,"chatId":"ou_..."}`（`chatId` 可用用户 open_id `ou_` 或群 `oc_`；`"as":"user"` 改用个人身份，默认 bot）。凭据由 lark-cli 自己的配置与钥匙串管理，插件不落任何 token。配置存在时，Telegram / 企业微信发送成功后**再发一次飞书**；附加通道失败只打印告警，不影响主通道。

当日数据未更新（`health-summary.json` 的 `latest_source_date` 与上海当天日期不一致）时，脚本不会发送旧数据图片，只通过同一通道发一句「请及时更新当日数据（当前数据截至 …）」的文字提醒；`--force` 可强制生成并发送。

单独补发到飞书：`node scripts/focus-report-image.mjs --send --channel=feishu`（此时飞书是主通道，失败即报错退出）。

默认保留最近 30 张（`--keep=30`），当前样张约 300KB。

### 定时方式（launchd，不经过 DSH 定时任务）

侧栏顶部的「每日图片推送」由一个时间选择器加一个开关组成，两者都调用 `POST /api/3b-health/push`（请求体 `{enabled, hour, minute}`，只传时间时保留当前开关状态）：

- **时间**：时间选择器可直接挑任意 `HH:MM`（默认 10:00），停止输入 0.6 秒后保存；开关打开时改时间会重写 plist 并重新 `bootstrap`，下一次触发即按新时间执行，不需要先关再开。
- **开启**：写入 `~/Library/LaunchAgents/local.3b-health.push.plist`，把服务 `bootstrap` 到当前用户的 GUI 域；每天在所选时间由 launchd 直接运行 `node scripts/focus-report-image.mjs --send`。
- **关闭**：`launchctl bootout` 并 `launchctl disable`，不再触发；时间仍保留，下次开启沿用。
- 状态保存在 `runtime/health-push.json`（`enabled` / `hour` / `minute`），切换写入 `enable_health_push` / `disable_health_push`，只改时间写入 `update_health_push_time` 留痕；运行日志在 `runtime/push.log`。

这条链路不经过 DSH 定时任务、不消耗模型 token，DSH 未运行时也能按时发送（只需 Mac 开机联网）。plist 里记录的是当前 Node 的绝对路径；切换 Node 版本后重新开关一次即可重写。

## 重点关注选卡规则

侧栏「重点关注」右上角的下拉框可切换五种选卡规则，选中结果保存在偏好的 `focus_rule` 字段（`dsh-health-preferences.json`），每日图片推送也按同一规则出图：

| 规则 | 说明 |
| --- | --- |
| 分域保底 + 全局补位 | 五大生理域各取 PAS 最高分，再补一张全局最高分；保证每个维度都有代表项 |
| 关注度 Top 6 | 按 PAS 降序取前 6，同源组（体重/BMI、体脂/FMI、FFMI/去脂体重）只保留一个 |
| 短板优先 | 只列未达标指标；全部达标时回退到关注度 Top 6 |
| 多样平衡 | 按 PAS 降序，每个生理域最多 2 张，同源去重 |
| 相对偏离优先 | 按「超出健康边界的百分比」降序，只列未达标指标 |

综合健康评分按**全部指标加权**计算（见下节），切换显示规则不会改变分数；「最需改进」建议文案跟随当前显示的卡片。

## 六维健康雷达

侧栏「综合健康评分」下方的雷达图把指标按 6 个维度聚合成 6 条轴，每条轴一个分数、一个档位。

| 轴 | 包含指标 | 权重和 |
| --- | --- | --- |
| 体脂体态 | 体脂率 1.0、校准 BMI 0.7、脂肪质量指数 0.5 | 2.2 |
| 肌肉储备 | 去脂指数 FFMI 0.6、去脂体重 0.5、去脂基础代谢 0.4 | 1.5 |
| 心肺适能 | 最大摄氧量 1.0、静息心率 0.7 | 1.7 |
| 日常活动 | 日均步数 0.9、周运动时长 0.7、站立时间 0.4 | 2.0 |
| 睡眠恢复 | 睡眠时长 0.9、心率变异性 0.5 | 1.4 |
| 步态平衡 | 步行速度 0.8、步行不对称性 0.4、双支撑相 0.3 | 1.5 |

| 项 | 口径 |
| --- | --- |
| 轴分 | 域内各项健康分按 `weight` 加权平均，取 0–100，越高越健康 |
| 刻度 | 5 圈同心刻度固定在 20/40/60/80/100 |
| 档位 | 优秀 ≥80、良好 ≥60、一般 ≥40、待改善 ≥20、需改善 <20 |
| 短板 | 轴下方一行列出该域未达标指标；域内全部达标时不列 |
| 对比 | 虚线为对比期轮廓，默认 15 天前，可切 30 天；取自每日归档 |

### 评分曲线（连续，非分档）

单项分数由两条连续曲线给出，不再用分档查表：

**单边指标**（有明确人群参考的，如最大摄氧量、步行速度、心率变异性）：按人群百分位经 PCHIP 单调三次插值换算。

| 百分位 | 1th | 5th | 10th | 25th | 50th | 75th | 90th | 94th | 97th+ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 分数 | 11.5 | 25 | 38 | 55 | **70** | 81 | **90** | 95 | **100** |

**双边指标**（有健康区间的，如体脂率、睡眠、步数）：按偏离区间中位的相对距离 `u` 换算。

- 区间内：`78 − 13·u³`（正中 **78**，贴边 **65**）
- 区间外：`65·e^(−0.6(u−1))`（与区间内段在 `u=1` 处值与斜率连续）

> 这套曲线的意义：**中位即 70 分，90 分才是明显领先，100 分只留给前 3%**。健康区间代表「正常」而非「优秀」，所以区间正中是 78 分而不是满分。

**三态与缺失**：近 7 日无记录但 30 日窗口内有实测的指标，沿用最近一次实测（`focusResolveValue` 的 `fallback`），该轴以半透明绘制并标注沿用日期；整窗无记录的域置灰、不连线、不计入平均，并在图下汇总说明。**缺失不补 0**。

**综合评分与雷达图的关系**：综合评分对**全部指标**加权，雷达五轴是同一批指标的**分域展开**（先域内加权、再对五个域取数）。两者口径不同，数值接近但不保证相等，侧栏的 `!` 气泡写明了这一点。综合评分同样使用 0–100 全量刻度，并在数字旁显示所属档位。

> 2026-11 起综合评分从 `100 − 35 × PAS / 100`（实际值域 65–100）改为 `100 − PAS` 全量刻度。同一份数据在旧口径下为 86 分，新口径下为 76 分；这是刻度统一，不是健康状态变化。


## 回滚六维雷达与评分口径

本次改动落在插件目录，涉及 `index.js`（新增 `radar_history` 字段与 `/api/3b-health/radar/history` 路由）、`client.js`、两份日报与测试；不修改 DataCenter 数据。

**只回滚评分口径**（保留雷达）：把 `client.js` 里的 `SCORING_VERSION` 从 `'v2'` 改回 `'legacy'`，旧的 PAS 四段式评分立即恢复。

**整体回滚**：

**已跟踪文件**（`README.md`、`client.js`、`scripts/focus-report-image.mjs`、两个 `report-template*.html`）：

```sh
cd /Users/brucechen/Desktop/deepseek-harness
git checkout -- .plugin-dev/dsh-3b-health/
```

**未跟踪的测试目录**：

```sh
rm -rf .plugin-dev/dsh-3b-health/tests/
```

回滚后刷新 DSH 页面即可，无需重启服务。

注意 `scripts/lib/focus-model.mjs` 被根 `.gitignore` 的 `lib/` 规则忽略、**从未入库**，`git checkout` 不会还原它。它新增的两处改动对回滚都是无害的：`loadFocusModel` 的第二个参数可选（旧调用 `loadFocusModel(pluginRoot)` 照常工作），「五维雷达」段落带 `model.radar` 存在性守卫——引擎回滚后 `radar` 为 `undefined`，该段自动跳过，文字日报不会出现空行或 `undefined`。已实测验证。

## 性能

仪表盘请求只读 `health-export-sync.json`（约 4KB）、`health-summary.json` 与插件自有小表，不再扫描 2.69GB 的 `life.sqlite3.health_events`。导入统计来自 `files`/`workouts` 与 `imports` 小表（ZIP 事件总数取 `imports.added` 累计）；导出库统计按导入修订持久化缓存，新导入前不再打开 129MB 的导出库。打开面板的首屏数据通常在 300ms 内返回，重复打开直接使用 120 秒内存缓存并后台校验；窗口切回前台（距上次拉取满 60 秒）或保持前台显示每 5 分钟自动静默刷新快照，新鲜度校验同时检查本地 `inbox/` 与 iCloud 两个目录。

## 界面与主题

- 视觉语言为归藏杂志风：`client.js` 末尾的「杂志风皮肤」集中定义纸色、墨色、锚点色与衬线字族（墨水经典 / 午夜墨两套），其余控件仍复用 DSH 语义令牌。
- 明暗主题跟随 DSH 的 light/dark 切换：浅色是暖纸墨字，深色是午夜墨配金色锚点；不依赖系统 `prefers-color-scheme`。九宫格区域色通过 `--3b-zone-*` 变量在深色下自动换成高亮变体。
- 六图柱状图填充使用 PANTONE 2190 C 的 sRGB 近似 `#56B7E6`（`--3b-chart-bar`），明暗主题同色。
- 页面宽 1320px：≥1100px 时仪表盘为「主列 + 368px 关注侧栏」双栏，**两列各自独立滚动**——页头与提示固定，滚轮只作用于指针所在的一列；窄屏回落单列整页滚动。顶部预留 `--dsh-frame-top-clearance`。只改展示层时，刷新页面或在「设置 → 插件」重载即可生效。

## 配套工具：Webhook 直传接收服务（已接入 DataCenter）

`ingest/` 目录提供独立的零依赖 Node.js 健康数据 Webhook 接收服务（配合 Cloudflare Tunnel + WAF Bearer Token 规则使用），承接 iPhone **HealthDataExport** 跨网直传。

- **落盘与接入**：服务将推送 JSON 原子写入本地收件箱 `~/Library/Application Support/ThreeBody/HealthIngest/inbox/`（绝不反写 iCloud 目录），由 `local.datacenter.health` 与原 iCloud 目录双源扫描导入，保持零破坏切换与一键回滚能力。
- **详细文档与运维说明**：见 [`ingest/README.md`](./ingest/README.md)。
