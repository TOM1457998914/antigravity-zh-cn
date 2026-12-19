"""Read and audit the pinned 2.42.0 Hub corpus without executing or exporting JS."""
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

HUB_START, HUB_END = 215832447, 229311064
LS_CONFIG_RANGE = (208945746, 209043914)
LS_CONFIG_SHA256 = '355907e5809d2064c1bda6a2a559dcfdae2eaf5558ab29ea2fdc62b0a5021bab'
# Version-pinned read-only locations for the Phase 4A Go string/length pairs.
LS_ERROR_STRINGS = {
    82299590: 'You have exhausted your quota on this model.',
    82378159: 'Your AI credits balance is too low to continue.',
    82936583: 'Our servers are experiencing high traffic right now, please try again in a minute.',
    82799045: 'There was a network issue connecting to the server, please try again.',
    83012214: "Your organization is out of prepaid AI credits. Contact your administrator to add more credits.",
}
HUB_SHA256 = 'b6f1d9615de1303f1d152b8a13c145d6611c61f8ebaf7800ef4c9c0df53d04e4'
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
        raise ValueError('Hub ZIP does not match the pinned Antigravity 2.42.0 payload')
    with ZipFile(BytesIO(blob)) as archive:
        messages = _read_messages(archive)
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
    return found, messages


def _hub_payload(path):
    path = Path(path).resolve()
    stat = path.stat()
    return _extract(path, stat.st_size, stat.st_mtime_ns)


def extract_corpus(path=DEFAULT_LS_EXE):
    """Return each de-duplicated UI candidate with its field occurrence counts."""
    return _hub_payload(path)[0]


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


# The pre-upgrade audit grouped these message IDs separately. Keep the baseline
# independent of dictionary edits so adding a translation cannot shrink the denominator.
_OUTSIDE_PRIORITY_BASELINE = frozenset('''
    1006144710795670375 1047120091321093217 1057831303379545183 1065007864334939736 108025876014238390
    1091948724025624869 1122027264684991081 112286737664324644 1146741886776636083 1166051593869153693
    1216823704189719192 1241490214643575375 1299089508594816627 1327533646801995037 134758751870557841
    1359991993804433265 1394873727806856263 155162461623755451 1583154545250885445 1632923550014651500
    1635215943455963013 1635808692879220967 1654083655070063053 1701753737284606349 1746745603518697234
    1750645763524792283 1799816428234833064 1929253339783866268 195520342163454371 1966696173005161541
    2065942752399165673 2071125598253538187 2187645062876627919 2187674723089693479 220936068066747336
    2238695415224803063 2462344323014611 25508412509166845 2557190327457863556 2564776593451136864
    2619824214903758383 2632771244962362615 2656785593861803943 267054046191535353 2674596708398110479
    2701481795787716935 2740638129873060329 2758011668564940734 2782587353070925035 2895392879726245310
    2958197414922509847 2963471798555820688 298050999648328703 2996220473546874539 3012716879624327607
    3053564250202401579 3141627389043093047 3183017851529575511 3203169740642409670 3217019794275282021
    321830803198260463 3243046395312326102 3396722842411525425 3424694271111938869 3532973229571872456
    3578398389163807654 3581997434799708618 3642604212148068828 3749309909332038401 3800413505092585357
    3833589599822799692 3881665400264399410 3907499297251464503 3936552624393593715 4014190527940817765
    4015780547729769198 4079594287807628203 4094951651927688407 4098906319850325789 4155443646538175866
    41689545867115845 4248454912103978004 4250766986602282554 4284534113413315748 4288834064861924677
    4308103272218863032 4325608764243678852 436240588038119089 4379445954808104120 4447234824533284902
    4448820531435423587 4452081546036104481 44848041783932997 4511144384788204957 4558428287863503458
    4587912076277146466 460504048456691654 4703038249449909408 4964195496644073600 5032227323049234762
    5051397220890870685 5085297516012792274 5085761502468524467 5149338840949550357 5352279500133179656
    5379519953568221615 5390427449355442136 541761274304816889 5452207740199802063 5468299295659500904
    5489795019106563383 5541829953407873583 5563929514117613236 559517386420690998 5619422618822686117
    5620619508136986070 5629213265963296877 5694643023493905321 5696981899281314975 5719921691448069845
    5770936348168749999 5977198312537370411 6067908367533625634 6119278723728687692 6283190872745949454
    6294541884471165967 6296885893234204114 6317483305845020346 6397928829968093734 6441268640121644408
    6469028885793772069 6471205566199529204 6485583923671095615 6542262698054790497 6642050535572530984
    6673917471690827852 6736527503486542821 6745705492409304767 6791978007467315177 682537407052234439
    6836468193372967959 6839861727448828547 6928005621415035996 6952576040911108940 6978072771466646380
    6996216950716080905 7004083050262287712 7016512659392900761 7066901605912377853 7075920574597886210
    7141185145128963636 7183461645390374783 7226052853795633887 7242822861320402123 725556407035082809
    7315026337879173992 7418767310888839589 7419935743466864718 743836580765242415 7631313678855570620
    7690474549779347707 7701554096211216168 7851209443648564315 7882798563269530297 7921546468274957285
    7930040152205166406 7938196058277084463 794852831667933469 8060086178738763545 8098657862661050713
    8206682976990711756 826623932151595193 8367208838211104325 8379342923196720841 8461484249174532974
    8461696956648827287 8488050248680726845 8507668496962338094 8528677691760274116 8547290248101061745
    8568365749417840489 8575164214502954738 8639185428391291108 8713235634687213374 8734561767833613398
    8734641294352948453 8776404282933753575 8786440753501393162 8921175874201095844 89740316244110418
    9055457228593416770 9179435522905831998 979333595904460552 984295646691838518 987817881130274839
'''.split())
# 2.42.0 keycaps, brand/protocol names and opaque slot combinations.
_CONTEXT_ONLY = frozenset('''
    1040379126566760046 1469555730932366167 1474309510546417362 1512413005271798432 2179472570233048987
    2225781481450505882 2368727351352380314 2390799116328359035 2426345017072156072 2969638700603913581
    3725721244596671476 373784612147030733 3986196995824589298 4242719783104552316 4282940852985394208
    445418605797687212 4934730828361031648 5018342129967992628 509331580362276914 6002072831052360801
    6740152623305411784 7057641715155280875 7875873623071324437 7878769154295307652 8180509404751312249
    8238718819382568143 872111303408979425 902130711502372928
'''.split())
_REVIEW_ATTRIBUTES = frozenset('''
    1024856119871541182 130350162965418562 1821234273201890605 2168145359142833715 373784612147030733
    3837374997212925921 4017027107572436279 4622801467395316426 4954995526837242520 5245060194236092715
    6002072831052360801 6917423027869121941 8709123157701291816 9201268549201151803
'''.split())
_SLOT = re.compile(r'\$([A-Z_0-9]+)\$|\{(\w+)\}')
_PLURAL = re.compile(r'(=\d+|other) \{((?:[^{}]|\{\w+\})*)\}')

_PLURAL_MARKER = re.compile(r',\s*plural\s*,')
_FLAT_PLURAL = re.compile(r'\{\w+, plural, (?:' + _PLURAL.pattern + r' )*' + _PLURAL.pattern + r'\}')


def _branches(text):
    if not _PLURAL_MARKER.search(text):
        return [('', text)]
    if not _FLAT_PLURAL.fullmatch(text):
        return []
    branches = _PLURAL.findall(text)
    selectors = [key for key, _ in branches]
    if 'other' not in selectors or len(set(selectors)) != len(selectors):
        return []
    return branches


def _read_messages(archive):
    def read(locale):
        table = json.loads(archive.read(f'i18n/{locale}.json'), object_pairs_hook=_unique_json)
        if not isinstance(table, dict) or not all(isinstance(row, dict) and isinstance(row.get('message'), str)
                                                  for row in table.values()):
            raise ValueError(f'Invalid Hub i18n/{locale}.json message table')
        return {key: row['message'] for key, row in table.items()}

    en, zh = read('en'), read('zh-CN')
    if en.keys() != zh.keys():
        raise ValueError('Hub i18n en/zh-CN message keys differ')
    return en, zh


def _message_probes(text):
    """Render the pinned flat ICU branches and preserve rich-text boundaries."""
    values = {'time': '9:00 AM', 'day_name': 'Monday', 'size': '2 MB', 'max_size': '5 MB',
              'max_total_size': '10 MB', 'shift_key': 'Shift', 'escape_key': 'Esc', 'url': 'https://example.org',
              'product_name': 'Antigravity', 'file_name': 'notes.txt', 'screen_name': 'Plugins',
              'mode': 'Planner', 'duration': '5m', 'conversation_summary': '2 active conversations',
              'active_phrase': '2 active conversations', 'archived_phrase': '1 archived conversation'}

    def slot(match):
        name = (match[1] or match[2]).lower()
        if name.startswith(('start_', 'end_')) and name not in ('start_line', 'end_line'):
            return '\0'
        if name in values:
            return values[name]
        if re.search('count|total|index|seconds|minutes|number|position|percent|^max_|^used|page_id|^current', name):
            return '2'
        return 'Orion'

    for selector, branch in _branches(text):
        count = selector[1:] if selector.startswith('=') else '2'
        values['formattedcount'] = count
        expanded = branch.replace('#', count) if selector else branch
        parts = [part for part in _SLOT.sub(slot, expanded).split('\0') if part]
        # Slot components may be siblings even without START/END markers.
        siblings = [part for part in _SLOT.sub(lambda m: '\0' + slot(m) + '\0', expanded).split('\0') if part]
        yield parts, siblings


def _official_stats(en, zh, templates, routes):
    same = {key for key in en if en[key] == zh[key]}
    priority = same - _OUTSIDE_PRIORITY_BASELINE - _CONTEXT_ONLY
    sources = {rule['source'] for rule in templates}
    matched = {}
    unsupported = []
    branch_count = 0
    for key, text in en.items():
        if _PLURAL_MARKER.search(text):
            branches = _branches(text)
            if not branches:
                unsupported.append(key)
                continue
            branch_count += len(branches)
        if key in routes:
            matched[key] = routes[key]
        elif '$' in text and ', plural,' not in text:
            numbers = iter(range(len(text)))
            if _SLOT.sub(lambda m: '{%d}' % next(numbers), text) in sources:
                matched[key] = 'template_source'

    def coverage(keys):
        hits = Counter(matched[key] for key in keys if key in matched)
        return {'total': len(keys), 'matched': hits.total(), 'percent': round(100 * hits.total() / max(len(keys), 1), 2),
                'by_rule': dict(hits)}

    dynamic = {key for key in priority if _SLOT.search(en[key]) or _PLURAL_MARKER.search(en[key])}
    return {'unsupported_icu': len(unsupported), 'unsupported_plural_ids': sorted(unsupported), 'plural_branches': branch_count,
            'total_messages': len(en), 'official_translated': len(en) - len(same),
            'official_same_as_en': len(same), 'same_as_en_priority_review': len(priority),
            'basis': 'Message IDs, all ICU branches, representative slots or template sources. DOM scopes not verified.',
            'same_as_en_fallback': coverage(same), 'english_fallback': coverage(en),
            'baseline_fallback': coverage(same - _OUTSIDE_PRIORITY_BASELINE),
            'context_only': coverage(same & _CONTEXT_ONLY),
            'priority_fallback': coverage(priority),
            'priority_groups': {'display': coverage(priority - dynamic), 'dynamic': coverage(dynamic),
                                'split': coverage({key for key in priority if '$START_' in en[key]}),
                                'attributes': coverage(priority & _REVIEW_ATTRIBUTES)},
            'priority_unmatched': sorted(en[key] for key in priority - matched.keys())}


def _replay(templates, visible, messages, routes):
    """Exercise the shipped matcher on samples, separately from static counts."""
    from .main_patches import compile_preload

    runtime = find_runtime()
    if runtime is None:
        return {'status': 'unavailable', 'reason': 'No V8 runtime'}
    # Only the repository's preload runs. Hub candidates are JSON strings.
    literals = [text for text in visible if not re.search(r'\{\d+\}', text)]
    samples = [rule['sample'] for rule in templates]
    probes = {key: list(_message_probes(text)) for key, text in messages.items()}
    script = compile_preload() + '\nconst probes = ' + json.dumps([literals, samples, probes]) + r''';
const general = translator(bundled.exact, bundled.templates.filter(rule => !rule.scope));
const scopes = new Map();
for (const { scope } of bundled.templates) {
    if (scope && !scopes.has(scope)) {
        scopes.set(scope, translator({}, bundled.templates.filter(rule => rule.scope === scope), general));
    }
}
const outputs = probes[1].map((text, i) => (scopes.get(bundled.templates[i].scope) ?? general)(text));
const attributeSources = new Set(bundled.attributes.map(rule => rule.en).filter(Boolean));
const hits = {};
function route([parts, siblings]) {
    const value = parts.join('');
    if ((parts.length > 1 && richTranslation(parts, general)) ||
        (siblings.length > 1 && richTranslation(siblings, general))) return 'split';
    if (attributeSources.has(value) || dynamicAuditAttributes.some(rule => rule.match.test(value))) return 'attribute';
    if (general(value) !== value) return Object.hasOwn(bundled.exact, value) ? 'exact' : 'matcher';
}
for (const [key, branches] of Object.entries(probes[2])) {
    const scoped = splitRenderSlots.find(rule => rule.messageId === key);
    if (scoped && branches.length === 1 && branches[0][0].join('') === scoped.text && scoped.translation !== scoped.text) {
        hits[key] = 'scoped_literal';
        continue;
    }
    const kinds = branches.map(route);
    if (kinds.length && kinds.every(Boolean)) hits[key] = kinds[0];
}
process.stdout.write(JSON.stringify([probes[0].filter(s => general(s) !== s), outputs, hits]));
'''
    process = run_node(runtime, ['-'], input=script.encode())
    if process.returncode:
        raise ValueError('Cannot replay dictionary samples: ' + process.stderr.decode(errors='replace'))
    changed, outputs, hits = json.loads(process.stdout)
    routes.update(hits)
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
    corpus, (en, zh) = _hub_payload(path)
    routes = {}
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
              'matcher_replay': _replay(templates, visible, en, routes),
              'official_i18n': _official_stats(en, zh, templates, routes),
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
