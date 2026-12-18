"""Exact, version-locked mutations for the factory 2.41.3 archive."""
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path

from .asar import AsarError, extract_file_bytes, read_asar_index
from .hub_corpus import DICT_DIR, load_dictionaries
from .patch_rules import TRANSLATIONS, STRUCTURAL

VERSION = '2.41.3'
FACTORY_SHA256 = '0f68c477cc8f4e2bdfb4b34c1466d6ff00e100c19fcf381496cf756de1233048'
PRELOAD_PATH = 'dist/zh_cn_preload.js'
SWARM_PATH = 'dist/zh_cn_swarm.js'

# Match each 2.41.3 command or built-in skill to its full hub_exact key by
# SHA-256 prefix. The renderer gets the original strings, never fuzzy matches.
MENU_DESCRIPTION_HASHES = {
    'goal': '4e085da311a956b7',
    'compact': '9630f07abda5e620',
    'schedule': '025b6acf09ee6f3d',
    'browser': 'f165ef1a65fc28f0',
    'computer': 'da8cb52ee88cbdf8',
    'browser-vision': '007f0497e5db9f57',
    'plan': 'e7111e68a4dce510',
    'grill-me': 'b04159935b30b5f4',
    'teamwork': '89398b6df2395b40',
    'learn': '169f344ca6f6e9c7',
    'boost': '8b4ba878ef9659f9',
    'deepagent': '6ab671bb2a438bf7',
    'review-agent': '81a6690ccc94982d',
    'feedback': 'cc07ecb84bcb34e3',
    'btw': '61474d805c05271a',
    # Built-in skills. The three swarm variants share one description.
    'document_deliverables': '1968aeffacefe80f',
    'agy-customizations': 'c1c85815f88478c7',
    'antigravity-guide': '0e859683659c6cbb',
    'theme': 'cba20b5fef5ec0f1',
    'automation': '8f0462bde163b1b7',
    'conversations': '51179dbc032da5b3',
    'generative_ui': 'd66124534dc4a5b0',
    'mcp-app-development': '40f41cb9d68e6fbc',
    'migrate-agent-settings': '0877115eb7b5bd07',
    'migrate-workflows': 'd83388eceeafd5ba',
    'swarm': 'a7ec533960ed925e',
    'permissioned-github': 'f7ca95a868431b32',
    'plugin': '73ba24f3bc9c83ff',
    'run-workflow': '70bc2c17023f8cbb',
    'swarm_monitor': 'fb6a7212b979bcd9',
    'swarm_narrator': '2f950562f65dff6f',
    'swarm_pane': '381d4be6c6bca9bb',
    'ui-plugin-navigation': '020c03c9772173e0',
}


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
    module = compile_preload()
    # Electron sandboxed preloads have a limited require() and cannot import local
    # modules. Bundle this same module in-place and keep the separate ASAR entry.
    changes['dist/preload.js'] += '\nconst localizeHubNotification = (() => {\n    const module = { exports: {} };\n' + module + r'''
    module.exports.installZhCnPreload(window, {
        executeInMainWorld: request => require('electron').contextBridge.executeInMainWorld(request),
    });
    return module.exports.localizeHubNotification;
})();
'''
    return {k: v.encode('utf-8') for k, v in changes.items()}, {
        PRELOAD_PATH: module.encode('utf-8'), SWARM_PATH: compile_swarm().encode('utf-8'),
    }


def validate_edits(file, size, edits):
    end = 0
    for offset, key, before, _ in edits:
        if type(offset) is not int or offset < end or not before:
            raise PatchMismatchError(f'Invalid Swarm offset for {file}: {key}')
        end = offset + len(before.encode())
        if end > size:
            raise PatchMismatchError(f'Swarm edit outside {file}: {key}')


def compile_swarm() -> str:
    source = Path(__file__).with_name('swarm_proxy.js').read_text(encoding='utf-8')
    assets = json.loads((DICT_DIR / 'swarm_assets.json').read_bytes())
    templates = json.loads((DICT_DIR / 'swarm_templates.json').read_bytes())
    marker = '/* SWARM_ASSETS */ {}'
    if source.count(marker) != 1:
        raise PatchMismatchError('Expected exactly one Swarm injection point')
    types = {'index.html': 'text/html', 'app.js': 'application/javascript',
             'hive.js': 'application/javascript', 'narrator_bootstrap.js': 'text/plain'}
    if assets.keys() != types.keys():
        raise PatchMismatchError('Unexpected Swarm asset set')
    for file, asset in assets.items():
        if not asset['edits']:
            raise PatchMismatchError(f'No edits for {file}')
        validate_edits(file, asset['size'], asset['edits'])
    extra = []
    for rule in templates:
        extra.append([rule['offset'], rule['id'], rule['source'], rule['replacement']])
    runtime_assets = {}
    validate_edits('app.js', assets['app.js']['size'], extra)
    edits = assets['app.js']['edits']
    edits.extend(extra)
    edits.sort()
    validate_edits('app.js', assets['app.js']['size'], edits)
    for file, mime in types.items():
        asset = assets[file]
        route = '/' if file == 'index.html' else '/' + file
        runtime_assets[route] = {
            'sha256': asset['sha256'], 'size': asset['size'], 'mime': mime,
            'edits': [[offset, before, after] for offset, _, before, after in asset['edits']],
        }
    return source.replace(marker, json.dumps(runtime_assets, ensure_ascii=True))


def compile_preload() -> str:
    module = Path(__file__).with_name('zh_cn_preload.js').read_text(encoding='utf-8')
    exact, templates = load_dictionaries()
    marker = '/* HUB_DICTIONARY */ { exact: {}, templates: [] }'
    if module.count(marker) != 1:
        raise PatchMismatchError('Expected exactly one Hub dictionary injection point')
    runtime_templates = [{key: rule[key] for key in ('pattern', 'replacement', 'captures', 'scope') if key in rule} for rule in templates]
    sources = {}
    for text in exact:
        key = hashlib.sha256(text.encode()).hexdigest()[:16]
        sources.setdefault(key, []).append(text)
    descriptions = {}
    for name, key in MENU_DESCRIPTION_HASHES.items():
        if len(sources.get(key, ())) != 1:
            raise PatchMismatchError(f'Expected one menu description for {name}: {key}')
        descriptions[name] = sources[key][0]
    marketplace = json.loads((DICT_DIR / 'marketplace_suggestions.json').read_bytes())
    hub_attributes = json.loads((DICT_DIR / 'hub_attributes.json').read_bytes())
    compiled = json.dumps({'exact': exact, 'templates': runtime_templates, 'menuDescriptions': descriptions,
                           'marketplace': marketplace, 'attributes': hub_attributes},
                          ensure_ascii=True, separators=(',', ':'))
    return module.replace(marker, compiled)
