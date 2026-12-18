import hashlib
import json
from pathlib import Path

import pytest

from antigravity_zh_cn.hub_corpus import DICT_DIR
from antigravity_zh_cn.js_check import find_runtime, parse, run_node
from antigravity_zh_cn.main_patches import compile_swarm


def test_swarm_manifest_and_factory_anchors():
    manifest = json.loads((DICT_DIR / 'swarm_assets.json').read_bytes())
    templates = json.loads((DICT_DIR / 'swarm_templates.json').read_bytes())
    assert set(manifest) == {'index.html', 'hive.js', 'app.js', 'narrator_bootstrap.js'}
    assert {edit[1] for asset in manifest.values() for edit in asset['edits']} == {
        'html-lang', *(f'EXA-{n:04}' for n in range(593, 797)),
    }
    assert [entry['id'] for entry in templates] == [f'TEM-{n:04}' for n in range(95, 99)]
    manifest['app.js']['edits'].extend(
        [entry['offset'], entry['id'], entry['source'], entry['replacement']] for entry in templates
    )
    # When the checked-in factory fingerprints are available locally, verify
    # every slot against the actual vendor asset without running the sidecar.
    root = Path.home() / '.gemini/antigravity/builtin/plugins/swarm/sidecars/swarm_board'
    for name, asset in manifest.items():
        raw = (root / name).read_bytes() if (root / name).is_file() else None
        if raw is not None:
            assert hashlib.sha256(raw).hexdigest() == asset['sha256']
            assert len(raw) == asset['size']
        end = 0
        patched = bytearray()
        for offset, key, source, target in sorted(asset['edits']):
            encoded = source.encode()
            assert end <= offset and offset + len(encoded) <= asset['size'], key
            if raw is not None:
                assert raw[offset:offset + len(encoded)] == encoded, key
                patched.extend(raw[end:offset])
                patched.extend(target.encode())
            end = offset + len(encoded)
        if raw is not None and name.endswith('.js'):
            localized = bytes(patched) + raw[end:]
            parse(localized, name)
            if name == 'hive.js':
                check_hive_behavior(raw.decode(), localized.decode())
                assert b'class="o2-ti queued"' in localized
                check_hive_behavior(raw.decode(), localized.decode())
                assert b'class="o2-ti ${w.state}"' in localized
                assert raw.count(b'activity') == localized.count(b'activity')
                assert '打开 @${esc(n)}'.encode() in localized
                result = run_node(find_runtime(), ['--check', '-'], input=localized)
                assert result.returncode == 0, result.stderr.decode(errors='replace')


def test_swarm_proxy_and_export_v8():
    runtime = find_runtime()
    assert runtime is not None, 'Node is required for the offline Swarm replay'
    payload = {'proxy': compile_swarm(), 'templates': json.loads((DICT_DIR / 'swarm_templates.json').read_bytes())}
    result = run_node(runtime, [str(Path(__file__).with_name('swarm_proxy_harness.cjs'))],
                      input=json.dumps(payload).encode(), timeout=10)
    assert result.returncode == 0, result.stderr.decode(errors='replace')


def check_hive_behavior(factory, localized):
    # Replay just the pinned pure grouping, selection and default-copy snippets.
    def probe(source):
        cells = source[source.index('function hiveCells('):source.index('// Ring-by-ring')]
        selection = source[source.index('const selC = cells.find'):source.index('// Size the flat-top')]
        copy = source[source.index('const COPY_UI ='):source.index('function clipWords')]
        phase = next(line.strip() for line in source.splitlines() if line.strip().startswith('phase: vj.phase'))
        script = cells + copy + '''
const window = {}, HV = {sel: '_Resting'};
const st = {a:{st:'idle'}, b:{st:'idle'}, c:{st:'done'}, d:{st:'wait'}, e:{st:'working'}};
const cells = hiveCells({members:st, threads:[], workstreams:[]}, {st});
''' + selection + '''
const phase = (vj, finished) => ({''' + phase + '''}).phase.label;
const defaults = [ui('lead'), ui('done'), phase({}, true), phase({}, false)];
window.SwarmHive = {viewCopy:{ui:{lead:'Custom', done:'Done'}}};
console.log(JSON.stringify({
    state:[HV.cellIds, HV.sel, selC.bees, cells.map(c => [c.id,c.bees,c.total,c.done,c.count])],
    titles:cells.map(c => c.title), defaults,
    custom:[ui('lead'),ui('done'),phase({phase:{label:'Resting'}},true)]
}));
'''
        result = run_node(find_runtime(), ['-'], input=script.encode())
        assert result.returncode == 0, result.stderr.decode(errors='replace')
        return json.loads(result.stdout)

    before, after = probe(factory), probe(localized)
    assert after['state'] == before['state']
    assert after['state'][1:3] == ['_Resting', ['a', 'b']]
    assert after['titles'] == ['工作中', '等待中', '休息中', '已完成']
    assert after['defaults'] == ['协调智能体', '已完成', '已完成', '进行中']
    assert after['custom'] == before['custom'] == ['Custom', 'Done', 'Resting']
