"""Read and audit the pinned 2.40.1 Hub corpus without executing or exporting JS."""
from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from tree_sitter import Parser, Query, QueryCursor

from .js_check import DEFAULT_APP_DIR, _JS, find_runtime, run_node

HUB_START, HUB_END = 201846000, 208505204
LS_CONFIG_RANGE = (194962706, 195059267)
LS_CONFIG_SHA256 = '0830a975fb1befe0cfcee2dfdbc415ea0042dfccc6a80eb2d37ce5ff1d40cef3'
# Version-pinned read-only locations for the Phase 4A Go string/length pairs.
LS_ERROR_STRINGS = {
    75612663: 'You have exhausted your quota on this model.',
    75685891: 'Your AI credits balance is too low to continue.',
    76195871: 'Our servers are experiencing high traffic right now, please try again in a minute.',
    76070927: 'There was a network issue connecting to the server, please try again.',
    76254487: "Your organization's prepaid balance is insufficient. Contact your administrator to add funds.",
}
HUB_SHA256 = 'd3338a334de42a7d9890885547fb3bcac702a906a55489ac40c95162d2e903a5'
DEFAULT_LS_EXE = DEFAULT_APP_DIR / 'resources/bin/language_server.exe'
DICT_DIR = Path(__file__).with_name('dicts')
UI_FIELDS = frozenset('aria-label children title label description placeholder tooltip subtitle message heading text unnamed buttonText emptyMessage emptyText alt hint data-tooltip'.split())
IMMUTABLE_FIELDS = frozenset({'aria-label', 'alt'})
DANGEROUS = frozenset('id true false null undefined type error name value key role class style string number boolean object function var let const default return import export async await any void unknown never nan infinity status'.split())
MODELS = re.compile(r'^(?:Gemini|Claude|GPT|Codex)(?:[ -].*)?$', re.I)
FIELD_QUERY = Query(_JS, '(pair key: [(property_identifier) (string)] @key value: (_) @value)')
RENDER_QUERY = Query(_JS, '''
((call_expression function: (member_expression property: (property_identifier) @_method)
 arguments: (arguments (_) (_) (_) @render))
 (#eq? @_method "createElement"))
''')
# Conditional branches and array children are safe to inspect. A generic walk
# through calls would also pick up class names, protocol identifiers and code.
BRANCHES = {'ternary_expression': ('consequence', 'alternative'),
            'parenthesized_expression': (), 'array': ()}
ESCAPE = re.compile(r'''\\(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])''')


# Utility tokens can have variants (including arbitrary selectors), a negative
# sign, an important marker, a bracketed value and a modifier such as /15.
_CSS_UTILITY = re.compile(r"""
    (?:(?:[a-z0-9][\w/-]*|(?:[a-z0-9][\w/-]*-)?\[[^\]\s]+\](?:/[\w-]+)?):)* !? -?
    (?:
        \[[\w-]+:[^\]\s]+\]
        | (?:flex|grid|inline|block|contents|hidden|static|fixed|absolute|relative|sticky|
             visible|invisible|truncate|grow|shrink|underline|italic|uppercase|lowercase|
             capitalize|antialiased|group|peer|container|table|isolate|sr-only|not-sr-only)
        | (?:flex|grid|col|row|float|clear|box|inline|items|justify|content|self|place|
             gap|space|grow|shrink|basis|order|[wh]|(?:min|max)-[wh]|size|[mp][trblxyse]?|
             inset|top|right|bottom|left|start|end|z|bg|text|font|leading|tracking|
             whitespace|break|line-clamp|list|align|indent|rounded|border|outline|ring|
             shadow|opacity|overflow|overscroll|object|aspect|cursor|pointer-events|
             select|resize|transition|duration|ease|delay|animate|translate|scale|
             rotate|transform|skew|blur|brightness|contrast|filter|backdrop|stroke|fill)
            -(?:[a-z0-9][a-z0-9_.-]*|\[[^\]\s]+\])
    ) (?:/[\w.-]+)? !?
""", re.X)
_CSS_SIGNATURE = re.compile(r"""
    (?:^|[\s:`'\"])
    (?:items-(?:center|start|end|stretch|baseline)|justify-(?:center|start|end|between|around|evenly)|
       shrink-0|rounded-(?:full|none|sm|md|lg|xl|\d+xl)|
       bg-(?:transparent|current|white|black|\[[^\]\s]+\]|[a-z]+-\d+(?:/\d+)?)|
       (?:sm|md|lg|xl|2xl|dark|hover|focus-visible):[a-z][\w-]+)
    (?=$|[\s`'\"])
""", re.X)
_CSS_DECLARATION = re.compile(
    r'^\s*(?:--[\w-]+|background(?:-color)?|color|display|width|height|margin(?:-\w+)?|'
    r'padding(?:-\w+)?|font(?:-\w+)?|border(?:-\w+)?|position|overflow(?:-\w+)?|'
    r'align-items|justify-content|gap|flex(?:-\w+)?|grid(?:-\w+)?)\s*:\s*[^\s:;]+(?:\s+[^;]+)?;?$',
    re.I,
)


def is_css_text(text):
    """Recognize style-only strings before treating them as display candidates."""
    text = text.strip()
    if _CSS_SIGNATURE.search(text):
        return True
    declarations = [part.strip() for part in text.split(';') if part.strip()]
    if declarations and all(_CSS_DECLARATION.fullmatch(part) for part in declarations):
        # A capitalized UI label such as "Width: Auto" is not a CSS fragment.
        if ';' in text or text[0].islower() or text.startswith('--'):
            return True
    tokens = text.split()
    return bool(tokens and all(_CSS_UTILITY.fullmatch(token) for token in tokens))


def _unescape(text):
    def decode(match):
        char = match[0][1:]
        if char.startswith(('u', 'x')) and len(char) > 1:
            return chr(int(char[1:].strip('{}'), 16))
        return {'n': '\n', 'r': '\r', 't': '\t', 'b': '\b', 'f': '\f', 'v': '\v',
                '0': '\0', '\n': '', '\r': '', '\r\n': ''}.get(char, char)
    return ESCAPE.sub(decode, text)


def is_ui_text(text):
    if is_css_text(text):
        return False
    if not 2 <= len(text) <= 400 or not re.search(r'[A-Za-z]', text):
        return False
    if text.casefold() in DANGEROUS or MODELS.fullmatch(text) or not re.search(r'[a-z]', text):
        return False
    if any(ord(c) < 32 or 0xd800 <= ord(c) <= 0xdfff for c in text):
        return False
    if re.match(r'^[./#@_$\\]|^\w+:\/|^www\.', text, re.I):
        return False
    if re.search(r'<[^>]*>|[;=] *[\w$]+\(|\$\{|https?://|\b[A-Za-z]:\\', text):
        return False
    # Single-word candidates must look like stand-alone English UI labels.
    if ' ' not in text:
        return bool(re.fullmatch(r"[A-Z][a-z]+(?:[-'][A-Za-z]+)?(?:\.{3}|[.!?…])?", text))
    return bool(re.match(r'^(?:[A-Z0-9"“(\[{]|(?:⚠️|✓|•) )', text)) and bool(re.search(r'[A-Za-z]{2}', text))


def _literals(node):
    if node.type == 'string':
        yield _unescape(node.text.decode()[1:-1])
    elif node.type == 'template_string':
        offset = node.start_byte + 1
        parts = []
        raw = node.text
        for child in node.named_children:
            if child.type == 'template_substitution':
                parts.append(_unescape(raw[offset-node.start_byte:child.start_byte-node.start_byte].decode()))
                parts.append('{' + str(len(parts)//2) + '}')
                offset = child.end_byte
        parts.append(_unescape(raw[offset-node.start_byte:-1].decode()))
        yield ''.join(parts)
    elif node.type in BRANCHES:
        fields = BRANCHES[node.type]
        for child in (map(node.child_by_field_name, fields) if fields else node.named_children):
            if child is not None:
                yield from _literals(child)
    elif node.type == 'binary_expression':
        operator = node.child_by_field_name('operator').text
        if operator in (b'&&', b'||', b'??'):
            yield from _literals(node.child_by_field_name('right'))
        elif operator == b'+':
            left, right = (node.child_by_field_name(field) for field in ('left', 'right'))
            if left.type == 'string':
                base, = _literals(left)
                if right.type in ('string', 'ternary_expression', 'parenthesized_expression'):
                    for suffix in _literals(right):
                        yield base + suffix
            elif right.type == 'string':
                # Preserve the fixed prefix of "Delete all " + label + " data".
                # Treat a computed operand as one slot, never execute it.
                parts = [right]
                while left.type == 'binary_expression' and left.child_by_field_name('operator').text == b'+':
                    parts.append(left.child_by_field_name('right'))
                    left = left.child_by_field_name('left')
                parts.append(left)
                slots = iter(range(len(parts)))
                yield ''.join(next(_literals(part)) if part.type == 'string' else '{%d}' % next(slots)
                              for part in reversed(parts))
    elif node.type == 'arrow_function':
        yield from _literals(node.child_by_field_name('body'))


class _HtmlUI(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = False
        self.entries = []

    def handle_starttag(self, tag, attrs):
        self.title = tag == 'title'
        self.entries.extend((key, text) for key, text in attrs if key in UI_FIELDS and text)

    def handle_endtag(self, tag):
        self.title = False

    def handle_data(self, data):
        if self.title:
            self.entries.append(('document.title', data))


@lru_cache(maxsize=4)
def _extract(path: Path, size: int, mtime_ns: int):
    with path.open('rb') as handle:
        handle.seek(HUB_START)
        blob = handle.read(HUB_END - HUB_START)
    if hashlib.sha256(blob).hexdigest() != HUB_SHA256:
        raise ValueError('Hub ZIP does not match the pinned Antigravity 2.40.1 payload')
    with ZipFile(BytesIO(blob)) as archive:
        html = _HtmlUI()
        html.feed(archive.read('index.html').decode('utf-8'))
        root = Parser(_JS).parse(archive.read('main.js')).root_node
    found = defaultdict(Counter)

    def record(field, values):
        for value in values:
            text = value.strip()
            if is_ui_text(text):
                found[text][field] += 1

    for field, text in html.entries:
        record(field, (text,))
    for _, captures in QueryCursor(FIELD_QUERY).matches(root):
        field = captures['key'][0].text.decode().strip('\'"')
        if field in UI_FIELDS or field == 'named':
            record(field, _literals(captures['value'][0]))
    # Iterate render arguments by element call so every child is examined once.
    seen = set()
    for _, captures in QueryCursor(RENDER_QUERY).matches(root):
        if captures['_method'][0].text != b'createElement':
            continue
        args = captures['render'][0].parent
        if args.start_byte in seen:
            continue
        seen.add(args.start_byte)
        for child in args.named_children[2:]:
            record('render', _literals(child))
    return found


def extract_corpus(path=DEFAULT_LS_EXE):
    """Return each de-duplicated UI candidate with its field occurrence counts."""
    path = Path(path).resolve()
    stat = path.stat()
    return _extract(path, stat.st_size, stat.st_mtime_ns)


def _unique_json(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'Duplicate dictionary key: {key!r}')
        result[key] = value
    return result


def load_dictionaries():
    exact, templates = (json.loads((DICT_DIR / f'hub_{kind}.json').read_text(encoding='utf-8'),
                                   object_pairs_hook=_unique_json) for kind in ('exact', 'templates'))
    for text in exact:
        if re.search(r'\{\d+\}', text):
            raise ValueError(f'Numbered placeholder requires a template: {text!r}')
    for text in (*exact, *exact.values(),
                 *(rule[field] for rule in templates for field in ('source', 'sample', 'replacement'))):
        if is_css_text(text):
            raise ValueError(f'CSS utility or declaration in Hub dictionary: {text!r}')
    return exact, templates


def extract_backend_corpus(path=DEFAULT_LS_EXE):
    """Read only the pinned backend error messages and visible config fields."""
    found = defaultdict(Counter)
    with Path(path).open('rb') as handle:
        start, end = LS_CONFIG_RANGE
        handle.seek(start)
        raw = handle.read(end - start)
        if hashlib.sha256(raw).hexdigest() != LS_CONFIG_SHA256:
            return None
        for offset, text in LS_ERROR_STRINGS.items():
            handle.seek(offset)
            if handle.read(len(text)) != text.encode():
                return None
            found[text]['backend.error'] += 1
    config = json.loads(raw)['base']

    def record(field, value):
        if isinstance(value, str) and value.strip() and not is_css_text(value):
            found[value.strip()][field] += 1

    onboarding = json.loads(config['agy-onboarding-personas'])
    for persona in [*onboarding['personas'], onboarding['customPersona']]:
        for field in ('displayName', 'description'):
            record(f'backend.persona.{field}', persona.get(field))
        for suggestion in persona.get('suggestions', []):
            record('backend.suggestion.label', suggestion.get('label'))
    for shelf in json.loads(config['agy-plugin-shelves'])['shelves']:
        for field in ('displayName', 'description'):
            record(f'backend.shelf.{field}', shelf.get(field))
    for mode in json.loads(config['project-4k-mode-copy']).values():
        for field in ('title', 'description'):
            record(f'backend.mode.{field}', mode.get(field))
    disclaimer = json.loads(config['third-party-tools-disclaimer-text'])
    for field in ('default', 'marketplace'):
        record('backend.disclaimer', disclaimer[field])
    return found


def _audit_stats(counter, matches):
    covered = {text for text in counter if matches(text)}
    occurrences = sum(counter.values())
    matched_occurrences = sum(counter[text] for text in covered)
    return {'unique': len(counter), 'matched': len(covered),
            'percent': round(100 * len(covered) / max(len(counter), 1), 2),
            'occurrences': occurrences, 'matched_occurrences': matched_occurrences,
            'occurrence_percent': round(100 * matched_occurrences / max(occurrences, 1), 2)}


def _replay(templates, visible):
    """Exercise the shipped matcher on samples, separately from static counts."""
    from .main_patches import compile_preload

    runtime = find_runtime()
    if runtime is None:
        return {'status': 'unavailable', 'reason': 'No V8 runtime'}
    # Only the repository's preload runs. Hub candidates are JSON strings.
    literals = [text for text in visible if not re.search(r'\{\d+\}', text)]
    samples = [rule['sample'] for rule in templates]
    script = compile_preload() + '\nconst probes = ' + json.dumps([literals, samples]) + r''';
const general = translator(bundled.exact, bundled.templates.filter(rule => !rule.scope));
const scopes = new Map();
for (const { scope } of bundled.templates) {
    if (scope && !scopes.has(scope)) {
        scopes.set(scope, translator({}, bundled.templates.filter(rule => rule.scope === scope), general));
    }
}
const outputs = probes[1].map((text, i) => (scopes.get(bundled.templates[i].scope) ?? general)(text));
process.stdout.write(JSON.stringify([probes[0].filter(s => general(s) !== s), outputs]));
'''
    process = run_node(runtime, ['-'], input=script.encode())
    if process.returncode:
        raise ValueError('Cannot replay dictionary samples: ' + process.stderr.decode(errors='replace'))
    changed, outputs = json.loads(process.stdout)
    changed = set(changed)
    failures = [rule['source'] for rule, output in zip(templates, outputs, strict=True)
                if output == rule['sample'] or ('expected' in rule and output != rule['expected'])]
    return {
        'status': 'V8', 'basis': 'text matcher with declared scopes, without DOM or attribute routing',
        'literal_display_changed': _audit_stats({s: visible[s] for s in literals}, changed.__contains__),
        'template_samples': len(samples), 'scoped_samples': sum('scope' in rule for rule in templates),
        'with_expected': sum('expected' in rule for rule in templates),
        'passed': len(samples) - len(failures), 'failures': failures,
    }


def audit(path=DEFAULT_LS_EXE, *, phase4_report=None):
    from .main_patches import VERSION

    exact, templates = load_dictionaries()
    corpus = extract_corpus(path)
    backend = extract_backend_corpus(path)
    template_sources = {rule['source'] for rule in templates}
    folded = defaultdict(set)
    for source, target in exact.items():
        folded[source.lower()].add(target)

    def matches(text):
        if re.search(r'\{\d+\}', text):
            return text in template_sources
        return text in exact or len(folded.get(text.lower(), ())) == 1

    def stats(counter):
        return _audit_stats(counter, matches)

    fields = sorted({field for counts in corpus.values() for field in counts})
    visible = Counter({text: sum(n for field, n in counts.items() if field not in IMMUTABLE_FIELDS)
                       for text, counts in corpus.items() if counts.keys() - IMMUTABLE_FIELDS})
    backend_counts = Counter({text: counts.total() for text, counts in (backend or {}).items()})
    dynamic = {text: count for text, count in visible.items() if re.search(r'\{\d+\}', text)}
    result = {'version': VERSION, 'hub_zip_sha256': HUB_SHA256,
              'dictionary': {'exact': len(exact), 'templates': len(templates)},
              'coverage_basis': 'static dictionary coverage, not measured DOM coverage',
              'display_literal_keys': stats({text: n for text, n in visible.items() if text not in dynamic}),
              'display_template_sources': stats(dynamic),
              'dynamic_needs_review': sorted(set(dynamic) - template_sources),
              'matcher_replay': _replay(templates, visible),
              'context_notes': ['Only the empty sidecar log placeholder is translated in pre', 'Basic auth requires an auth badge',
                                'Split nodes, protected slots and accessible names require DOM tests'],
              'all_candidates': stats({text: counts.total() for text, counts in corpus.items()}),
              'display_candidates': stats(visible),
              'display_frequency_ge_2': stats({text: n for text, n in visible.items() if n >= 2}),
              'backend_display_candidates': stats(backend_counts) if backend is not None else None,
              'frontend_and_backend_display': stats(visible + backend_counts) if backend is not None else None,
              'immutable_only': len(corpus) - len(visible),
              'by_field': {field: stats({text: counts[field] for text, counts in corpus.items() if field in counts})
                           for field in fields},
              'top_unmatched_display': [text for text in sorted(visible, key=lambda k: (-visible[k], k))
                                        if not matches(text)][:30]}
    if phase4_report is not None:
        report = json.loads(Path(phase4_report).read_text(encoding='utf-8'))
        rows = report['missing_ui']
        result['phase4_reference'] = {
            group: stats({row['text']: row['occurrence_count'] for row in rows if row['confidence'] == group})
            for group in ('confirmed', 'ui_candidate')
        }
    return result
