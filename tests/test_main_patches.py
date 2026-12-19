import ast
import json
from pathlib import Path
import re

import pytest

from antigravity_zh_cn import main_patches, patch_rules
from antigravity_zh_cn.asar import extract_file_bytes, rebuild_asar, verify_asar_bytes
from antigravity_zh_cn.js_check import JavaScriptError, check_javascript, find_runtime, run_node
from antigravity_zh_cn.main_patches import (
    FACTORY_SHA256, PRELOAD_PATH, RULES, PatchMismatchError, PatchRule, compile_preload, make_replacements,
)
from antigravity_zh_cn.installer import digest
from conftest import make_archive


def test_no_duplicate_dict_keys_in_patch_rules():
    assert len(RULES) == 296
    assert len({(rule.path, rule.old) for rule in RULES}) == len(RULES)
    tree = ast.parse(Path(patch_rules.__file__).read_bytes())
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict):
            seen = {}
            for key in node.keys:
                if key is None:  # **mapping
                    continue
                value = ast.literal_eval(key)
                assert value not in seen, f'Duplicate {value!r} on lines {seen[value]} and {key.lineno}'
                seen[value] = key.lineno


def test_ssh_rules_registered():
    rules = [rule for rule in RULES if rule.path == 'dist/remote/sshArgs.js']
    assert len(rules) == len({rule.old for rule in rules}) == len({rule.new for rule in rules}) == 20
    assert any(rule.old == '`Verification code for ${who}`' and rule.new == '`${who} 的验证码`' for rule in RULES)


@pytest.mark.parametrize(('file', 'before', 'after'), (
    ('remote/remoteManager.js', "`${entry.label} didn't answer after this computer woke up.`",
     '`此电脑唤醒后，${entry.label} 未响应。`'),
    ('webviewBrowser.js', "title: 'Clipboard access'", "title: '访问剪贴板'"),
    ('cablev2.js', "title: 'Passkeys'", "title: '通行密钥'"),
    ('qrEncoder.js', 'aria-label="Passkey QR code"', 'aria-label="通行密钥二维码"'),
))
def test_literal_rules_require_one_anchor(file, before, after):
    rule, = (rule for rule in RULES if rule.path == 'dist/' + file and rule.old == before)
    assert rule.expected_count == 1
    assert rule.apply('prefix ' + before + ' suffix') == 'prefix ' + after + ' suffix'
    for source in ('missing anchor', before + before):
        with pytest.raises(PatchMismatchError):
            rule.apply(source)


@pytest.fixture(scope='module')
def factory_and_changes(real_archive):
    initial = real_archive.read_bytes()
    assert digest(initial) == FACTORY_SHA256
    replacements, additions = make_replacements(initial)
    return initial, replacements, additions


def test_all_exact_rules_and_factory_syntax(factory_and_changes):
    initial, replacements, additions = factory_and_changes
    assert set(replacements) == {rule.path for rule in RULES}
    assert all(rule.expected_count > 0 for rule in RULES)
    for name, content in replacements.items():
        assert content != extract_file_bytes(initial, name)
    backend = check_javascript(replacements | additions)
    if find_runtime():
        assert 'V8 --check' in backend
    assert check_javascript(replacements | additions, native_check=False) == 'tree-sitter'


def test_real_archive_round_trip_and_unchanged_sidecar(real_archive, factory_and_changes):
    initial, replacements, additions = factory_and_changes
    sidecar = real_archive.with_name('app.asar.unpacked')
    old = verify_asar_bytes(initial, sidecar, require_integrity=True)
    candidate = rebuild_asar(initial, replacements, sidecar, additions=additions)
    new = verify_asar_bytes(candidate, sidecar, require_integrity=True)
    unpacked = {k for k, m in old.entries.items() if 'offset' not in m}
    assert len(unpacked) == 378
    assert set(new.entries) == set(old.entries) | set(additions)
    assert all(old.entries[k] == new.entries[k] for k in unpacked)
    ssh = 'dist/remote/sshArgs.js'
    before = extract_file_bytes(initial, ssh, old).decode()
    after = extract_file_bytes(candidate, ssh, new).decode()
    for rule in RULES:
        if rule.path == ssh:
            assert before.count(rule.old) == after.count(rule.new) == 1, rule
            assert rule.old not in after, rule
    for name in set(old.entries) - unpacked - set(replacements):
        assert extract_file_bytes(candidate, name, new) == extract_file_bytes(initial, name, old)
    assert real_archive.read_bytes() == initial


@pytest.mark.parametrize('case', ['menu', 'tray', 'ssh', 'sshErrors', 'sshUpgrade', 'contextMenu',
                                  'preload', 'html', 'title', 'sshFallbacks', 'passkeys', 'clipboard'])
def test_v8_mock_control_flow(request, case):
    if case == 'preload':
        source = {PRELOAD_PATH: compile_preload()}
    else:
        initial, replacements, additions = request.getfixturevalue('factory_and_changes')
        source = {name: text.decode() for name, text in (replacements | additions).items()}
        if case == 'passkeys':
            original_qr = extract_file_bytes(initial, 'dist/qrEncoder.js').decode()
            assert source['dist/qrEncoder.js'].replace('aria-label="通行密钥二维码"', 'aria-label="Passkey QR code"') == original_qr
            source['dist/qrEncoderOriginal.js'] = original_qr
    runtime = find_runtime()
    if not runtime:
        pytest.skip('No Node runtime for isolated behavioral mocks')
    args = [str(Path(__file__).with_name('node_mocks.cjs'))]
    data = json.dumps({'sources': source, 'scenario': case}).encode()
    result = run_node(runtime, args, input=data, timeout=8)
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')


def test_machine_values_and_indices(factory_and_changes):
    initial, replacements, _ = factory_and_changes
    def compare(name, pattern):
        old = re.findall(pattern, extract_file_bytes(initial, name).decode())
        new = re.findall(pattern, replacements[name].decode())
        assert old and old == new
    compare('dist/remote/remoteManager.js', r'(?m)^.*Could not check .* after waking:.*$')
    compare('dist/remote/sshConnection.js', r"case '[^']+':")
    compare('dist/remote/sshPrompts.js', r'(?m)^.*(?:text\.startsWith\(|quotedAfter\(text,).*$')
    compare('dist/main.js', r'result\.response === \d')
    compare('dist/deviceChooser.js', r'cancelId = snapshot\.length|response < cancelId|snapshot\[response\]')
    compare('dist/webauthn.js', r'cancelId: [^,\n]+|accounts\[response\]')
    compare('dist/cablev2.js', r"(?:new Error\(['`])\[NotAllowedError\]")
    compare('dist/utils.js', r"theme\.includes\('LIGHT'\)")
    compare('dist/computer/desktopTrayController.js', r"TRAY_LABEL_MAX = 40|TRAY_STOP_ALL_ID = 'computer-stop-all'")


@pytest.mark.parametrize('version', ['2.38.0', '2.39.0', '2.40.0', '2.40.1', '2.41.3', '2.42.0'])
def test_version_and_digest_fail_closed(version):
    archive = make_archive({'package.json': json.dumps({'version': version}).encode()})
    with pytest.raises(PatchMismatchError, match='pinned factory' if version == '2.42.0' else 'Expected version'):
        make_replacements(archive)


def test_anchor_count_fail_closed():
    rule = PatchRule('dist/test.js', 'one', 'new', 1)
    assert rule.apply('one') == 'new'
    for value in ('none', 'one one'):
        source = '' if value == 'none' else value
        with pytest.raises(PatchMismatchError, match='expected 1'):
            rule.apply(source)


@pytest.mark.parametrize('native', [False, True])
def test_invalid_inline_script_rejected(native):
    source = b'const html = `<!doctype html><script>let = ;</script>`;'
    with pytest.raises(JavaScriptError, match='#html'):
        check_javascript({'dist/ideInstall/wizardHtml.js': source}, native_check=native)


def test_tree_sitter_cannot_silently_pass_bad_js():
    with pytest.raises(JavaScriptError, match='JS syntax error'):
        check_javascript({'broken.js': b'function ({ something;'}, native_check=False)


@pytest.mark.parametrize('first', [b'<script>let a=;</script>', b'<script type>let a=;</script>'])
def test_same_line_html_templates_check_first_script(first):
    source = b'const a = `' + first + b'`, b = `<script>1</script>`;'
    with pytest.raises(JavaScriptError, match='#html'):
        check_javascript({'dist/cablev2.js': source})
    check_javascript({'dist/cablev2.js': b'const a = `<script type>1</script>`;'})


@pytest.mark.parametrize('collision', [False, True])
def test_menu_hash_must_resolve_once(monkeypatch, collision):
    key = main_patches.hashlib.sha256(b'first').hexdigest()[:16]
    monkeypatch.setattr(main_patches, 'MENU_DESCRIPTION_HASHES', {'command': key})
    if collision:
        digest = main_patches.hashlib.sha256(b'first')
        monkeypatch.setattr(main_patches.hashlib, 'sha256', lambda data: digest)
    monkeypatch.setattr(main_patches, 'load_dictionaries', lambda: ({'other': '甲', 'second': '乙'}, []))
    with pytest.raises(PatchMismatchError, match='menu description'):
        compile_preload()


@pytest.mark.parametrize('count', [0, 2])
def test_swarm_marker_count(monkeypatch, count):
    monkeypatch.setattr(Path, 'read_text', lambda *args, **kwargs: '/* SWARM_ASSETS */ {}' * count)
    with pytest.raises(PatchMismatchError, match='injection point'):
        main_patches.compile_swarm()


@pytest.mark.parametrize('bad', ['missing', 'negative', 'overlap', 'reversed', 'outside', 'template_overlap'])
def test_invalid_swarm_manifest(tmp_path, monkeypatch, bad):
    path = main_patches.DICT_DIR
    assets = json.loads((path / 'swarm_assets.json').read_bytes())
    templates = json.loads((path / 'swarm_templates.json').read_bytes())
    edits = assets['app.js']['edits']
    if bad == 'missing':
        del assets['hive.js']
    elif bad == 'negative':
        edits[0][0] = -1
    elif bad == 'overlap':
        edits[1][0] = edits[0][0] + 1
    elif bad == 'reversed':
        edits.reverse()
    elif bad == 'outside':
        edits[-1][0] = assets['app.js']['size']
    else:
        templates[0]['offset'] = edits[0][0]
    for name, data in [('swarm_assets', assets), ('swarm_templates', templates)]:
        (tmp_path / (name + '.json')).write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(main_patches, 'DICT_DIR', tmp_path)
    with pytest.raises(PatchMismatchError):
        main_patches.compile_swarm()
