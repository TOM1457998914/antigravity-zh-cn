import json
from pathlib import Path

import pytest

from antigravity_zh_cn.hub_corpus import load_dictionaries
from antigravity_zh_cn.js_check import find_runtime, run_node
from antigravity_zh_cn.main_patches import PRELOAD_PATH, compile_preload, make_replacements


def test_factory_bundles_compiled_preload(real_archive):
    changes, additions = make_replacements(real_archive.read_bytes())
    compiled = additions[PRELOAD_PATH]
    assert compiled == compile_preload().encode()
    assert compiled in changes['dist/preload.js']
    assert b'module.exports.installZhCnPreload(window, {' in changes['dist/preload.js']


@pytest.fixture(scope='module')
def compiled_preload(tmp_path_factory):
    directory = tmp_path_factory.mktemp('hub-asar-entry') / 'dist'
    directory.mkdir()
    entry = directory / 'zh_cn_preload.js'
    entry.write_bytes(compile_preload().encode())
    return entry


@pytest.mark.parametrize('scenario', (
    'controls', 'isolation', 'hydration', 'mixedSlots', 'nameSlots', 'splitSlots', 'phase5Settings',
    'phase5QuotaAndDanger', 'phase5Catalog', 'phase6Replay', 'phase6Slots', 'v239Delta', 'v240Delta',
    'permissionLabels', 'confirmationData', 'csvAndNames', 'approvalScope', 'budgetAndBilling',
    'desktopCopy', 'automationAndBrowser', 'accessibleSlots', 'cacheResume', 'templates', 'indexOrder', 'performance',
))
def test_compiled_dom_engine_v8(scenario, compiled_preload):
    runtime = find_runtime()
    if runtime is None:
        pytest.skip('No V8 CLI runtime')
    harness = Path(__file__).with_name('hub_dom_harness.cjs')
    data = json.dumps(load_dictionaries()[1]).encode() if scenario == 'templates' else None
    result = run_node(runtime, [str(harness), str(compiled_preload), scenario], input=data, timeout=8)
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')
    if result.stdout:
        print(result.stdout.decode().strip())
