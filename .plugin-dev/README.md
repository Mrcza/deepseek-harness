# `.plugin-dev` — 插件已迁出

本目录原先存放本地开发的 DSH 插件（3B健康、磁盘监测、护眼主题）。
**这些插件已迁至独立仓库，本目录不再承载插件代码。**

## 新位置

| 插件 | 包名 | 仓库内路径 |
|---|---|---|
| 3B健康 | `@local/dsh-3b-health` | `plugins/3b-health` |
| 硬盘监测 | `@local/dsh-disk-monitor` | `plugins/disk-monitor` |
| 护眼主题 | `@local/dsh-eye-theme` | `plugins/eye-theme` |

仓库：<https://github.com/Mrcza/dsh-plugins>

## 为什么迁出

本仓库跟踪官方 upstream（`deepseek-ai/deepseek-harness`）。插件若留在这里：

- 每次 `git merge upstream/master` 都会把插件改动混进几千个上游文件里，review 和回滚都变难
- 官方若调整 `.plugin-dev/` 的约定（gitignore 规则、同名目录），插件会被波及
- 插件无法独立打 tag、独立发布

拆开后本仓库保持「上游 + 极少量本地改动」，插件在独立仓库自由演进。

## DSH 如何加载插件

profile（`~/.dsh/profiles/web/package.json`）用 `link:` 依赖指向插件仓库的本地 clone：

```json
"@local/dsh-3b-health": "link:/Users/brucechen/dsh-plugins/plugins/3b-health"
```

改插件代码后，在插件仓库 commit 即可；DSH 侧只需重载插件（「设置 → 插件」）或重启。

## 运行时数据

3B健康的数据不在插件目录内，而在 `~/.dsh-3b-health/runtime/`（可用 `DATACENTER_LOCAL_RUNTIME` 覆盖）。
这样插件可以任意移动位置，数据不受影响。

## 历史

插件源码的完整历史仍在 git 中（迁出前提交）。迁出动作见提交 `chore: 插件迁出到独立仓库 dsh-plugins`。
