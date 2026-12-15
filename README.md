# Antigravity 简体中文本地化工具

本工具为 **Windows 版 Antigravity Desktop 2.40.0** 构建、校验、安装和还原简体中文补丁。构建会检查原厂 ASAR 的版本、SHA-256 和每个源码锚点的出现次数。任一检查未通过时，工具会停止操作。

## 快速开始

准备 Windows、Python 3.11 或更高版本和 [uv](https://docs.astral.sh/uv/)。建议将独立的 Node.js 加入 PATH，以便使用 V8 校验脚本并运行模拟 DOM 测试。

1. 进入项目目录，运行 `uv sync --locked` 安装依赖。
2. 双击 `查看状态.bat`，或运行 `uv run antigravity-zh status`。默认应用目录为 `%LOCALAPPDATA%\Programs\Antigravity`。
3. 安装前完全退出 Antigravity，包括系统托盘程序和语言服务器。双击 `一键安装汉化.bat`，按 Enter 选择默认目录或指定副本，核对目录后输入 `YES`。
4. 需要还原时，先退出应用，再双击 `一键还原英文.bat`。请保留 `resources\app.asar.bak` 和配套的 `app.asar.unpacked`，并先阅读下方的恢复条件。

只想生成独立候选包时，可双击 `生成离线补丁包.bat`。脚本在项目目录生成 `antigravity-2.40.0-zh-cn.asar`。若文件已存在，请先另存或通过命令行选择其他输出名。

## 命令行

所有子命令均使用 `uv run antigravity-zh` 前缀。主命令和每个子命令都支持 `-h`、`--help`。

| 命令与参数 | 用途 |
| --- | --- |
| `status [--app-dir 目录] [--interactive] [目录]` | 查看版本、主包摘要、汉化状态、备份和运行中的相关进程。 |
| `build --output 文件 [--source-asar 文件] [--unpacked-dir 目录]` | 默认优先读取当前原厂包，也可以使用经过验证的原厂备份。输出目录须已存在，输出文件须为新文件。禁止写入受保护安装目录、源文件、配对的主包和备份或源外置文件目录。 |
| `verify --asar 文件 [--unpacked-dir 目录]` | 校验结构、所有文件的 SHA-256 完整性和 JavaScript 语法。缺失 integrity 或摘要不匹配会返回非零退出码。 |
| `audit-dict [--ls-exe 文件] [--phase4-report 文件]` | 只读提取固定版本 language_server.exe 中的 Hub 和后端展示字段。可传入包含 `missing_ui` 的 Phase 4A JSON 作为额外对照。 |
| `apply [--app-dir 目录] [--interactive] [目录] [--allow-live-install]` | 校验原厂数据、备份并安装，发布后读回校验。 |
| `restore [--app-dir 目录] [--interactive] [目录] [--allow-live-install] [--force-recovery]` | 从已验证的 2.40.0 原厂备份还原。主包缺失或损坏时可显式启用灾难恢复。 |

`--app-dir` 指向包含 `resources` 的应用根目录。位置参数仅在 `--interactive` 模式下可用，与 `--app-dir` 二选一。交互模式未指定路径时会提示选择目录，查看状态无需确认。交互安装或还原需要输入大写 `YES`，确认后允许操作所选默认安装目录。非交互操作默认安装目录必须显式传入 `--allow-live-install`。两种方式都要通过进程和文件检查。进程检查按整机映像名匹配 `antigravity.exe` 和 `language_server.exe`，也会影响对副本的操作。

### 独立构建与校验

独立 ASAR 仍依赖原厂的 378 个外置文件。下面的 PowerShell 示例适用于当前主包为原厂状态的安装。两条命令都显式指定同一份外置文件目录。

```powershell
$resources = Join-Path $env:LOCALAPPDATA 'Programs\Antigravity\resources'
$source = Join-Path $resources 'app.asar'
$sidecar = Join-Path $resources 'app.asar.unpacked'
$output = Join-Path $PWD 'antigravity-2.40.0-zh-cn.asar'
uv run antigravity-zh build --source-asar $source --unpacked-dir $sidecar --output $output
if ($LASTEXITCODE -ne 0) { throw '构建失败' }
uv run antigravity-zh verify --asar $output --unpacked-dir $sidecar
```

省略 `--unpacked-dir` 时，工具按归档名加 `.unpacked` 查找目录。对 `app.asar.bak` 会使用 `app.asar.unpacked`。候选包校验成功只说明内部完整性和所列语法检查通过。发布前应以锁定原厂包独立构建两次，比对输出 SHA-256，确认 `without_integrity` 为 0，并检查以下语法级别。

- `syntax_level = v8` 表示使用 V8 的 `--check`，具体运行时见 `syntax_backend`。优先使用独立 Node.js。发布复核请确认 `Node/V8 --check`。
- `syntax_level = tree-sitter-only` 表示缺少可用的 V8 运行时，仅检查语法树。重复声明等错误可能通过，请配置独立 Node.js 后重新校验。两条路径都只提取 `js_check.HTML_SOURCES` 列出的内嵌脚本，新增内嵌脚本文件时需更新该清单。语法检查无法验证运行时行为。

## 翻译与测试边界

Hub 翻译通过沙盒 Preload 仅在顶层 `localhost` 或 `127.0.0.1` 的 HTTP(S) 页面启用。翻译器按组件标记识别常见代码和编辑器区域、终端、消息正文、CSV 网格、审批命令、下载详情、桌面确认卡的明细值及模型名称。确认卡只翻译可识别的固定标题、提示、字段标签和按钮。模型栏只处理已知状态后缀。真实日志与空态共用 `pre`，因此即使内容为 `No logs available.` 也会保留原文。

普通元素的 `title` 和 `placeholder` 可能参与翻译，`aria-label` 和 `data-tooltip` 仅在指定控件或上下文处理。组件结构变化、未标记的动态名称和远端文案仍可能造成漏翻或误译。执行审批前请核对实际目标及待发送内容。

`audit-dict` 分开列出静态显示键、模板来源、待核对的动态表达式和 V8 样本回放。`matcher_replay` 按模板声明的作用域回放，不模拟界面路由。若 V8 不可用，该项标为 `unavailable`。静态覆盖率无法反映分节点渲染、受保护区域或全部读屏名称。

常规 CI 使用 Node.js 和 `uv run pytest -v`，直接编译词库运行模拟 DOM、规则去重及目录描述摘要检查。存在本地缓存时还会读取插件和内置说明逐条复核。发布前应在有合法原厂归档、外置文件及语言服务器的环境中复跑全套测试并检查跳过项。

## 安装与恢复条件

- 工具通过操作系统文件锁串行化安装和还原。进程退出会释放锁。若提示锁正被占用，请等待另一操作结束。遗留空锁文件可自动复用，请勿删除正在使用的锁。
- 安装采用同卷暂存和原子替换。发布后读回失败时，工具会在持锁期间检查进程、文件身份和内容。能确认本次发布且文件未被再次修改时，尝试恢复发布前的归档并复核摘要。即使回滚成功，安装也会报告失败。
- 常规还原要求原厂备份及外置文件完整。当前主包须为本版原厂或受支持的汉化构建。仅含汉化标记的未知归档无法直接还原。较早构建的补丁可能需要使用对应的工具版本先还原。
- 默认安装目录的主包缺失或主包损坏时，完全退出应用后可运行 `uv run antigravity-zh restore --interactive --force-recovery`。可读取的损坏件会另存为 `app.asar.corrupt.<摘要前12位>`。无读取权限时先恢复文件访问。此开关仍拒绝可识别的其他版本和完整的未知同版归档。普通副本缺失主包时可直接从已验证的备份恢复。
- 官方更新可能覆盖汉化。若主包已是锁定的 2.40.0 原厂包，且外置文件通过校验，`apply` 会把版本可识别、内部完整性通过的其他版本备份另存为 `app.asar.bak.<版本>.<摘要前12位>`，再创建本版备份。损坏、版本不明或同版摘要不符的备份会阻止安装。遇到未知新版本请停止使用本版补丁。

## 合规与免责声明

这是非官方开源项目，与 Google 或 Antigravity 无隶属关系。MIT 许可仅适用于本仓库自研脚本与简体中文词典。本仓库及其 GitHub Release 不包含、不分发任何 Google 原厂二进制、ASAR 归档或重打包文件。用户需自行从合法安装来源获取 Antigravity。使用前请自行了解适用条款和风险。

- [Google 服务条款](https://policies.google.com/terms)
- [Antigravity 附加服务条款](https://antigravity.google/terms)

本项目按原样提供，不对软件更新、数据丢失或使用结果作任何保证。使用者应自行备份并确认其使用方式符合适用条款。
