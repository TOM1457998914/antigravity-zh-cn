"""Parse JS without executing app code, including scripts embedded in HTML."""
from __future__ import annotations

from functools import lru_cache
from html.parser import HTMLParser
import mmap
import os
from pathlib import Path
import re
import shutil
import subprocess

from tree_sitter import Language, Parser
import tree_sitter_javascript

_JS = Language(tree_sitter_javascript.language())
DEFAULT_APP_DIR = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData/Local')) / 'Programs/Antigravity'
LOCAL_FACTORY = DEFAULT_APP_DIR
_FUSE_SENTINEL = b'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
HTML_SOURCES = frozenset(f'dist/{name}.js' for name in (
    'loadingOverlay', 'provisionSplash', 'cablev2', 'ideInstall/wizardHtml',
    'remote/disconnectedPage', 'remote/signInCallback', 'remote/sshPrompts',
))


class JavaScriptError(ValueError):
    """Invalid or unverifiable JS source."""


def run_node(runtime, args, *, input=None, timeout=10):
    executable, electron = runtime
    env = {k: v for k, v in os.environ.items() if k.upper() not in {
        'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_V8_COVERAGE',
    }}
    if electron:
        env['ELECTRON_RUN_AS_NODE'] = '1'
    return subprocess.run([str(executable), *args], input=input, capture_output=True,
                          env=env, timeout=timeout,
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)


def _electron_run_as_node_enabled(exe):
    # Check Electron's fuse wire before invoking any GUI executable; if it
    # cannot be positively identified, use the alternate syntax backend.
    try:
        with exe.open('rb') as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as view:
            index = view.find(_FUSE_SENTINEL)
            if index == -1 or view.find(_FUSE_SENTINEL, index + 1) != -1:
                return False
            offset = index + len(_FUSE_SENTINEL)
            wire = view[offset:offset + 3]
            return len(wire) == 3 and wire[0] == 1 and wire[1] >= 1 and wire[2] == ord('1')
    except (OSError, ValueError):
        return False


@lru_cache(maxsize=1)
def find_runtime():
    # The factory executable is the only Electron binary probed. A custom
    # installation target is input data. Its .exe is never executed.
    standalone = shutil.which('node')
    candidates = [(Path(standalone), False)] if standalone else []
    candidates.append((LOCAL_FACTORY / 'Antigravity.exe', True))
    for exe, electron in candidates:
        if not exe.is_file() or (electron and not _electron_run_as_node_enabled(exe)):
            continue
        try:
            result = run_node((exe, electron), ['-e', 'process.stdout.write("AG_NODE_OK")'], timeout=3)
            if result.returncode == 0 and result.stdout == b'AG_NODE_OK':
                return exe, electron
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


def parse(source: bytes, name: str):
    try:
        source.decode('utf-8')
    except UnicodeDecodeError as exc:
        raise JavaScriptError(f'{name}: invalid UTF-8') from exc
    root = Parser(_JS).parse(source).root_node
    if root.has_error:
        error = root
        while error.type != 'ERROR' and not error.is_missing:
            child = next((child for child in error.children if child.has_error or child.is_missing), None)
            if child is None:
                break
            error = child
        raise JavaScriptError(f'{name}:{error.start_point.row + 1}:{error.start_point.column + 1}: JS syntax error')
    return root


class _Scripts(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.scripts = []
        self.current = None
        self.script_open = False

    def handle_starttag(self, tag, attrs):
        props = dict(attrs)
        if tag == 'script':
            self.script_open = True
            script_type = (props.get('type') or '').strip().lower()
            if not props.get('src') and script_type in {
                '', 'text/javascript', 'application/javascript', 'module',
            }:
                self.current = []
                self.module = script_type == 'module'
        for key, value in attrs:
            if key.startswith('on') and value:
                self.scripts.append((f'function handler(event) {{\n{value}\n}}', False))

    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag == 'script':
            self.script_open = False
            if self.current is not None:
                self.scripts.append((''.join(self.current), self.module))
                self.current = None


_ESCAPE = re.compile(r'\\(?:\r?\n|u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)', re.S)


def _cook(value):
    def escape(match):
        token = match[0][1:]
        if token.startswith('u{'):
            return chr(int(token[2:-1], 16))
        if len(token) > 1 and token[0] in 'ux':
            return chr(int(token[1:], 16))
        return {'n': '\n', 'r': '\r', 't': '\t', 'b': '\b', 'f': '\f', 'v': '\v',
                '0': '\0', '\n': '', '\r\n': ''}.get(token, token)
    return _ESCAPE.sub(escape, value)


def _template(node, source):
    start = node.start_byte + 1
    chunks = []
    for child in node.named_children:
        if child.type == 'template_substitution':
            chunks.append(_cook(source[start:child.start_byte].decode()))
            chunks.append('0')  # Valid literal for the selected interpolation sites.
            start = child.end_byte
    chunks.append(_cook(source[start:node.end_byte - 1].decode()))
    return ''.join(chunks)


def embedded_scripts(source, name, root):
    if name not in HTML_SOURCES:
        return {}
    found = {}
    pending = [root]
    while pending:
        node = pending.pop()
        if node.type == 'template_string':
            raw = source[node.start_byte:node.end_byte].lower()
            parent = node.parent
            if b'<script' in raw or b'<!doctype html' in raw:
                parser = _Scripts()
                parser.feed(_template(node, source))
                parser.close()
                if parser.script_open:
                    raise JavaScriptError(f'{name}: unclosed HTML script')
                for i, (script, module) in enumerate(parser.scripts):
                    mode = 'module' if module else 'script'
                    found[f'{name}#html:{node.start_byte}:{i + 1}:{mode}'] = script.encode()
            if parent is not None and parent.type == 'arguments' and parent.parent.type == 'call_expression':
                callee = parent.parent.child_by_field_name('function')
                if callee and source[callee.start_byte:callee.end_byte].endswith(b'.executeJavaScript'):
                    found[f'{name}#execute:{node.start_byte}'] = _template(node, source).encode()
        pending.extend(reversed(node.named_children))
    return found


def check_javascript(sources, *, native_check=True, package_modes=None):
    runtime = find_runtime() if native_check else None
    scripts = {}
    for name, data in sources.items():
        if runtime is None or name in HTML_SOURCES:
            root = parse(data, name)
            scripts.update(embedded_scripts(data, name, root))
    if runtime is None:
        for name, data in scripts.items():
            parse(data, name)
        return 'tree-sitter'
    # --check only parses. JS is handed over stdin and never loaded/executed.
    for name, data in {**sources, **scripts}.items():
        args = ['--check']
        if name.endswith('.mjs'):
            mode = 'module'
        elif name.endswith('.cjs'):
            mode = 'commonjs'
        elif '#' in name:
            mode = 'module' if name.endswith(':module') else 'commonjs'
        else:
            mode = (package_modes or {}).get(name, 'commonjs')
        args.append(f'--input-type={mode}')
        try:
            result = run_node(runtime, [*args, '-'], input=data)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise JavaScriptError(f'{name}: Node --check failed: {exc}') from exc
        if result.returncode:
            detail = result.stderr.decode('utf-8', errors='replace').strip()
            raise JavaScriptError(f'{name}: Node --check exited {result.returncode}\n{detail}')
    return 'Electron/V8 --check' if runtime[1] else 'Node/V8 --check'
