import json

import pytest

from antigravity_zh_cn import installer, main_patches
from antigravity_zh_cn.asar import _encode, _integrity
from antigravity_zh_cn.js_check import DEFAULT_APP_DIR


def make_archive(files, unpacked=()):
    header = {'files': {}}
    payload = bytearray()
    for path, content in files.items():
        *parents, name = path.split('/')
        tree = header['files']
        for parent in parents:
            tree = tree.setdefault(parent, {'files': {}})['files']
        meta = {'size': len(content), 'integrity': _integrity(content)}
        if path in unpacked:
            meta['unpacked'] = True
        else:
            meta['offset'] = str(len(payload))
            payload.extend(content)
        tree[name] = meta
    return _encode(header, payload)


@pytest.fixture(scope='session')
def real_archive():
    source = installer.factory_source(DEFAULT_APP_DIR)
    if not source.exists():
        pytest.skip('Local factory archive unavailable')
    return source


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    app = tmp_path / 'clone'
    archive = installer.default_source(app)
    archive.parent.mkdir(parents=True)
    contents = {
        'package.json': json.dumps({'version': '2.39.0'}).encode(),
        'dist/test.js': b'exports.x = "Hello";',
        'external/test.js': b'globalThis.stub = 1;',
    }
    data = make_archive(contents, ('external/test.js',))
    archive.write_bytes(data)
    sidecar = archive.with_name('app.asar.unpacked')
    (sidecar / 'external').mkdir(parents=True)
    (sidecar / 'external/test.js').write_bytes(contents['external/test.js'])
    monkeypatch.setattr(installer, 'FACTORY_SHA256', installer.digest(data))
    monkeypatch.setattr(main_patches, 'FACTORY_SHA256', installer.digest(data))
    monkeypatch.setattr(main_patches, 'RULES', (main_patches.PatchRule('dist/test.js', 'Hello', '你好', 1),))
    monkeypatch.setattr(installer, 'make_replacements', lambda b: (
        {'dist/test.js': main_patches.RULES[0].apply(contents['dist/test.js'].decode()).encode()},
        {main_patches.PRELOAD_PATH: b"exports.installed = true;"},
    ))
    monkeypatch.setattr(installer, 'running_processes', lambda: ())
    return app, archive, data
