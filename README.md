# Antigravity 简体中文本地化工具

本项目为 **Antigravity Desktop 2.39.0（Windows）** 提供本地简体中文补丁构建、校验、安装与还原工具。补丁只针对固定版本的原厂文件锚点；其他版本会因完整性或锚点校验不匹配而拒绝构建或安装。

## 特性

- 主进程本地化采用逐字精确源码锚点，并检查原厂 ASAR 的 SHA-256 与每个锚点的命中数。
- Hub 前端翻译在受限的 localhost/127.0.0.1 页面中运行，通过现有沙盒 Preload 加载；词库包含 3,701 条精确词条和 436 条带格式校验的模板。
- 安装前检查 JavaScript 语法和 ASAR 文件完整性；可用 V8 运行时进行语法预检，缺少运行时时使用 Tree-sitter 静态解析。
- 安装采用同卷暂存、原子发布、备份和发布后校验；可通过一键脚本或 `restore` 从原厂备份还原英文。
- 编辑器、终端、代码、用户消息正文、路径、Git 分支、模型名称和 HTTP 协议字面量受到隔离保护。仅对经过限定的交互控件属性（包括关闭、折行、编辑模型等控件的 `aria-label`）进行翻译，用户内容与代码属性不会作为翻译目标。

## 快速开始

前置条件：Windows、Python 3.11 或更高版本，以及 [`uv`](https://docs.astral.sh/uv/)。

1. 克隆仓库或下载 ZIP，并进入项目目录。
2. 安装项目与测试依赖：

   ```powershell
   uv sync
   ```

3. 完全退出 Antigravity，包括系统托盘中的程序。
4. 双击 `一键安装汉化.bat`，按 Enter 使用默认安装目录；仔细阅读提示后输入 `YES` 确认。

需要还原时，双击 `一键还原英文.bat`，按 Enter 并输入 `YES`。还原使用安装时保留的原厂备份；若应用已经更新且备份版本不匹配，工具会拒绝还原旧版本。

## 命令行

在项目目录中运行 `uv run antigravity-zh <命令>`：

| 命令 | 用途 |
| --- | --- |
| `status` | 查看目标目录中的版本、归档和备份状态；可用 `--app-dir <目录>` 指定副本。 |
| `build --output <文件>` | 从固定版本原厂文件构建并校验候选补丁包；可用 `--source-asar` 指定归档。 |
| `verify --asar <文件>` | 检查 ASAR 结构、完整性及其中 JavaScript 语法；需要时用 `--unpacked-dir` 指定 sidecar。 |
| `audit-dict` | 只读检查 Hub 词典对 2.39.0 Hub 文案的覆盖情况。 |
| `apply [--app-dir <目录>]` | 备份并原子安装汉化；操作默认安装目录需显式确认。 |
| `restore [--app-dir <目录>]` | 从有效原厂备份原子还原英文；操作默认安装目录需显式确认。 |

查看完整参数可运行 `uv run antigravity-zh --help` 或 `uv run antigravity-zh <命令> --help`。`--app-dir` 指向包含 `resources` 子目录的应用根目录。测试副本可用于构建、校验、安装与还原流程；直接操作默认安装目录前必须完全退出应用及其相关进程。

## 架构与安全设计

- `patch_rules.py` 与 `main_patches.py` 对固定原厂版本执行精确锚点替换，并校验 SHA-256 与匹配数量。
- `asar.py` 使用 Python 标准库读取和写入 ASAR 结构、验证归档完整性；不会把原厂归档纳入本仓库。
- Hub 翻译引擎通过沙盒 Preload 仅在顶层 localhost 或 127.0.0.1 HTTP(S) 页面启用。翻译范围限定为 UI 文本与经过筛选的交互控件属性；代码、用户输入和消息内容保持隔离。
- 安装器通过同卷临时文件、同步写入、原子替换和读回校验管理备份与补丁。默认安装目录受写保护，用户需主动确认后才可安装或还原。
- JavaScript 校验优先使用可用的 V8 命令行运行时；没有运行时时通过 Tree-sitter 检查语法树。测试使用临时文件、模拟 DOM 和隔离目录，不需要启动 Antigravity GUI。

## 常见问题

### 为什么官方自动更新后又变回英文？

官方更新可能替换已修改的文件，也可能改变受支持版本的校验值和源码锚点。本工具不会自动修改新版本；请先检查 `uv run antigravity-zh status`，并等待该版本得到明确支持后再重新构建和安装。

### 如何检查版本与安装状态？

运行 `uv run antigravity-zh status`，或双击 `查看状态.bat`。检查输出中的原厂归档状态、版本及备份状态。也可使用 `uv run antigravity-zh verify --asar <文件>` 检查指定归档。

## 合规与免责声明

这是非官方开源项目，与 Google 或 Antigravity 无隶属关系。MIT 许可仅适用于本仓库自研脚本与简体中文词典。本仓库及其 GitHub Release 不包含、不分发任何 Google 原厂二进制、ASAR 归档或重打包文件；用户需自行从合法安装来源获取 Antigravity。使用前请自行了解适用条款和风险：

- [Google 服务条款](https://policies.google.com/terms)
- [Antigravity 附加服务条款](https://antigravity.google/terms)

本项目按原样提供，不对软件更新、数据丢失或使用结果作任何保证。使用者应自行备份并确认其使用方式符合适用条款。
