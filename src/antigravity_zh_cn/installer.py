"""Read-only build and guarded, same-volume archive transitions."""
from __future__ import annotations

from contextlib import contextmanager
import csv
from dataclasses import dataclass
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile

from .asar import extract_file_bytes, read_asar_index, rebuild_asar, verify_asar_bytes
from .js_check import DEFAULT_APP_DIR, LOCAL_FACTORY, check_javascript
from .main_patches import FACTORY_SHA256, PRELOAD_PATH, VERSION, PatchMismatchError, archive_version, make_replacements

# Prior deterministic localization builds from the pinned 2.39.0 factory archive.
PRIOR_BUILD_SHA256S = frozenset()
PROCESS_NAMES = frozenset({'antigravity.exe', 'language_server.exe'})


class InstallerError(RuntimeError):
    """A safety condition failed or the installation is not supported."""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def running_processes() -> tuple[str, ...]:
    if os.name != 'nt':
        raise InstallerError('Process safety check requires Windows')
    exe = Path(os.environ['SystemRoot']) / 'System32/tasklist.exe'
    result = subprocess.run([str(exe), '/FO', 'CSV', '/NH'], capture_output=True, text=True,
                            errors='replace', creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
    if result.returncode:
        raise InstallerError(f'tasklist failed ({result.returncode})')
    rows = [row for row in csv.reader(io.StringIO(result.stdout)) if row]
    if not rows or any(len(row) != 5 or not row[1].isdigit() for row in rows):
        raise InstallerError('Cannot safely interpret the Windows process list')
    return tuple(sorted({row[0].lower() for row in rows if row[0].lower() in PROCESS_NAMES}))


def _stopped():
    processes = running_processes()
    if processes:
        raise InstallerError(f'请先完全退出正在运行的进程（检查右下角托盘图标并右键退出，或结束后台进程）：{", ".join(processes)}')


def _write_target(path: Path, *, live_resources: Path | None = None) -> Path:
    resolved = path.resolve()
    protected = LOCAL_FACTORY.resolve()
    lexical = Path(os.path.abspath(path))
    factory_path = Path(os.path.abspath(LOCAL_FACTORY))
    protected_mounts = (protected, factory_path, DEFAULT_APP_DIR.resolve(), Path(os.path.abspath(DEFAULT_APP_DIR)))
    protected_path = any(lexical.is_relative_to(root) or resolved.is_relative_to(root) for root in protected_mounts)
    if protected_path and (live_resources is None or resolved != lexical or not (
        resolved == live_resources or (resolved.parent == live_resources and resolved.name in {
            'app.asar', 'app.asar.bak', '.antigravity-zh.lock',
        })
    )):
        raise InstallerError(f'Protected local installation (read-only without --allow-live-install): {resolved}')
    return resolved


def _transition_target(app_dir, allow_live_install):
    archive = default_source(app_dir)
    app = Path(app_dir).resolve()
    live_resources = None
    if allow_live_install is True and app in {LOCAL_FACTORY.resolve(), DEFAULT_APP_DIR.resolve()}:
        live_resources = app / 'resources'
        # A junction out of the app or an aliased archive must never inherit permission.
        if live_resources.resolve() != live_resources or (live_resources / archive.name).resolve() != live_resources / archive.name:
            raise InstallerError(f'Non-canonical live resources: {live_resources}')
        archive = live_resources / archive.name
    _write_target(archive, live_resources=live_resources)
    _ordinary(archive, optional=True)
    return archive.resolve(), live_resources


def _ordinary(path: Path, *, optional=False):
    try:
        info = path.lstat()
    except FileNotFoundError:
        if optional:
            return False
        raise
    if not stat.S_ISREG(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise InstallerError(f'Expected an ordinary file: {path}')
    return True


def default_source(app_dir=DEFAULT_APP_DIR) -> Path:
    return Path(app_dir) / 'resources/app.asar'


def _sidecar_for(archive, explicit, index):
    if not any('offset' not in meta for meta in index.entries.values()):
        return None
    name = archive.name.removesuffix('.bak') if archive.name.endswith('.asar.bak') else archive.name
    sidecar = Path(explicit) if explicit is not None else archive.with_name(name + '.unpacked')
    if not sidecar.is_dir():
        raise InstallerError(f'Unpacked directory is required: {sidecar} (or use --unpacked-dir)')
    return sidecar


def _factory(data, sidecar):
    if archive_version(data) != VERSION or digest(data) != FACTORY_SHA256:
        raise InstallerError(f'Expected the SHA-256 pinned factory archive for {VERSION}')
    verify_asar_bytes(data, sidecar, require_integrity=True)


def _candidate(data, sidecar, *, check=True):
    replacements, additions = make_replacements(data)
    candidate = rebuild_asar(data, replacements, sidecar, additions=additions)
    verify_asar_bytes(candidate, sidecar, require_integrity=True)
    if check:
        check_javascript(replacements | additions)
    return candidate


@contextmanager
def _stage(target, data, *, live_resources=None):
    parent = _write_target(target.parent, live_resources=live_resources)
    with tempfile.NamedTemporaryFile(dir=parent, prefix=f'.{target.name}.', suffix='.tmp', delete=False) as handle:
        staged = Path(handle.name)
        try:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            if digest(staged.read_bytes()) != digest(data):
                raise InstallerError(f'Staged SHA-256 mismatch: {target}')
            yield staged
        finally:
            handle.close()
            staged.unlink(missing_ok=True)


def _publish(target, data, *, create_only=False, before_commit=None, live_resources=None):
    _ordinary(target, optional=True)
    _write_target(target, live_resources=live_resources)
    with _stage(target, data, live_resources=live_resources) as staged:
        if before_commit:
            before_commit()
        _write_target(target, live_resources=live_resources)
        if create_only:
            # On NTFS the hard-link publication is atomic and fails if a .bak exists.
            os.link(staged, target)
        else:
            os.replace(staged, target)
        if digest(target.read_bytes()) != digest(data):
            raise InstallerError(f'Published SHA-256 mismatch: {target}')


@contextmanager
def _lock(archive, *, live_resources=None):
    lock = _write_target(archive.with_name('.antigravity-zh.lock'), live_resources=live_resources)
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise InstallerError(f'Another operation holds the lock: {lock}') from exc
    try:
        os.close(fd)
        yield
    finally:
        lock.unlink()


def factory_source(app_dir=DEFAULT_APP_DIR) -> Path:
    archive = default_source(app_dir)
    backup = archive.with_suffix('.asar.bak')
    if archive.is_file() and digest(archive.read_bytes()) == FACTORY_SHA256:
        return archive
    if _ordinary(backup, optional=True) and digest(backup.read_bytes()) == FACTORY_SHA256:
        return backup
    return archive  # The builder verifies the factory hash and fails closed.


def build(output, source_asar=None, unpacked_dir=None) -> str:
    source = Path(source_asar) if source_asar is not None else factory_source()
    output = Path(output)
    if _write_target(output) == source.resolve():
        raise InstallerError('Build output must differ from source')
    original = source.read_bytes()
    sidecar = _sidecar_for(source, unpacked_dir, read_asar_index(original))
    candidate = _candidate(original, sidecar)
    _publish(output, candidate)
    return digest(candidate)


@dataclass(frozen=True)
class Status:
    version: str
    sha256: str
    localization: str
    backup_exists: bool
    backup_factory: bool
    processes: tuple[str, ...]


def status(app_dir=DEFAULT_APP_DIR) -> Status:
    archive = default_source(app_dir)
    data = archive.read_bytes()
    index = read_asar_index(data)
    version = archive_version(data)
    sha = digest(data)
    backup = archive.with_suffix('.asar.bak')
    backup_exists = _ordinary(backup, optional=True)
    original = backup.read_bytes() if backup_exists else None
    backup_factory = original is not None and digest(original) == FACTORY_SHA256
    state = 'factory' if sha == FACTORY_SHA256 else 'unknown'
    if version == VERSION and backup_factory and sha in PRIOR_BUILD_SHA256S:
        state = 'localized'
    elif version == VERSION and PRELOAD_PATH in index.entries:
        state = 'localization-marker'
        if backup_factory:
            sidecar = _sidecar_for(archive, None, read_asar_index(original))
            if data == _candidate(original, sidecar, check=False):
                state = 'localized'
    return Status(version, sha, state, backup_exists, backup_factory, running_processes())


def _unchanged(path, expected):
    _ordinary(path)
    if digest(path.read_bytes()) != expected:
        raise InstallerError(f'File changed during operation: {path}')


def apply(app_dir=DEFAULT_APP_DIR, *, allow_live_install: bool = False) -> str:
    archive, live_resources = _transition_target(app_dir, allow_live_install)
    backup = archive.with_suffix('.asar.bak')
    _stopped()
    with _lock(archive, live_resources=live_resources):
        _ordinary(archive)
        current = archive.read_bytes()
        if archive_version(current) != VERSION:
            raise InstallerError(f'Only version {VERSION} is supported')
        current_sha = digest(current)
        has_backup = _ordinary(backup, optional=True)
        original = backup.read_bytes() if has_backup else current
        sidecar = _sidecar_for(archive, None, read_asar_index(original))
        _factory(original, sidecar)
        candidate = _candidate(original, sidecar)
        candidate_sha = digest(candidate)
        if current_sha == candidate_sha and has_backup:
            return candidate_sha
        if current_sha != FACTORY_SHA256 and not (has_backup and current_sha in PRIOR_BUILD_SHA256S):
            raise InstallerError('Current archive does not match a supported factory or localization build')
        if not has_backup:
            def confirm_backup():
                _unchanged(archive, current_sha)
                _stopped()
            _publish(backup, original, create_only=True, before_commit=confirm_backup, live_resources=live_resources)

        def confirm_apply():
            _unchanged(archive, current_sha)
            _unchanged(backup, FACTORY_SHA256)
            _stopped()

        _publish(archive, candidate, before_commit=confirm_apply, live_resources=live_resources)
        return candidate_sha


def restore(app_dir=DEFAULT_APP_DIR, *, allow_live_install: bool = False) -> str:
    archive, live_resources = _transition_target(app_dir, allow_live_install)
    backup = archive.with_suffix('.asar.bak')
    _stopped()
    with _lock(archive, live_resources=live_resources):
        _ordinary(backup)
        original = backup.read_bytes()
        sidecar = _sidecar_for(archive, None, read_asar_index(original))
        _factory(original, sidecar)
        existing = None
        if _ordinary(archive, optional=True):
            existing = archive.read_bytes()
            try:
                version = archive_version(existing)
            except PatchMismatchError as exc:
                raise InstallerError('Current archive is unreadable and cannot be identified') from exc
            if version != VERSION:
                raise InstallerError(f'Refusing to replace version {version} with a {VERSION} backup')
            if digest(existing) == FACTORY_SHA256:
                return FACTORY_SHA256
        existing_sha = digest(existing) if existing is not None else None
        if (live_resources is not None or existing is not None) and (
            existing_sha not in PRIOR_BUILD_SHA256S
            and existing_sha != digest(_candidate(original, sidecar, check=False))
        ):
            target = 'live archive' if live_resources is not None else 'archive'
            raise InstallerError(f'Current {target} does not match a supported localization build')

        def confirm_restore():
            if existing_sha is not None:
                _unchanged(archive, existing_sha)
            elif _ordinary(archive, optional=True):
                raise InstallerError(f'File appeared during operation: {archive}')
            _unchanged(backup, FACTORY_SHA256)
            _stopped()

        _publish(archive, original, before_commit=confirm_restore, live_resources=live_resources)
        return FACTORY_SHA256


def _package_modes(sources, data, index, sidecar):
    scopes = {}
    result = {}
    for path in sources:
        parts = path.split('/')[:-1]
        for depth in range(len(parts), -1, -1):
            if depth and parts[depth - 1] == 'node_modules':
                break
            manifest = '/'.join([*parts[:depth], 'package.json'])
            if manifest not in index.entries:
                continue
            if manifest not in scopes:
                content = extract_file_bytes(data, manifest, index, sidecar)
                metadata = json.loads(content)
                if not isinstance(metadata, dict):
                    raise InstallerError(f'{manifest}: expected a JSON object')
                scopes[manifest] = 'module' if metadata.get('type') == 'module' else 'commonjs'
            result[path] = scopes[manifest]
            break
    return result


def verify(archive, unpacked_dir=None):
    archive = Path(archive)
    data = archive.read_bytes()
    sidecar = _sidecar_for(archive, unpacked_dir, read_asar_index(data))
    index = verify_asar_bytes(data, sidecar)
    sources = {path: extract_file_bytes(data, path, index, sidecar) for path in index.entries
               if path.lower().endswith(('.js', '.mjs', '.cjs'))}
    backend = check_javascript(sources, package_modes=_package_modes(sources, data, index, sidecar))
    return {
        'sha256': digest(data),
        'files': len(index.entries),
        'unpacked': sum('offset' not in m for m in index.entries.values()),
        'without_integrity': sum('integrity' not in m for m in index.entries.values()),
        'javascript': len(sources),
        'syntax_backend': backend,
    }
