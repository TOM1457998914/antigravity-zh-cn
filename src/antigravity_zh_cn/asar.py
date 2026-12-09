"""Electron ASAR Pickle codec, using only the standard library."""
from __future__ import annotations

import hashlib
import json
import re
import stat
import struct
from dataclasses import dataclass
from pathlib import Path

BLOCK_SIZE = 4194304
_DIGEST = re.compile(r'[0-9a-f]{64}\Z')
_OFFSET = re.compile(r'(?:0|[1-9][0-9]{0,19})\Z')
_RESERVED = re.compile(r'(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]) *(?:\.|$)', re.I)


class AsarError(ValueError):
    """Malformed, unsafe or inconsistent ASAR."""


def _require(ok, message):
    if not ok:
        raise AsarError(message)


def _component(name):
    _require(isinstance(name, str) and name and name not in {'.', '..'} and
             not any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF or c in '/\\:<>"|?*' for c in name)
             and not name.endswith((' ', '.')) and not _RESERVED.match(name),
             f'Unsafe archive path component: {name!r}')


def _parts(path):
    parts = path.split('/')
    for part in parts:
        _component(part)
    return parts


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        _require(key not in result, f'Duplicate JSON key: {key!r}')
        result[key] = value
    return result


def _bad_constant(value):
    raise AsarError(f'Invalid JSON constant: {value}')


@dataclass(frozen=True)
class AsarIndex:
    header: dict
    data_offset: int
    entries: dict[str, dict]  # Regular files, including unpacked entries.
    links: dict[str, str]


def _integrity_schema(value, size, path):
    _require(isinstance(value, dict) and set(value) == {'algorithm', 'hash', 'blockSize', 'blocks'},
             f'{path}: invalid integrity object')
    _require(value['algorithm'] == 'SHA256' and type(value['blockSize']) is int and
             value['blockSize'] == BLOCK_SIZE, f'{path}: unsupported integrity algorithm/block size')
    blocks = value['blocks']
    _require(isinstance(blocks, list) and len(blocks) == max(1, (size + BLOCK_SIZE - 1) // BLOCK_SIZE)
             and all(isinstance(x, str) and _DIGEST.fullmatch(x) for x in [value['hash'], *blocks]),
             f'{path}: invalid integrity digests')


def read_asar_index(data: bytes) -> AsarIndex:
    _require(len(data) >= 16, 'Truncated Pickle header')
    outer, inner, payload, length = struct.unpack_from('<IIII', data)
    _require(outer == 4 and inner == 4 + payload and payload == 4 + ((length + 3) & ~3)
             and 8 + inner <= len(data), 'Invalid Pickle header lengths')
    start = 8 + inner
    _require(not any(data[16 + length:start]), 'Invalid Pickle padding')
    try:
        header = json.loads(data[16:16 + length].decode('utf-8'), object_pairs_hook=_unique_object,
                            parse_constant=_bad_constant)
    except (ValueError, RecursionError) as exc:
        raise AsarError(f'Invalid JSON header: {exc}') from exc
    _require(isinstance(header, dict) and set(header) == {'files'}, 'Invalid ASAR root')
    entries, links, nodes, windows_names, ranges = {}, {}, set(), set(), []

    def walk(files, parts=(), inherited=False):
        _require(isinstance(files, dict) and len(parts) < 256, 'Invalid files node or excessive depth')
        for name, meta in files.items():
            _component(name)
            branch = (*parts, name)
            key = '/'.join(branch)
            folded = key.casefold()
            _require(folded not in windows_names, f'Windows path collision: {key}')
            windows_names.add(folded)
            nodes.add(key)
            _require(isinstance(meta, dict), f'{key}: invalid entry')
            for flag in ('unpacked', 'executable'):
                _require(flag not in meta or type(meta[flag]) is bool, f'{key}: invalid {flag} flag')
            if 'files' in meta:
                _require(set(meta) <= {'files', 'unpacked'}, f'{key}: invalid directory fields')
                walk(meta['files'], branch, inherited or meta.get('unpacked', False))
            elif 'link' in meta:
                target = meta['link']
                _require(set(meta) <= {'link', 'unpacked'} and isinstance(target, str), f'{key}: unknown link type')
                target = target.replace('\\', '/')
                _parts(target)
                links[key] = target
            else:
                _require(set(meta) <= {'size', 'offset', 'unpacked', 'executable', 'integrity'},
                         f'{key}: unknown file attributes')
                size = meta.get('size')
                _require(type(size) is int and 0 <= size <= 2**53 - 1, f'{key}: invalid size')
                if inherited or meta.get('unpacked', False):
                    _require('offset' not in meta, f'{key}: unpacked file has packed offset')
                else:
                    offset = meta.get('offset')
                    _require(isinstance(offset, str) and _OFFSET.fullmatch(offset), f'{key}: invalid offset')
                    offset = int(offset)
                    _require(offset + size <= len(data) - start, f'{key}: payload out of bounds')
                    if size:
                        ranges.append((offset, offset + size, key))
                if 'integrity' in meta:
                    _integrity_schema(meta['integrity'], size, key)
                entries[key] = meta

    walk(header['files'])
    previous_end = 0
    for offset, end, key in sorted(ranges):
        _require(offset >= previous_end, f'{key}: overlapping payload')
        previous_end = end
    for name in links:
        target = _resolve_link_path(name, links)
        _require(target in nodes, f'{name}: dangling link')
    return AsarIndex(header, start, entries, links)


def _resolve_link_path(path, links):
    seen = set()
    while True:
        parts = path.split('/')
        for i in range(1, len(parts) + 1):
            prefix = '/'.join(parts[:i])
            if prefix in links:
                _require(path not in seen and len(seen) < 40, f'{path}: link cycle or too many link hops')
                seen.add(path)
                path = '/'.join([links[prefix], *parts[i:]])
                break
        else:
            return path


def _sidecar(root: Path, path: str) -> Path:
    def check(candidate, directory):
        meta = candidate.lstat()
        _require(not stat.S_ISLNK(meta.st_mode) and not (
            getattr(meta, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT),
            f'Reparse point/symlink in unpacked path: {candidate}')
        _require((stat.S_ISDIR if directory else stat.S_ISREG)(meta.st_mode),
                 f'Unexpected unpacked file type: {candidate}')

    parts = _parts(path)
    check(root, True)
    for i, part in enumerate(parts):
        root /= part
        check(root, i < len(parts) - 1)
    return root


def extract_file_bytes(data: bytes, path: str, index: AsarIndex | None = None,
                       unpacked_check_dir: Path | None = None) -> bytes:
    _parts(path)
    index = read_asar_index(data) if index is None else index
    if index.links:
        path = _resolve_link_path(path, index.links)
    try:
        meta = index.entries[path]
    except KeyError as exc:
        raise AsarError(f'Not a regular archive file: {path}') from exc
    if 'offset' not in meta:
        _require(unpacked_check_dir is not None, f'{path}: unpacked directory required')
        return _sidecar(Path(unpacked_check_dir), path).read_bytes()
    offset = index.data_offset + int(meta['offset'])
    return data[offset:offset + meta['size']]


def _integrity(content: bytes) -> dict:
    view = memoryview(content)
    return {'algorithm': 'SHA256', 'hash': hashlib.sha256(view).hexdigest(), 'blockSize': BLOCK_SIZE,
            'blocks': [hashlib.sha256(view[i:i + BLOCK_SIZE]).hexdigest()
                       for i in range(0, len(content) or 1, BLOCK_SIZE)]}


def verify_asar_bytes(data: bytes, unpacked_check_dir: Path | None = None, *,
                      require_integrity: bool = False) -> AsarIndex:
    """Validate structure and available digests. Supply the sidecar to read unpacked files too."""
    index = read_asar_index(data)
    for path, meta in index.entries.items():
        expected = meta.get('integrity')
        _require(expected is not None or not require_integrity, f'{path}: missing SHA-256 integrity')
        if 'offset' not in meta and unpacked_check_dir is None:
            continue
        try:
            content = extract_file_bytes(data, path, index, unpacked_check_dir)
        except OSError as exc:
            raise AsarError(f'{path}: cannot read unpacked file: {exc}') from exc
        _require(len(content) == meta['size'], f'{path}: size mismatch')
        _require(expected is None or _integrity(content) == expected, f'{path}: SHA-256 mismatch')
    return index


def _encode(header, payload):
    raw = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    padded = raw + b'\0' * (-len(raw) % 4)
    return struct.pack('<IIII', 4, len(padded) + 8, len(padded) + 4, len(raw)) + padded + payload


def rebuild_asar(original_bytes: bytes, replacements: dict[str, bytes], unpacked_check_dir: Path | None = None,
                 *, additions: dict[str, bytes] | None = None) -> bytes:
    index = verify_asar_bytes(original_bytes, unpacked_check_dir)
    additions = additions or {}
    for path in replacements:
        _require(path in index.entries and 'offset' in index.entries[path], f'Not a packed file: {path}')
    payload = bytearray()
    packed = [(path, meta) for path, meta in index.entries.items() if 'offset' in meta]
    # Offsets preserve physical order even when an addition is nested in a
    # directory earlier in the header tree. Empty entries come first at a tie.
    packed.sort(key=lambda pair: (int(pair[1]['offset']), pair[1]['size'] != 0))
    for path, meta in packed:
        old = extract_file_bytes(original_bytes, path, index)
        content = replacements.get(path, old)
        meta.update(offset=str(len(payload)), size=len(content), integrity=_integrity(content))
        payload.extend(content)
    for path, content in additions.items():
        *parents, name = _parts(path)
        files = index.header['files']
        for parent in parents:
            node = files.setdefault(parent, {'files': {}})
            _require('files' in node and not node.get('unpacked'), f'Invalid addition parent: {path}')
            files = node['files']
        _require(name not in files, f'Addition already exists: {path}')
        files[name] = dict(offset=str(len(payload)), size=len(content), integrity=_integrity(content))
        payload.extend(content)
    result = _encode(index.header, payload)
    verify_asar_bytes(result)
    return result
