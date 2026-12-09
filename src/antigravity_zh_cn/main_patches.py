"""Exact, version-locked mutations for the factory 2.39.0 archive."""
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path

from .asar import AsarError, extract_file_bytes, read_asar_index
from .hub_corpus import load_dictionaries
from .patch_rules import TRANSLATIONS, STRUCTURAL

VERSION = '2.39.0'
FACTORY_SHA256 = '5648860bfb7c4ed5fca02c94a1f5bc3b373efd906c9b91f11eeab5b605610677'
PRELOAD_PATH = 'dist/zh_cn_preload.js'


class PatchMismatchError(ValueError):
    """An original version, digest, or exact source anchor did not match."""


@dataclass(frozen=True)
class PatchRule:
    path: str
    old: str
    new: str
    expected_count: int

    def apply(self, source: str) -> str:
        count = source.count(self.old)
        if count != self.expected_count:
            raise PatchMismatchError(f'{self.path}: expected {self.expected_count}, got {count} for {self.old[:100]!r}')
        return source.replace(self.old, self.new)


RULES = tuple(PatchRule(f'dist/{path}.js', old, new, count)
              for tables in (STRUCTURAL, TRANSLATIONS) for path, rules in tables.items()
              for old, new, count in rules)


def archive_version(data: bytes) -> str:
    try:
        metadata = json.loads(extract_file_bytes(data, 'package.json'))
        return metadata['version']
    except (ValueError, KeyError, TypeError) as exc:
        raise PatchMismatchError('Cannot read package.json version') from exc


def make_replacements(data: bytes) -> tuple[dict[str, bytes], dict[str, bytes]]:
    version = archive_version(data)
    if version != VERSION:
        raise PatchMismatchError(f'Expected version {VERSION}, got {version!r}')
    if hashlib.sha256(data).hexdigest() != FACTORY_SHA256:
        raise PatchMismatchError('Original archive does not match the pinned factory SHA-256')
    index = read_asar_index(data)
    changes = {}
    for rule in RULES:
        if rule.path not in changes:
            try:
                changes[rule.path] = extract_file_bytes(data, rule.path, index).decode('utf-8')
            except (AsarError, UnicodeError) as exc:
                raise PatchMismatchError(f'Cannot read source: {rule.path}') from exc
        changes[rule.path] = rule.apply(changes[rule.path])
    module = Path(__file__).with_name('zh_cn_preload.js').read_text(encoding='utf-8')
    exact, templates = load_dictionaries()
    marker = '/* HUB_DICTIONARY */ { exact: {}, templates: [] }'
    if module.count(marker) != 1:
        raise PatchMismatchError('Expected exactly one Hub dictionary injection point')
    runtime_templates = [{key: rule[key] for key in ('pattern', 'replacement', 'captures', 'scope') if key in rule} for rule in templates]
    compiled = json.dumps({'exact': exact, 'templates': runtime_templates}, ensure_ascii=True, separators=(',', ':'))
    module = module.replace(marker, compiled)
    # Electron sandboxed preloads have a limited require() and cannot import local
    # modules. Bundle this same module in-place and keep the separate ASAR entry.
    changes['dist/preload.js'] += '\n;(() => {\n    const module = { exports: {} };\n' + module + r'''
    module.exports.installZhCnPreload(window, {
        executeInMainWorld: request => require('electron').contextBridge.executeInMainWorld(request),
    });
})();
'''
    return {k: v.encode('utf-8') for k, v in changes.items()}, {PRELOAD_PATH: module.encode('utf-8')}
