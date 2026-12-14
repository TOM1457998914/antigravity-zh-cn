import json
from pathlib import Path
import re

import pytest

from antigravity_zh_cn.asar import extract_file_bytes, rebuild_asar, verify_asar_bytes
from antigravity_zh_cn.js_check import JavaScriptError, check_javascript, find_runtime, run_node
from antigravity_zh_cn.main_patches import FACTORY_SHA256, RULES, PatchMismatchError, PatchRule, make_replacements
from antigravity_zh_cn.installer import digest
from conftest import make_archive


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
    for name in set(old.entries) - unpacked - set(replacements):
        assert extract_file_bytes(candidate, name, new) == extract_file_bytes(initial, name, old)
    assert real_archive.read_bytes() == initial


@pytest.mark.parametrize('case', ['menu', 'tray', 'ssh', 'sshUpgrade', 'contextMenu', 'preload', 'html', 'title'])
def test_v8_mock_control_flow(factory_and_changes, case):
    _, replacements, additions = factory_and_changes
    runtime = find_runtime()
    if not runtime:
        pytest.skip('No Node runtime for isolated behavioral mocks')
    source = {name: text.decode() for name, text in (replacements | additions).items()}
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
    compare('dist/remote/sshConnection.js', r"case '[^']+':")
    compare('dist/remote/sshPrompts.js', r'(?m)^.*(?:text\.startsWith\(|quotedAfter\(text,).*$')
    compare('dist/main.js', r'result\.response === \d')
    compare('dist/deviceChooser.js', r'cancelId = snapshot\.length|response < cancelId|snapshot\[response\]')
    compare('dist/webauthn.js', r'cancelId: [^,\n]+|accounts\[response\]')
    compare('dist/cablev2.js', r"(?:new Error\(['`])\[NotAllowedError\]")
    compare('dist/utils.js', r"theme\.includes\('LIGHT'\)")
    compare('dist/computer/desktopTrayController.js', r"TRAY_LABEL_MAX = 40|TRAY_STOP_ALL_ID = 'computer-stop-all'")


@pytest.mark.parametrize('version', ['2.38.0', '2.39.0', '2.40.0'])
def test_version_and_digest_fail_closed(version):
    archive = make_archive({'package.json': json.dumps({'version': version}).encode()})
    with pytest.raises(PatchMismatchError, match='pinned factory' if version == '2.40.0' else 'Expected version'):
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
