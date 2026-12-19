from collections import Counter
import hashlib
import json
from pathlib import Path
import re

import pytest

from antigravity_zh_cn.cli import main
from antigravity_zh_cn.hub_corpus import (
    DEFAULT_LS_EXE, DANGEROUS, MODELS, _message_probes, _official_stats, _replay, _unique_json, audit,
    extract_corpus, is_css_text, is_ui_text, load_dictionaries,
)


PROTECTED_MARKERS = ('⚠️', '✓', '•', 'Mermaid', 'LaTeX', 'Google AI Studio', 'Google Workspace')
TECHNICAL_TERMS = re.compile(
    r"\b(?:Antigravity|MCP|SSH|WSL|CLI|SDK|API|URL|JSON|HTML|PDF|Git|Token)\b"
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
        assert rule.get('scope') in (None, 'control-label', 'project-danger', 'mcp-config', 'artifact-download',
                                     'mcp-app-pane', 'running-row', 'automation-model', 'experimental', 'cron',
                                     'live-announcer', 'computer-task', 'automation-description', 'subagent-placeholder')
        for group, fmt in formats.items():
            assert f'${group}' in replacement
            if isinstance(fmt, dict):
                assert match.group(int(group)) in fmt or fmt.get('*') == 'preserve'
                assert all(value == 'preserve' or value.strip() == 'IDE' or re.search(r'[\u4e00-\u9fff]', value)
                           or value.strip() in {'URL', 'ID'} for value in fmt.values()), rule
            else:
                assert fmt in {'duration', 'detail', 'conversations', 'quota-windows', 'model',
                               'cron-date', 'cron-days', 'cron-time', 'cron-suffix'}, rule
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
    with pytest.raises(ValueError, match='pinned Antigravity 2.42.0'):
        extract_corpus(bogus)


def test_factory_corpus_coverage(capsys):
    if not DEFAULT_LS_EXE.is_file():
        pytest.skip('2.42.0 local language_server.exe unavailable')
    assert main(['audit-dict', '--ls-exe', str(DEFAULT_LS_EXE)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result == audit(DEFAULT_LS_EXE)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    assert result['version'] == '2.42.0'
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
    official = result['official_i18n']
    assert official['unsupported_icu'] == 0
    assert official['unsupported_plural_ids'] == []
    assert official['official_same_as_en'] == 245
    assert official['baseline_fallback']['total'] == 209
    assert official['context_only']['total'] == 28
    assert official['english_fallback']['matched'] >= 5800
    assert result['matcher_replay']['failures'] == []
    assert official['plural_branches'] == 333
    assert official['total_messages'] == 7311
    assert official['official_translated'] == 7066
    assert official['official_translated'] + official['official_same_as_en'] == official['total_messages']
    priority = official['priority_fallback']
    assert priority['total'] == official['same_as_en_priority_review'] == 181
    assert priority['matched'] + len(official['priority_unmatched']) == priority['total']
    assert priority['percent'] >= 90
    assert official['priority_unmatched'] == []
    assert official['priority_groups']['split']['percent'] == 100
    # Literal extraction is tracked separately from chrome.i18n.
    assert result['display_candidates']['unique'] == 396
    assert result['display_candidates']['percent'] >= 96
    assert result['display_frequency_ge_2']['percent'] >= 98
    assert result['backend_display_candidates']['unique'] >= 50
    assert result['backend_display_candidates']['percent'] == 100
    assert result['frontend_and_backend_display']['matched'] > result['display_candidates']['matched']
    assert {'tooltip', 'aria-label', 'render', 'title'} <= result['by_field'].keys()
    assert result['immutable_only'] > 0


def test_phase4_reference_reports_confirmed_and_candidates_separately(tmp_path, monkeypatch):
    from antigravity_zh_cn import hub_corpus

    monkeypatch.setattr(hub_corpus, '_hub_payload', lambda path: ({}, ({}, {})))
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


# The 2.42.0 catalog's English description keys, as SHA-256 prefixes.
# Keep offline coverage independent of local manifests and private paths.
CATALOG_KEYS = {
    'official': '''
        0ff1cafb51e066ef 22225381f7fe1c03 23b83c4b2f6f7623 24f8f31aeaf18a55 2c5a20ed1183a04e 2c5b8751d5ae093c
        2e23a49f2d009949 3fa3d4eb5ee7c37b 473ac82fc64611b6 4afb3f0feb6ee5dd 4f9e64ac3f4de74b 58f739cb350d0df6
        6775a62c7ff4f9b7 6b5fb1d3ed8eb035 808e5dbe6e371d25 81ce7a70b424a7f2 aaa399ab8f1fd5e4 b83964209f1ab883
        ba5fcd254dbbcab5 cc94caeea261888e d1d602560bed043d d4d154205246ca7d d50b47017a3dc10d d969ae5d90310687
        dc91b10d46f7ee54 e7716473ea3a3284 f5f522bd5d261f8e f7534e6e8ce7f64a
    ''',
    'partners': '''
        01400c818a60bdc3 016139826ebdfd5d 021bfa01a763d9aa 04c99ecd21625e3b 0682387a290d1765 0d5eb3011ba4701e
        0f9d412db4dc8872 105d4aef469cf609 12543d4870264376 14041f12fba48d1d 17f00a479dab7ac3 1d23e551d1c8a55f
        1e62df9c150312f2 2287a3a1fbf5466a 22ced8e4188f05d9 22d6919bec51e017 243a1071e04a9347 245cb93109c82cb8
        2e4ed9d5d46fc0ea 309f9b7654aafe7a 34e20f3ea47e8b2a 377f4623154edcde 38cd94fd67f7082e 3e3072f83661f12d
        4215413877996e71 425773357db2a098 42604d3e9e9a7931 4809dd4148cf4dd5 4bfff22d39ae96ac 514f8ec918a1f376
        544a332a245b6d48 55064c0551f2cfb3 56c19f4d18de1c5a 5acdb0a33d4a6810 602f915918865264 6214f65bfd1eb460
        629c8bf47297b9f4 653cc45452be386f 66b85990e30149c5 676a8e1b7de7bb46 6841f7b9e7c01477 68caf5f8bf93ec73
        69aa45c9fd446188 69d7a9354aaaf3b3 6aa87afa9682a506 6c60391965f7479a 6da25d06b073ea7a 6df2cf3212f8bacc
        6e1a50d2c1b9a357 7284a0e49fed1f20 73ba8756eaa9ab53 77311a5496169d7c 7cd37603330d240b 7dc2ab3da2493a53
        809e793343fab46c 821897276e2eb529 82c2f846626b550e 85045576fcc1d857 869fa87009504113 86b44088b312ffea
        87319e189bf4076a 881ad65a953d0bc8 8b3e98fa94087d9d 9038e8db1869caf7 93727cc7b1823746 98a1a37095484b26
        a00f194d27416aa4 a6a827226a8126b7 a9f9c4e6fa38db62 ab5bb64a9b83776b ae376db874756b99 b08afbd2e47c30ff
        b0e4659803f20301 b1cac9f398e8b252 b1f6c4d6cd7be43c b39350c71d7e01b7 b3ca32ccae946448 b591d813e915a4c9
        b59c588431d020a8 b610c11fa2cf8c91 b6a52cb86633e2af b8d8bbf4f6a98563 b935cd0492f95173 c14f033235be086e
        c2e1b2e7d4879ff3 c4ae8526436380f7 d2cc53c62202490e d77b76f17b6fd916 df6541f9756ce0e6 dfc527db9cc9295c
        e28613350e15c8bc e2d62f36e9f2ec59 e3edff6c679f1d76 eb7acdadb8e0762b f43744317d42300c f9cbc1b4d6d32d79
        fb6b9b8e052ef19f fb979e935e441f0d fc15f62aa73928aa fdb041ac526426b5
    ''',
    'builtin': '''
        020c03c9772173e0 0e859683659c6cbb 0877115eb7b5bd07 2b5ea2536b3f8680 2f950562f65dff6f 381d4be6c6bca9bb
        40f41cb9d68e6fbc 51179dbc032da5b3 70bc2c17023f8cbb 73ba24f3bc9c83ff 8f0462bde163b1b7 a7ec533960ed925e
        c1c85815f88478c7 cba20b5fef5ec0f1 d66124534dc4a5b0 d83388eceeafd5ba f64306f8c438bfde f7ca95a868431b32 fb6a7212b979bcd9
    ''',
}


def check_catalog_snapshot(group, exact, minimum):
    keys = set(CATALOG_KEYS[group].split())
    assert len(keys) >= minimum
    translated = {hashlib.sha256(source.encode()).hexdigest()[:16] for source, target in exact.items()
                  if re.search(r'[\u4e00-\u9fff]', target)}
    assert keys <= translated


@pytest.mark.parametrize(('market', 'entry_count'), [('official', 28), ('partners', 99)])
def test_local_marketplace_descriptions_are_covered(market, entry_count):
    base = Path.home() / '.gemini' / 'antigravity' / 'cache' / 'marketplaces'
    path = base / f'antigravity-plugins-{market}' / 'marketplace.json'
    exact, _ = load_dictionaries()
    check_catalog_snapshot(market, exact, entry_count)
    if not path.is_file():
        return
    plugins = json.loads(path.read_text(encoding='utf-8'))['plugins']
    assert len(plugins) >= entry_count
    for plugin in plugins:
        source = plugin['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), plugin['name']


def test_local_builtin_descriptions_are_covered():
    base = Path.home() / '.gemini' / 'antigravity' / 'builtin'
    exact, _ = load_dictionaries()
    check_catalog_snapshot('builtin', exact, 19)
    if not base.is_dir():
        return
    from antigravity_zh_cn.main_patches import MENU_DESCRIPTION_HASHES

    skills = list(base.glob('skills/*/SKILL.md'))
    assert len(skills) == 20
    names = set()
    for skill in skills:
        header = skill.read_text(encoding='utf-8').split('---', 2)[1]
        description = re.search(r'^description: (.*)\n((?: +[^\n]*\n)*)', header, re.MULTILINE)
        assert description, skill
        # The pinned resources use plain scalars or folded scalars with strip chomping.
        source = (' '.join(line.strip() for line in description[2].splitlines())
                  if description[1] == '>-' else description[1])
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), skill
        name = re.search(r'^name: (.+)$', header, re.MULTILINE)[1]
        names.add(name)
        assert MENU_DESCRIPTION_HASHES[name] == hashlib.sha256(source.encode()).hexdigest()[:16]
    assert len(names) == 18
    plugins = list(base.glob('plugins/*/plugin.json'))
    assert plugins
    for plugin in plugins:
        source = json.loads(plugin.read_text(encoding='utf-8'))['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), plugin
    sidecars = list(base.glob('plugins/**/sidecars/*/sidecar.json'))
    for sidecar in sidecars:
        source = json.loads(sidecar.read_text(encoding='utf-8'))['description']
        assert re.search(r'[\u4e00-\u9fff]', exact[source]), sidecar


def test_product_terminology_across_hub_and_main_process():
    from antigravity_zh_cn.main_patches import RULES

    exact, templates = load_dictionaries()
    assert exact['Agent'] == '智能体'
    assert exact['Subagent'] == '子智能体'
    assert exact['Swarm'] == '智能体集群'
    assert exact['Conversation Link'] == '对话链接'
    assert exact['Artifacts'] == '产物'
    assert any("'Conversation Link': '对话链接'" in rule.new for rule in RULES)
    assert any(rule.old == "'Agent'" and rule.new == "'智能体'" for rule in RULES)
    assert any('个智能体正在运行' in rule.new for rule in RULES if rule.path == 'dist/tray.js')
    assert any(rule['replacement'] == '$1 个智能体正在运行' for rule in templates)
    for source, target in [*exact.items(), *((r['source'], r['replacement']) for r in templates)]:
        assert not re.search(r'制品|工件|会话链接|账户|多智能体集群|[，。、] |[\u4e00-\u9fff]URL|URL[\u4e00-\u9fff]', target), source
        if '代理' in target:
            assert 'proxy' in source.lower()
        if 'proxy' in source.lower():
            assert '代理' in target
        assert not re.search(r'\b(?:Hook|Worktree)s?\b', target)
    assert any('ssh-agent' in rule.new for rule in RULES)


def test_each_template_has_a_reachable_sample():
    exact, templates = load_dictionaries()
    folded = {s.lower() for s in exact}
    earlier = {}
    for rule in templates:
        scope, sample = rule.get('scope'), rule['sample']
        if scope is None:
            assert sample.lower() not in folded, rule['source']
        previous = earlier.setdefault(scope, [])
        assert not any(pattern.fullmatch(sample) for pattern in previous), rule['source']
        previous.append(re.compile(rule['pattern']))


def test_numbered_keys_rejected(tmp_path, monkeypatch):
    from antigravity_zh_cn import hub_corpus

    monkeypatch.setattr(hub_corpus, 'DICT_DIR', tmp_path)
    (tmp_path / 'hub_exact.json').write_text('{"{0} More":"另有 {0} 项"}', encoding='utf-8')
    (tmp_path / 'hub_templates.json').write_text('[]', encoding='utf-8')
    with pytest.raises(ValueError, match='requires a template'):
        load_dictionaries()


def test_audit_distinguishes_literals_samples_and_unknown_slots(monkeypatch):
    from antigravity_zh_cn import hub_corpus

    corpus = {s: Counter(render=1) for s in ('Project archived', 'No links', '{0}px vertically', 'Unknown {0}')}
    monkeypatch.setattr(hub_corpus, '_hub_payload', lambda path: (corpus, ({}, {})))
    monkeypatch.setattr(hub_corpus, 'extract_backend_corpus', lambda path: None)
    result = audit()
    assert result['display_literal_keys']['matched'] == 1
    assert result['display_template_sources']['matched'] == 1
    assert result['dynamic_needs_review'] == ['Unknown {0}']
    replay = result['matcher_replay']
    if hub_corpus.find_runtime():
        assert replay['status'] == 'V8'
        assert replay['literal_display_changed']['matched'] == 2
        assert replay['passed'] == result['dictionary']['templates']
        assert not replay['failures']
    monkeypatch.setattr(hub_corpus, 'find_runtime', lambda: None)
    assert audit()['matcher_replay']['status'] == 'unavailable'


_FLAT = '{COUNT, plural, =0 {# empty} =1 {# file} other {# files}}'


@pytest.mark.parametrize('text', [
    'Total ' + _FLAT, _FLAT + ' today', _FLAT + ' and ' + _FLAT,
    '{COUNT, plural, =1 {one} other {' + _FLAT + '}}',
    '{COUNT, plural, one {# file} other {# files}}',
    '{COUNT, plural, =1 {one}}',
])
def test_unsupported_icu_is_not_partial_coverage(text):
    assert list(_message_probes(text)) == []
    stats = _official_stats({'bad': text}, {'bad': text}, [], {'bad': 'exact'})
    assert stats['unsupported_plural_ids'] == ['bad']
    assert stats['english_fallback']['matched'] == stats['plural_branches'] == 0


def test_official_coverage_by_id_and_branch():
    assert [parts for parts, _ in _message_probes(_FLAT)] == [['0 empty'], ['1 file'], ['2 files']]
    rich = '{COUNT, plural, =1 {See $START_LINK$one$END_LINK$} other {See {formattedCount}}}'
    assert [parts for parts, _ in _message_probes(rich)] == [['See ', 'one'], ['See 2']]
    en = {'a': 'Cancel', 'b': _FLAT, 'c': rich, 'd': 'Open $NAME$', 'e': 'Settings'}
    stats = _official_stats(en, dict(en, e='设置'), [{'source': 'Open {0}'}],
                            {'a': 'exact', 'b': 'matcher', 'e': 'exact'})
    assert stats['total_messages'] == 5
    assert stats['official_translated'] == 1
    assert stats['official_same_as_en'] == 4
    assert stats['plural_branches'] == 5
    assert stats['english_fallback'] == {
        'total': 5, 'matched': 4, 'percent': 80, 'by_rule': {'exact': 2, 'matcher': 1, 'template_source': 1},
    }
    assert stats['priority_fallback']['percent'] == 75
    assert stats['priority_groups']['dynamic']['total'] == 3
    assert stats['priority_unmatched'] == [rich]


def test_scoped_chinese_goldens_and_all_branch_replay():
    samples = [
        {'source': 'Unpair {0} ({1})', 'scope': 'control-label',
         'sample': 'Unpair Settings (desk-7)', 'expected': '取消与 Settings（desk-7）的配对'},
        {'source': 'Imported {0} cookie from Chrome {1}.',
         'sample': 'Imported 1 cookie from Chrome Work.', 'expected': '已导入 1 个来自 Chrome 个人资料“Work”的 Cookie。'},
        {'source': "Updated {0} site; couldn't import {1}.",
         'sample': "Updated 2 sites; couldn't import example.org.", 'expected': '已更新 2 个网站，无法导入 example.org 的 Cookie。'},
        {'source': '{0}, always on.', 'scope': 'automation-description',
         'sample': 'Archive nightly, always on.', 'expected': 'Archive nightly，始终运行。'},
        {'source': 'Message {0}', 'scope': 'subagent-placeholder',
         'sample': 'Message Settings', 'expected': '给 Settings 发消息'},
        {'source': 'Available AI credits: {0}', 'sample': 'Available AI credits: 73', 'expected': '可用 AI 点数：73'},
    ]
    messages = {'both': '{COUNT, plural, =1 {Cancel} other {Settings}}',
                'partial': '{COUNT, plural, =1 {Cancel} other {Unknown fixture phrase}}'}
    routes = {}
    # Replay uses the compiled template order to select the scope at each index.
    goldens = {rule['source']: rule for rule in samples}
    _, templates = load_dictionaries()
    assert goldens.keys() <= {rule['source'] for rule in templates}
    cases = [goldens.get(rule['source'], rule) for rule in templates]
    replay = _replay(cases, {}, messages, routes)
    assert replay['failures'] == []
    assert set(routes) == {'both'}
    assert _official_stats(messages, messages, samples, routes)['english_fallback']['percent'] == 50
