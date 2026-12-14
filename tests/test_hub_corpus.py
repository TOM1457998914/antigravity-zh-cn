from collections import Counter
import json
from pathlib import Path
import re

import pytest

from antigravity_zh_cn.cli import main
from antigravity_zh_cn.hub_corpus import (
    DEFAULT_LS_EXE, DANGEROUS, MODELS, _unique_json, audit, extract_corpus, is_css_text, is_ui_text, load_dictionaries,
)


PROTECTED_MARKERS = ('⚠️', '✓', '•', 'Mermaid', 'LaTeX', 'Google AI Studio', 'Google Workspace')
TECHNICAL_TERMS = re.compile(
    r"\b(?:Antigravity|MCP|SSH|WSL|CLI|SDK|API|URL|JSON|HTML|PDF|Git|Worktree|Token)\b"
)
MACHINE_TRANSLATION_DEBRIS = re.compile(
    r'踩脚|分剂|子剂|筑巢|美人鱼|四舍|物项|第1类|开发商产品|工作室密钥|等号\(|亚试剂|子试剂|校对[：:]Portnoy|⁇'
)


def assert_clean_copy(source, translation):
    assert not is_css_text(source), source
    assert not is_css_text(translation), (source, translation)
    assert not MACHINE_TRANSLATION_DEBRIS.search(translation), (source, translation)
    for marker in PROTECTED_MARKERS:
        assert translation.count(marker) >= source.count(marker), (source, marker)
    for term in TECHNICAL_TERMS.findall(source):
        assert term in translation, (source, term)


def test_dictionary_static_quality():
    exact, templates = load_dictionaries()
    assert len(exact) >= 3100
    assert len(templates) >= 350
    assert len(templates) == len({rule['source'] for rule in templates})
    assert len(templates) == len({rule['pattern'] for rule in templates})
    folded = {}
    for source, translation in exact.items():
        assert isinstance(source, str) and source and source.strip() == source
        assert isinstance(translation, str) and translation and translation.strip() == translation
        assert source.casefold() not in DANGEROUS
        assert not MODELS.fullmatch(source) or source in {
            'Gemini API Key', 'Gemini Models', 'Claude and GPT models',
            'Gemini API key status is unavailable.', 'Gemini limits', 'Gemini quota reset',
            'Gemini quota restored to 100%!', 'Gemini quota restored to 100%! Your banked reset was applied.',
        }
        assert len(source) > 1
        assert folded.setdefault(source.lower(), translation) == translation
        for pattern in (r'\{\d+\}', r'\$\d+'):
            assert Counter(re.findall(pattern, source)) == Counter(re.findall(pattern, translation))
        assert_clean_copy(source, translation)
    for rule in templates:
        source, pattern, replacement, sample = (rule[field] for field in ('source', 'pattern', 'replacement', 'sample'))
        assert replacement.strip() and source.strip() and sample.strip()
        assert_clean_copy(source, replacement)
        assert not is_css_text(sample), rule
        assert not is_css_text(pattern.removeprefix('^').removesuffix('$')), rule
        assert pattern.startswith('^') and pattern.endswith('$')
        assert not re.search(r'(?<!\\)\.[*+]', pattern), rule
        compiled = re.compile(pattern)
        match = compiled.fullmatch(sample)
        assert match, rule
        formats = rule.get('captures', {})
        if formats:
            assert re.search(r'[\u4e00-\u9fff]', rule['expected']), rule
        assert rule.get('scope') in (None, 'project-danger', 'mcp-config', 'artifact-download',
                                     'mcp-app-pane', 'running-row', 'automation-model')
        for group, fmt in formats.items():
            assert f'${group}' in replacement
            if isinstance(fmt, dict):
                assert match.group(int(group)) in fmt or fmt.get('*') == 'preserve'
                assert all(value == 'preserve' or value.strip() == 'IDE' or re.search(r'[\u4e00-\u9fff]', value)
                           or value.strip() in {'URL', 'ID'} for value in fmt.values()), rule
            else:
                assert fmt in {'duration', 'detail', 'conversations', 'quota-windows'}, rule
        placeholders = sorted(map(int, re.findall(r'\{(\d+)\}', source)))
        captures = [int(group) for group in re.findall(r'\$(\d+)', replacement)]
        assert placeholders == list(range(compiled.groups))
        assert sorted(captures + rule.get('grammar_only', [])) == list(range(1, compiled.groups + 1))
        assert [match.group(i) for i in captures] == [part for i, part in enumerate(match.groups(), 1) if i in captures]


# The first thirteen cases are the Phase 4B dictionary entries themselves.
@pytest.mark.parametrize('classes', (
    'basis-full text-sm text-muted-foreground leading-snug break-words',
    'bg-amber-500/15 text-amber-600 dark:text-amber-400',
    'flex flex-col gap-1.5 w-full max-w-[420px] px-1 sm:px-2 min-w-0',
    'font-medium text-foreground text-sm break-words flex-1 min-w-0',
    'font-semibold text-foreground text-sm sm:text-base leading-snug break-words',
    'text-amber-700 dark:text-amber-500', 'text-green-600 dark:text-green-500',
    'text-orange-600 dark:text-orange-500', 'text-red-600 dark:text-red-500',
    'text-sm text-muted-foreground leading-relaxed break-words', 'text-teal-700 dark:text-teal-500',
    'w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 shrink-0',
    'w-6 h-6 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 shrink-0',
    'text-amber-700 dark:text-green-500', 'flex items-center justify-center', 'flex',
    'grid gap-4 md:grid-cols-2', 'bg-background', 'shrink-0', 'text-sm', '-mt-1 !w-full',
    '[&>button]:hover:text-red-600', 'data-[state=open]:opacity-100',
    'display: flex; align-items: center;', 'color: #fff', 'color: var(--brand)',
    'Unexpected class items-center in this value',
))
def test_css_cannot_enter_ui_corpus(classes):
    assert is_css_text(classes)
    assert not is_ui_text(classes)


@pytest.mark.parametrize('text', ('Flex layout', 'Width: Auto', 'Switch to dark mode', 'Open a text-only preview',
                                  '✓ Target set', '⚠️ Failed to render Mermaid diagram:'))
def test_style_filter_preserves_ui_copy(text):
    assert is_ui_text(text)


def test_scoped_fragments_and_overbroad_templates_stay_out_of_global_dictionary():
    exact, templates = load_dictionaries()
    fragments = {'tokens (', 'within it.', 'This will permanently delete', 'already exists.', '” already exists.',
                 'No hosts in', 'yet. Type one above.', 'A personal skill named',
                 'already exists. Replace it with the selected folder?',
                 '— specify at least one user, team, component, or resource (joined with'}
    assert fragments.isdisjoint(exact)
    assert {'Open {0}', 'Connect {0}'}.isdisjoint(rule['source'] for rule in templates)
    for name in ('Connect API', 'Open RFC', 'Open example.md', 'Connect frontend-tools'):
        assert name not in exact
        assert not any(re.fullmatch(rule['pattern'], name) for rule in templates), name


@pytest.mark.parametrize('kind', ('exact', 'templates'))
def test_dictionary_loader_rejects_css(kind, tmp_path, monkeypatch):
    from antigravity_zh_cn import hub_corpus

    monkeypatch.setattr(hub_corpus, 'DICT_DIR', tmp_path)
    exact = {'flex items-center': '误入的样式'} if kind == 'exact' else {}
    templates = [{'source': 'Test {0}', 'sample': 'Test sm:text-base', 'replacement': '测试 $1'}] if kind == 'templates' else []
    (tmp_path / 'hub_exact.json').write_text(json.dumps(exact), encoding='utf-8')
    (tmp_path / 'hub_templates.json').write_text(json.dumps(templates), encoding='utf-8')
    with pytest.raises(ValueError, match='CSS utility or declaration'):
        load_dictionaries()


def test_duplicate_keys_fail_closed():
    with pytest.raises(ValueError, match='Duplicate dictionary key'):
        json.loads('{"Cancel":"取消","Cancel":"停止"}', object_pairs_hook=_unique_json)


@pytest.mark.parametrize('value', ('id', 'true', 'Error', 'null', 'Settings.js', 'https://localhost/',
                                   r'C:\repo\Settings\Cancel.ts', 'Gemini 4 Hydrogen', 'someCamelCase', '\x00Save'))
def test_corpus_filter(value):
    assert not is_ui_text(value)


def test_rejects_non_factory_zip(tmp_path):
    bogus = tmp_path / 'language_server.exe'
    bogus.write_bytes(b'PK\x03\x04')
    with pytest.raises(ValueError, match='pinned Antigravity 2.40.0'):
        extract_corpus(bogus)


def test_factory_corpus_coverage(capsys):
    if not DEFAULT_LS_EXE.is_file():
        pytest.skip('2.40.0 local language_server.exe unavailable')
    assert main(['audit-dict', '--ls-exe', str(DEFAULT_LS_EXE)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result == audit(DEFAULT_LS_EXE)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    assert result['version'] == '2.40.0'
    assert not any(map(is_css_text, extract_corpus(DEFAULT_LS_EXE)))
    added_templates = {
        'Show {0} More', 'Version {0}', '{0} (Default)', 'Project: {0}', 'Unfold lines {0}-{1}',
        '{0} tool{1} enabled', '{0} tool{1} disabled', 'Started "{0}".', 'Failed to load page {0}: {1}',
        'Cannot add folder: "{0}" is not a valid folder location.',
        'Configure what the agent can do in local and {0} conversations.',
    }
    _, templates = load_dictionaries()
    assert added_templates <= {rule['source'] for rule in templates}
    assert added_templates.isdisjoint(result['top_unmatched_display'])
    assert result['display_candidates']['unique'] >= 2500
    assert result['display_candidates']['percent'] >= 96
    assert result['display_frequency_ge_2']['percent'] >= 98
    assert result['backend_display_candidates']['unique'] >= 50
    assert result['backend_display_candidates']['percent'] == 100
    assert result['frontend_and_backend_display']['matched'] > result['display_candidates']['matched']
    assert 'data-tooltip' in result['by_field']
    assert result['by_field']['buttonText']['percent'] == 100
    assert result['immutable_only'] > 0


def test_phase4_reference_reports_confirmed_and_candidates_separately(tmp_path, monkeypatch):
    from antigravity_zh_cn import hub_corpus

    monkeypatch.setattr(hub_corpus, 'extract_corpus', lambda path: {})
    monkeypatch.setattr(hub_corpus, 'extract_backend_corpus', lambda path: None)
    report = tmp_path / 'report.json'
    report.write_text(json.dumps({'missing_ui': [
        {'text': 'thought process', 'confidence': 'confirmed', 'occurrence_count': 2},
        {'text': 'Thought for {0}s', 'confidence': 'ui_candidate', 'occurrence_count': 1},
        {'text': 'someTechnicalIdentifier', 'confidence': 'ui_candidate', 'occurrence_count': 1},
    ]}), encoding='utf-8')
    result = audit(phase4_report=report)
    assert result['phase4_reference']['confirmed']['occurrence_percent'] == 100
    assert result['phase4_reference']['ui_candidate']['percent'] == 50
    assert result['backend_display_candidates'] is None


@pytest.mark.parametrize(('source', 'examples'), (
    ('Delete {0}', {'project': '项目', 'folder': '文件夹', 'workspace': '工作区',
                   'automation': '自动化任务', 'plugin': '插件', 'account': '账号'}),
    ('Copy {0}', {'Link': '链接', 'Path': '路径', 'URL': ' URL', 'ID': ' ID',
                 'Text': '文本', 'Code': '代码', 'Name': '名称', 'Command': '命令'}),
    ('No {0} found', {'plugins': '插件', 'projects': '项目', 'conversations': '对话',
                      'accounts': '账号', 'results': '结果', 'files': '文件', 'folders': '文件夹',
                      'matches': '匹配项', 'tools': '工具', 'models': '模型'}),
    ('{0} (Default)', {'Side Panel': '侧边面板', 'Built-in Browser': '内置浏览器',
                      'External Browser': '外部浏览器', 'New Tab': '新标签页'}),
    ('Open in {0}', {'Side Panel': '侧边面板', 'Built-in Browser': '内置浏览器',
                    'External Browser': '外部浏览器', 'New Tab': '新标签页', 'Browser': '浏览器',
                    'Editor': '编辑器', 'Terminal': '终端', 'IDE': ' IDE '}),
    ('{0} {1} subagents', {'running': '运行中的', 'completed': '已完成的', 'failed': '运行失败的',
                           'pending': '等待中的', 'active': '活跃的', 'inactive': '不活跃的'}),
    ('Waiting for approval to {0}{1}', {'read': '读取', 'write': '写入', 'run': '运行',
                                        'run (unsandboxed)': '在沙盒外运行', 'use': '使用',
                                        'download from': '下载', 'grant administrator access for': '授予管理员权限',
                                        'access': '访问'}),
    *((f'{{0}} {suffix}', {'Pull': '拉取', 'Push': '推送', 'Fetch': '获取', 'Merge': '合并',
                          'Rebase': '变基', 'Commit': '提交', 'Sync': '同步', 'Checkout': '签出',
                          'Stage': '暂存', 'Unstage': '取消暂存', 'Revert': '还原', 'Clone': '克隆'})
      for suffix in ('Failed', 'failed')),
))
def test_enumerations_do_not_pass_english_labels_through(source, examples):
    exact, templates = load_dictionaries()
    rule = next(t for t in templates if t['source'] == source)
    group = '2' if 'subagents' in source else '1'
    if source == 'Delete {0}':
        examples = examples | {key.title(): val for key, val in examples.items()}
    assert rule['captures'][group] == examples
    for key, value in examples.items():
        rendered = (source.format(3, key) if 'subagents' in source else
                    source.format(key, ': Example.txt') if 'approval' in source else source.format(key))
        match = re.fullmatch(rule['pattern'], rendered)
        assert match
        def substitute(ref):
            index = int(ref[1])
            if ref[1] == group:
                return value
            return '：Example.txt' if 'approval' in source else match[index]
        result = re.sub(r'\$(\d+)', substitute, rule['replacement'])
        assert exact.get(rendered, result) == result
        assert result not in ('删除 project', '复制 Link', '找不到 plugins', 'External Browser（默认）')
        assert re.search(r'[\u4e00-\u9fff]', result)


@pytest.mark.parametrize(('market', 'entry_count'), [('official', 28), ('partners', 99)])
def test_local_marketplace_descriptions_are_covered(market, entry_count):
    base = Path.home() / '.gemini' / 'antigravity' / 'cache' / 'marketplaces'
    path = base / f'antigravity-plugins-{market}' / 'marketplace.json'
    if not path.is_file():
        pytest.skip('Local Antigravity marketplace cache unavailable')
    exact, _ = load_dictionaries()
    plugins = json.loads(path.read_text(encoding='utf-8'))['plugins']
    assert len(plugins) >= entry_count
    for plugin in plugins:
        source = plugin['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), plugin['name']


def test_local_builtin_descriptions_are_covered():
    base = Path.home() / '.gemini' / 'antigravity' / 'builtin'
    if not base.is_dir():
        pytest.skip('Local Antigravity built-in resources unavailable')
    exact, _ = load_dictionaries()
    skills = list(base.glob('skills/*/SKILL.md'))
    assert len(skills) >= 17
    for skill in skills:
        header = skill.read_text(encoding='utf-8').split('---', 2)[1]
        description = re.search(r'^description: (.*)\n((?: +[^\n]*\n)*)', header, re.MULTILINE)
        assert description, skill
        # The pinned resources use plain scalars or folded scalars with strip chomping.
        source = (' '.join(line.strip() for line in description[2].splitlines())
                  if description[1] == '>-' else description[1])
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), skill
    plugins = list(base.glob('plugins/*/plugin.json'))
    assert plugins
    for plugin in plugins:
        source = json.loads(plugin.read_text(encoding='utf-8'))['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), plugin
    sidecars = list(base.glob('plugins/**/sidecars/*/sidecar.json'))
    for sidecar in sidecars:
        source = json.loads(sidecar.read_text(encoding='utf-8'))['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), sidecar
