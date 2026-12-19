"""antigravity-zh command line."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
import subprocess
import sys

from . import installer as ops
from .hub_corpus import DEFAULT_LS_EXE, audit


def _interactive_target(command, supplied_dir):
    try:
        if supplied_dir is None:
            print(f'默认安装目录：{ops.DEFAULT_APP_DIR}')
            supplied_dir = input('按 Enter 使用默认目录，或输入/拖入包含 resources 的副本目录：')
        path = supplied_dir.strip().strip('"').strip()
        app_dir = Path(path) if path else ops.DEFAULT_APP_DIR
        print(f'本次操作目录：{app_dir}')
        if command == 'status':
            return app_dir

        print('请先完全退出 Antigravity 窗口和右下角托盘图标（右键退出），并结束仍在运行的 language_server.exe。')
        print('使用非官方补丁涉及服务条款风险，请先阅读 README 中链接的服务条款。')
        print('官方更新可能覆盖汉化或使旧版备份失效。')
        if input('继续操作请输入 YES：') == 'YES':
            return app_dir
    except (EOFError, KeyboardInterrupt):
        print()
    print('操作已取消。')
    return None


def main(argv=None):
    parser = argparse.ArgumentParser(description='Antigravity 2.42.0 简体中文离线补丁')
    commands = parser.add_subparsers(dest='command', required=True)
    for name, help_text in [('status', '查看安装与备份状态'), ('apply', '安装汉化'), ('restore', '从原厂备份还原')]:
        sub = commands.add_parser(name, help=help_text, allow_abbrev=False)
        sub.add_argument('--app-dir', metavar='目录')
        sub.add_argument('--interactive', action='store_true', help='交互选择目录并确认操作')
        sub.add_argument('directory', nargs='?', metavar='目录', help='交互模式的目标目录，也可使用 --app-dir')
        if name in ('apply', 'restore'):
            sub.add_argument('--allow-live-install', action='store_true', help='显式允许操作默认安装目录（须完全退出应用）')
        if name == 'restore':
            sub.add_argument('--force-recovery', action='store_true', help='仅在主包缺失或损坏时从已验证的原厂备份恢复，保留损坏件')
    sub = commands.add_parser('audit-dict', help='只读审计 2.42.0 Hub 词典覆盖率')
    sub.add_argument('--ls-exe', type=Path, default=DEFAULT_LS_EXE)
    sub.add_argument('--phase4-report', type=Path, help='附加审计 Phase 4A 缺项清单，可选')
    sub = commands.add_parser('build', help='生成经过验证的候选包')
    sub.add_argument('--output', type=Path, required=True)
    sub.add_argument('--source-asar', type=Path)
    sub.add_argument('--unpacked-dir', type=Path)
    sub = commands.add_parser('verify', help='检查 ASAR 结构、完整性与 JS 语法')
    sub.add_argument('--asar', type=Path, required=True)
    sub.add_argument('--unpacked-dir', type=Path)
    options = parser.parse_args(argv)
    if options.command in ('status', 'apply', 'restore'):
        if options.directory is not None and not options.interactive:
            parser.error('位置目录参数需要 --interactive，请使用 --app-dir 指定目录。')
        if options.directory is not None and options.app_dir is not None:
            parser.error('请只使用一种目录参数。')
        if options.interactive:
            supplied_dir = options.app_dir if options.app_dir is not None else options.directory
            app_dir = _interactive_target(options.command, supplied_dir)
            if app_dir is None:
                return 1
        else:
            app_dir = Path(options.app_dir) if options.app_dir is not None else ops.DEFAULT_APP_DIR
    try:
        match options.command:
            case 'status':
                result = asdict(ops.status(app_dir))
            case 'build':
                result = {'sha256': ops.build(options.output, options.source_asar, options.unpacked_dir)}
            case 'apply':
                result = {'sha256': ops.apply(
                    app_dir, allow_live_install=options.interactive or options.allow_live_install,
                )}
            case 'restore':
                result = {'sha256': ops.restore(
                    app_dir, allow_live_install=options.interactive or options.allow_live_install,
                    force_recovery=options.force_recovery,
                )}
            case 'audit-dict':
                result = audit(options.ls_exe, phase4_report=options.phase4_report)
            case 'verify':
                result = ops.verify(options.asar, options.unpacked_dir)
    except (OSError, ValueError, ops.InstallerError, subprocess.SubprocessError) as exc:
        print(f'操作失败：{exc}', file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0
