import hashlib
import json
import struct

import pytest

from antigravity_zh_cn.asar import (
    BLOCK_SIZE, AsarError, _encode, _integrity, extract_file_bytes,
    read_asar_index, rebuild_asar, verify_asar_bytes,
)
from conftest import make_archive


def test_pickle_roundtrip_preserves_flags_and_sidecar(tmp_path):
    data = make_archive({'bin/example': b'old', 'u/native.bin': b'detached', 'empty': b''}, ('u/native.bin',))
    index = read_asar_index(data)
    index.entries['bin/example']['executable'] = True
    data = _encode(index.header, data[index.data_offset:])
    (tmp_path / 'u').mkdir()
    (tmp_path / 'u/native.bin').write_bytes(b'detached')
    result = rebuild_asar(data, {'bin/example': '替换'.encode()}, tmp_path, additions={'bin/new.js': b'let x = 1;'})
    result_index = verify_asar_bytes(result, tmp_path, require_integrity=True)
    assert result_index.entries['u/native.bin'] == index.entries['u/native.bin']
    assert result_index.entries['bin/example']['executable'] is True
    assert extract_file_bytes(result, 'bin/example') == '替换'.encode()
    assert extract_file_bytes(result, 'empty') == b''
    assert result_index.entries['empty']['integrity'] == _integrity(b'')
    assert struct.unpack_from('<I', result)[0] == 4
    assert result_index.data_offset % 4 == 0
    assert rebuild_asar(result, {}) == result
    (tmp_path / 'u/native.bin').write_bytes(b'changed!')
    with pytest.raises(AsarError, match='SHA-256'):
        verify_asar_bytes(result, tmp_path)
    with pytest.raises(AsarError, match='Not a packed file'):
        rebuild_asar(result, {'u/native.bin': b'new'})


@pytest.mark.parametrize('length', [0, BLOCK_SIZE, BLOCK_SIZE + 37, 2 * BLOCK_SIZE])
def test_exact_integrity_boundaries(length):
    data = (b'A' * BLOCK_SIZE + b'B' * BLOCK_SIZE)[:length]
    archive = rebuild_asar(make_archive({'x': b'base'}), {'x': data})
    info = verify_asar_bytes(archive).entries['x']['integrity']
    assert info['blockSize'] == 4194304
    assert info['hash'] == hashlib.sha256(data).hexdigest()
    assert info['blocks'] == [hashlib.sha256(data[i:i+BLOCK_SIZE]).hexdigest()
                              for i in range(0, length or 1, BLOCK_SIZE)]
    if length:
        tampered = archive[:-1] + bytes([archive[-1] ^ 1])
        with pytest.raises(AsarError, match='SHA-256'):
            verify_asar_bytes(tampered)
        index = read_asar_index(archive)
        index.entries['x']['integrity']['blocks'][0] = '0' * 64
        with pytest.raises(AsarError, match='SHA-256'):
            verify_asar_bytes(_encode(index.header, archive[index.data_offset:]))


@pytest.mark.parametrize('name', ['..', '.', '', 'C:', 'C:foo', '/foo', '\\foo', 'a/b', 'a\\b', 'AUX.txt', 'x.', 'x ', 'a\0b'])
def test_rejects_unsafe_components(name):
    with pytest.raises(AsarError, match='Unsafe'):
        read_asar_index(_encode({'files': {name: {'size': 0, 'offset': '0'}}}, b''))


@pytest.mark.parametrize('files, error', [
    ({'ABC': {'files': {}}, 'abc': {'files': {}}}, 'collision'),
    ({'a': {'size': 2, 'offset': '2'}}, 'out of bounds'),
    ({'a': {'size': 2, 'offset': '0'}, 'b': {'size': 1, 'offset': '1'}}, 'overlapping'),
    ({'a': {'size': 2, 'offset': '-1'}}, 'invalid offset'),
    ({'a': {'size': True, 'offset': '0'}}, 'invalid size'),
    ({'a': {'link': ['x']}}, 'unknown link type'),
    ({'a': {'link': '../x'}}, 'Unsafe'),
    ({'a': {'link': 'b'}, 'b': {'link': 'a'}}, 'cycle'),
    ({'a': {'link': 'missing'}}, 'dangling'),
    ({'a': {'unpacked': True, 'size': 1, 'offset': '0'}}, 'unpacked file'),
])
def test_rejects_invalid_metadata(files, error):
    with pytest.raises(AsarError, match=error):
        read_asar_index(_encode({'files': files}, b'ab'))


def test_link_and_unpacked_parent():
    archive = _encode({'files': {'item': {'size': 2, 'offset': '0'}, 'shortcut': {'link': 'item'},
                                 'u': {'unpacked': True, 'files': {'extra': {'size': 4}}}}}, b'ab')
    assert extract_file_bytes(archive, 'shortcut') == b'ab'
    assert read_asar_index(rebuild_asar(archive, {})).links == {'shortcut': 'item'}
    with pytest.raises(AsarError, match='unpacked directory'):
        extract_file_bytes(archive, 'u/extra')


def test_bad_pickle_or_duplicate_keys():
    archive = make_archive({'x': b'a'})
    with pytest.raises(AsarError, match='Pickle'):
        read_asar_index(archive[:10])
    with pytest.raises(AsarError, match='Pickle'):
        read_asar_index(b'\x08' + archive[1:])
    raw = b'{"files":{"x":{},"x":{}}}'
    padded = raw + b'\0' * (-len(raw) % 4)
    invalid = struct.pack('<IIII', 4, len(padded) + 8, len(padded) + 4, len(raw)) + padded
    with pytest.raises(AsarError, match='Duplicate'):
        read_asar_index(invalid)
    assert json.loads(raw)['files'] == {'x': {}}
