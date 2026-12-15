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
import re
import stat
import subprocess
import sys
import tempfile

from .asar import AsarError, extract_file_bytes, read_asar_index, rebuild_asar, verify_asar_bytes
from .js_check import DEFAULT_APP_DIR, LOCAL_FACTORY, check_javascript
from .main_patches import FACTORY_SHA256, PRELOAD_PATH, VERSION, PatchMismatchError, archive_version, make_replacements

# Prior deterministic localization builds from the pinned 2.40.1 factory archive.
PRIOR_BUILD_SHA256S = frozenset({
    '6abadf15c53812597d33e4c9a0914a3f0b9c3d392563b6bbd6acffbbf32fae13',  # 0.3.1 release (1e8e3f3)
})
PROCESS_NAMES = frozenset({'antigravity.exe', 'language_server.exe'})
_RELEASE = r'[0-9]+\.[0-9]+\.[0-9]+'
_RETAINED = re.compile(rf'app\.asar\.(?:bak\.{_RELEASE}|corrupt)\.[0-9a-f]{{12}}(?:\.[0-9]+)?')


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
        resolved == live_resources or (resolved.parent == live_resources and (
            resolved.name in {'app.asar', 'app.asar.bak', '.antigravity-zh.lock'}
            or _RETAINED.fullmatch(resolved.name)
        ))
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


def _rollback(target, rollback, staged_info, observed, published, candidate, live_resources):
    image, expected = rollback
    _stopped()
    _write_target(target, live_resources=live_resources)
    _unchanged(image, expected)
    _ordinary(target)
    if published is not None and published != candidate:
        # A writer may have updated the same file in place, without a rename.
        # Never roll back over a different valid package or a second change.
        if target.read_bytes() not in (published, candidate):
            raise InstallerError(f'Published contents changed during operation: {target}')
        try:
            verify_asar_bytes(published)
        except AsarError:
            pass
        else:
            raise InstallerError(f'Unexpected valid archive at {target}')
    current = target.lstat()
    # A rename retains file identity. Refuse a different file, or any write
    # seen since the initial post-rename observation, even under our lock.
    if (observed is None or not staged_info.st_ino or not os.path.samestat(staged_info, observed)
            or not os.path.samestat(observed, current)
            or (observed.st_size, observed.st_mtime_ns) != (current.st_size, current.st_mtime_ns)):
        raise InstallerError(f'Published file changed during operation: {target}')
    os.replace(image, target)
    _unchanged(target, expected)


def _publish(target, data, *, create_only=False, before_commit=None, live_resources=None, rollback=None):
    _ordinary(target, optional=True)
    _write_target(target, live_resources=live_resources)
    with _stage(target, data, live_resources=live_resources) as staged:
        if before_commit:
            before_commit()
        _write_target(target, live_resources=live_resources)
        staged_info = staged.stat()
        if create_only:
            # On NTFS the hard-link publication is atomic and fails if a .bak exists.
            os.link(staged, target)
        else:
            os.replace(staged, target)
        observed = published = None
        try:
            observed = target.lstat()
            if not os.path.samestat(staged_info, observed):
                raise InstallerError(f'Published file identity changed: {target}')
            published = target.read_bytes()
            if digest(published) != digest(data):
                raise InstallerError(f'Published SHA-256 mismatch: {target}')
        except (OSError, InstallerError) as exc:
            if rollback is None:
                raise
            try:
                _rollback(target, rollback, staged_info, observed, published, data, live_resources)
            except (OSError, InstallerError, subprocess.SubprocessError) as failure:
                raise InstallerError(
                    f'{exc}。自动回滚未完成（{failure}）。请保留 app.asar.bak 并核对当前版本，'
                    '若主包缺失或损坏，请在完全退出应用后使用 restore --force-recovery。'
                ) from failure
            raise InstallerError(f'{exc}。已自动回滚到发布前的归档并复核 SHA-256。') from exc


def _retain(path, data, tag, live_resources):
    """Keep an independent, verified copy. Never replace a prior recovery file."""
    name = f'{path.name}.{tag}.{digest(data)[:12]}'
    if not _RETAINED.fullmatch(name):
        raise InstallerError(f'Invalid recovery filename: {name!r}')
    number = 0
    while True:
        retained = path.with_name(f'{name}.{number}' if number else name)
        if _ordinary(retained, optional=True):
            # A previous attempt may have stopped just after archiving. Reuse
            # only an independent, byte-identical copy, never an alias.
            if retained.stat().st_nlink == 1 and retained.read_bytes() == data:
                return retained
            number += 1
            continue
        try:
            _publish(retained, data, create_only=True, live_resources=live_resources)
        except FileExistsError:
            number += 1
            continue
        print(f'已另存 {path.name} 至 {retained}', file=sys.stderr)
        return retained


@contextmanager
def _lock(archive, *, live_resources=None):
    path = archive.with_name('.antigravity-zh.lock')
    _ordinary(path, optional=True)
    lock = _write_target(path, live_resources=live_resources)
    # Lock byte zero, even for an empty file. Closing the handle (including
    # process termination) releases ownership. File existence means nothing.
    with lock.open('a+b') as handle:
        handle.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError) as exc:
            raise InstallerError(f'Another operation holds the lock: {lock}') from exc
        if not os.path.samestat(os.fstat(handle.fileno()), lock.stat()):
            raise InstallerError(f'Lock file changed during acquisition: {lock}')
        try:
            yield
        finally:
            # Windows denies deletion while any competing handle is open.
            # On POSIX unlink under the lock and reject stale descriptors above.
            if os.name == 'nt':
                handle.close()
            try:
                lock.unlink(missing_ok=True)
            except PermissionError:
                pass  # Harmless residue, never used to decide ownership.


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
    target = _write_target(output)
    for path in (source.absolute(), source.resolve()):
        archive = path.with_suffix('') if path.name.lower().endswith('.asar.bak') else path
        if target in (archive, archive.with_name(archive.name + '.bak')):
            raise InstallerError('Build output must differ from source and backup')
        if target.is_relative_to(archive.with_name(archive.name + '.unpacked').resolve()):
            raise InstallerError('Build output inside source sidecar')
    if unpacked_dir is not None and target.is_relative_to(Path(unpacked_dir).resolve()):
        raise InstallerError('Build output inside explicit sidecar')
    if os.path.lexists(output):
        raise InstallerError(f'Build output already exists: {output}')
    original = source.read_bytes()
    sidecar = _sidecar_for(source, unpacked_dir, read_asar_index(original))
    candidate = _candidate(original, sidecar)
    _publish(output, candidate, create_only=True)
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


def _previous_version(data):
    try:
        version = archive_version(data)
        # The installed sidecar now belongs to the new release. Check all
        # packed bytes and require integrity metadata even for external entries.
        verify_asar_bytes(data, require_integrity=True)
    except (AsarError, PatchMismatchError) as exc:
        raise InstallerError(f'Invalid previous backup: {exc}') from exc
    if not isinstance(version, str) or not re.fullmatch(_RELEASE, version) or version == VERSION:
        raise InstallerError(f'Expected the SHA-256 pinned factory archive for {VERSION} or a valid previous backup')
    return version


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
        previous = None
        if has_backup and current_sha == FACTORY_SHA256 and digest(original) != FACTORY_SHA256:
            previous, original = original, current
        sidecar = _sidecar_for(archive, None, read_asar_index(original))
        _factory(original, sidecar)
        if previous is not None:
            version = _previous_version(previous)
            previous_sha = digest(previous)
        candidate = _candidate(original, sidecar)
        candidate_sha = digest(candidate)
        if current_sha == candidate_sha and has_backup:
            return candidate_sha
        if current_sha != FACTORY_SHA256 and not (has_backup and current_sha in PRIOR_BUILD_SHA256S):
            raise InstallerError('Current archive does not match a supported factory or localization build')
        if not has_backup or previous is not None:
            if previous is not None:
                _stopped()
                _unchanged(archive, current_sha)
                _unchanged(backup, previous_sha)
                retained = _retain(backup, previous, version, live_resources)

            def confirm_backup():
                _stopped()
                _unchanged(archive, current_sha)
                if previous is not None:
                    _unchanged(backup, previous_sha)
                    _unchanged(retained, previous_sha)

            _publish(backup, original, create_only=not has_backup, before_commit=confirm_backup,
                     live_resources=live_resources)

        def confirm_apply():
            _stopped()
            _unchanged(archive, current_sha)
            _unchanged(backup, FACTORY_SHA256)

        # A supported earlier localization can differ from the factory backup.
        with _stage(archive, current, live_resources=live_resources) as image:
            _publish(archive, candidate, before_commit=confirm_apply, live_resources=live_resources,
                     rollback=(image, current_sha))
        return candidate_sha


def restore(app_dir=DEFAULT_APP_DIR, *, allow_live_install: bool = False, force_recovery: bool = False) -> str:
    archive, live_resources = _transition_target(app_dir, allow_live_install)
    backup = archive.with_suffix('.asar.bak')
    _stopped()
    with _lock(archive, live_resources=live_resources):
        _ordinary(backup)
        original = backup.read_bytes()
        sidecar = _sidecar_for(archive, None, read_asar_index(original))
        _factory(original, sidecar)
        existing_sha = retained = None
        if _ordinary(archive, optional=True):
            try:
                existing = archive.read_bytes()
            except OSError as exc:
                raise InstallerError(
                    f'Current archive is unreadable: {exc}. Restore file access before using '
                    'restore --force-recovery so the archive can be identified and retained.'
                ) from exc
            existing_sha = digest(existing)
            if existing_sha == FACTORY_SHA256:
                return FACTORY_SHA256
            try:
                version = archive_version(existing)
                if version != VERSION:
                    raise InstallerError(f'Refusing to replace version {version} with a {VERSION} backup')
                verify_asar_bytes(existing)
            except (PatchMismatchError, AsarError) as exc:
                if force_recovery is not True:
                    raise InstallerError('Current archive is unreadable. Use restore --force-recovery '
                                         'to retain the damaged file and restore the factory archive.') from exc
                _stopped()
                _unchanged(archive, existing_sha)
                retained = _retain(archive, existing, 'corrupt', live_resources)
            else:
                if (existing_sha not in PRIOR_BUILD_SHA256S
                        and existing_sha != digest(_candidate(original, sidecar, check=False))):
                    target = 'live archive' if live_resources is not None else 'archive'
                    raise InstallerError(f'Current {target} does not match a supported localization build')
        elif live_resources is not None and force_recovery is not True:
            raise InstallerError('Current live archive is missing. Use restore --force-recovery to recover it.')

        def confirm_restore():
            _factory(original, sidecar)
            _stopped()
            _unchanged(backup, FACTORY_SHA256)
            if existing_sha is not None:
                if retained is not None:
                    _unchanged(retained, existing_sha)
                _unchanged(archive, existing_sha)
            elif _ordinary(archive, optional=True):
                raise InstallerError(f'File appeared during operation: {archive}')

        _publish(archive, original, create_only=existing_sha is None, before_commit=confirm_restore,
                 live_resources=live_resources)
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
    index = verify_asar_bytes(data, sidecar, require_integrity=True)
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
        'syntax_level': 'tree-sitter-only' if backend == 'tree-sitter' else 'v8',
    }
