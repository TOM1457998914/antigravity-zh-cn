import hashlib
import json
from pathlib import Path

import pytest

from antigravity_zh_cn.hub_corpus import DICT_DIR, load_dictionaries
from antigravity_zh_cn.js_check import find_runtime, run_node
from antigravity_zh_cn.main_patches import MENU_DESCRIPTION_HASHES, PRELOAD_PATH, compile_preload, make_replacements


# 2.42.0 command inventory, including the two conditional frontend entries.
SLASH_COMMANDS = (
    ('goal', 'Run until the specified goal is completely finished.',
     '持续执行，直到指定目标全部完成。'),
    ('compact', 'Compact the conversation now (summarize history to free up the context window).',
     '立即压缩对话，概括历史记录以释放上下文空间。'),
    ('schedule', 'Run an instruction on a recurring schedule or as a one-time timer.',
     '按周期执行指令，或设置一次性定时任务。'),
    ('browser', 'Invoke a browser agent for web tasks.',
     '调用浏览器智能体处理网页任务。'),
    ('computer', 'Invoke a computer-use agent to operate apps on this Mac.',
     '调用计算机操作智能体，在这台 Mac 上操作应用。'),
    ('browser-vision', '[Teamfood] Invoke a browser with computer-use tools only with experimental model.',
     '[Teamfood] 仅使用计算机操作工具和实验性模型调用浏览器。'),
    ('plan', 'Plan carefully before executing a task.',
     '执行任务前先仔细制定计划。'),
    ('grill-me', 'Interview me to align on a plan.',
     '向我逐项提问，直到我们就计划达成一致。'),
    ('teamwork', 'Invoke a team of agents to autonomously tackle large projects.',
     '调用一组智能体，自主协作完成大型项目。'),
    ('learn', 'Reflect on recent successes or corrections to capture reusable skills or rules.',
     '回顾近期的成功经验或纠正意见，提炼可复用的技能或规则。'),
    ('boost', 'Invoke the Boost multi-agent orchestrator for complex tasks.',
     '调用 Boost 多智能体协调器处理复杂任务。'),
    ('feedback', 'Send feedback or report a problem.',
     '发送反馈或报告问题。'),
    ('btw', 'Ask a quick question without interrupting the main conversation.',
     '在不中断主对话的情况下快速提问。'),
)


def test_v242_fixed_copy():
    exact, _ = load_dictionaries()
    for source, expected in {
        'Review hooks before enabling': '启用前审核钩子',
        'Creating worktree': '正在创建工作树',
        'Permissions & domains': '权限和域名',
        'Create workspace': '创建工作区', 'Recents': '最近使用', 'Updating...': '正在更新…',
        'Remote Control settings': '远程控制设置',
    }.items():
        assert exact[source] == expected
    assert {'Import', 'Gerrit', 'Tab ↹', 'Bearer', 'OAuth', 'MCP'}.isdisjoint(exact)


def test_slash_command_dictionary():
    exact, _ = load_dictionaries()
    assert len({name for name, _, _ in SLASH_COMMANDS}) == 13
    assert len(MENU_DESCRIPTION_HASHES) == 13 + 18
    assert {'deepagent', 'review-agent'}.isdisjoint(MENU_DESCRIPTION_HASHES)
    for name, source, expected in SLASH_COMMANDS:
        assert MENU_DESCRIPTION_HASHES[name] == hashlib.sha256(source.encode()).hexdigest()[:16]
        assert exact.get(source) == expected, name


def test_factory_bundles_compiled_preload(real_archive):
    changes, additions = make_replacements(real_archive.read_bytes())
    compiled = additions[PRELOAD_PATH]
    assert compiled == compile_preload().encode()
    assert compiled in changes['dist/preload.js']
    assert b'module.exports.installZhCnPreload(window, {' in changes['dist/preload.js']
    assert b"invoke('notification:send', localizeHubNotification(options))" in changes['dist/preload.js']
    assert b'return module.exports.localizeHubNotification;' in changes['dist/preload.js']


def test_all_marketplace_suggestions_replay():
    entries = json.loads((DICT_DIR / 'marketplace_suggestions.json').read_bytes())
    assert {entry['id'] for entry in entries} == {f'EXA-{i:04}' for i in range(14, 378)}
    assert sum('<EMAIL>' in entry['en'] for entry in entries) == 2
    assert len({(entry['marketplace'], entry['plugin'], entry['en']) for entry in entries}) == 364
    runtime = find_runtime()
    assert runtime is not None, 'Node is required for the offline marketplace replay'
    script = compile_preload() + r'''
const assert = require('node:assert/strict');
const address = 'sample+qa' + '@' + 'example.invalid';
for (const { id, marketplace, plugin, en, zh } of bundled.marketplace) {
    const label = en.replace('<EMAIL>', address);
    assert.equal(marketPromptLabel(marketPrompts.get(marketplace + '/' + plugin), label),
                 zh.replace('<EMAIL>', address), id);
    assert.equal(marketPromptLabel([], label), label, id);
}
'''
    result = run_node(runtime, ['-'], input=script.encode(), timeout=8)
    assert result.returncode == 0, result.stderr.decode(errors='replace')


@pytest.fixture(scope='module')
def compiled_preload(tmp_path_factory):
    directory = tmp_path_factory.mktemp('hub-asar-entry') / 'dist'
    directory.mkdir()
    entry = directory / 'zh_cn_preload.js'
    entry.write_bytes(compile_preload().encode())
    return entry


@pytest.mark.parametrize('scenario', (
    'slashCommands', 'mentionMenu', 'fileBreadcrumbs', 'marketplace', 'batchThreeTemplates',
    'factoryDataSlots', 'factoryControls', 'coreCopy', 'coreTemplates', 'notifications',
    'controls', 'isolation', 'hydration', 'mixedSlots', 'nameSlots', 'splitSlots', 'phase5Settings',
    'phase5QuotaAndDanger', 'phase5Catalog', 'phase6Replay', 'phase6Slots', 'v239Delta', 'v240Delta', 'v241Delta', 'v242Delta',
    'permissionLabels', 'confirmationData', 'csvAndNames', 'approvalScope', 'budgetAndBilling',
    'desktopCopy', 'automationAndBrowser', 'accessibleSlots', 'cacheResume', 'templates', 'indexOrder', 'performance',
    'auditSplitNodes', 'auditAttributes', 'bilingualI18n',
))
def test_compiled_dom_engine_v8(scenario, compiled_preload):
    runtime = find_runtime()
    if runtime is None:
        pytest.skip('No V8 CLI runtime')
    harness = Path(__file__).with_name('hub_dom_harness.cjs')
    data = None
    if scenario == 'templates':
        data = json.dumps(load_dictionaries()[1]).encode()
    elif scenario == 'auditAttributes':
        data = (DICT_DIR / 'hub_attributes.json').read_bytes()
        entries = json.loads(data)
        assert len({entry['id'] for entry in entries}) == len(entries) == 395
        assert sum(entry['attr'] == 'aria-label' and 'en' in entry for entry in entries) == 298
        assert sum(entry['attr'] == 'aria-label' and 'pattern' in entry for entry in entries) == 87
        assert sum(entry['attr'] == 'alt' for entry in entries) == 9
        assert sum(entry['attr'] == 'title' for entry in entries) == 1
    elif scenario == 'slashCommands':
        # Replay the current skill copy too. Older versions of automation
        # and swarm have separate entries in the same dictionary.
        exact, _ = load_dictionaries()
        rows = list(SLASH_COMMANDS)
        for name, fragment in (
            ('theme', 'Create, customize, and package UI theme plugins'),
            ('antigravity-guide', 'Guide and live docs workflow for Google Antigravity'),
            ('automation', 'Interactive guide to design, create, verify, and troubleshoot'),
            ('plugin', 'How to manage and create plugins — namespaced bundles'),
            ('swarm', "a second pair of eyes should check the first pair's work."),
        ):
            source, = (text for text in exact if fragment in text)
            rows.append((name, source, exact[source]))
        data = json.dumps(rows).encode()
    result = run_node(runtime, [str(harness), str(compiled_preload), scenario], input=data, timeout=8)
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')
    if result.stdout:
        print(result.stdout.decode().strip())
