import json

import pytest

from antigravity_zh_cn import installer as ops
from antigravity_zh_cn.asar import AsarError, extract_file_bytes, rebuild_asar
from antigravity_zh_cn.cli import main
from antigravity_zh_cn.js_check import JavaScriptError
from conftest import make_archive


def test_all_cli_commands(sandbox, tmp_path, capsys):
    app, archive, original = sandbox
    output = tmp_path / 'out.asar'
    sidecar = archive.with_name('app.asar.unpacked')
    assert main(['build', '--source-asar', str(archive), '--output', str(output)]) == 0
    sha = json.loads(capsys.readouterr().out)['sha256']
    assert archive.read_bytes() == original
    assert '你好' in extract_file_bytes(output.read_bytes(), 'dist/test.js').decode()
    assert main(['verify', '--asar', str(output), '--unpacked-dir', str(sidecar)]) == 0
    verified = json.loads(capsys.readouterr().out)
    assert verified['sha256'] == sha and verified['javascript'] == 3 and verified['unpacked'] == 1
    assert main(['status', '--app-dir', str(app)]) == 0
    assert json.loads(capsys.readouterr().out)['localization'] == 'factory'
    assert main(['apply', '--app-dir', str(app)]) == 0
    assert json.loads(capsys.readouterr().out)['sha256'] == sha
    backup = archive.with_suffix('.asar.bak')
    assert backup.read_bytes() == original
    assert ops.status(app).localization == 'localized' and ops.status(app).backup_factory
    stamp = archive.stat().st_mtime_ns
    assert ops.apply(app) == sha
    assert archive.stat().st_mtime_ns == stamp
    assert main(['restore', '--app-dir', str(app)]) == 0
    assert json.loads(capsys.readouterr().out)['sha256'] == ops.digest(original)
    assert archive.read_bytes() == backup.read_bytes() == original
    assert ops.restore(app) == ops.digest(original)
    assert not list(archive.parent.glob('.*.tmp'))
    assert not (archive.parent / '.antigravity-zh.lock').exists()


def test_blocks_bad_backup_and_running_process(sandbox, monkeypatch):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    modified = rebuild_asar(original, {'dist/test.js': b'let tampered = true;'})
    backup.write_bytes(modified)
    with pytest.raises(ops.InstallerError, match='pinned factory'):
        ops.apply(app)
    with pytest.raises(ops.InstallerError, match='pinned factory'):
        ops.restore(app)
    assert archive.read_bytes() == original and backup.read_bytes() == modified
    monkeypatch.setattr(ops, 'running_processes', lambda: ('language_server.exe',))
    assert ops.status(app).processes == ('language_server.exe',)
    with pytest.raises(ops.InstallerError, match=r'language_server\.exe'):
        ops.apply(app)
    with pytest.raises(ops.InstallerError, match=r'language_server\.exe'):
        ops.restore(app)


def test_apply_rechecks_before_publication(sandbox, monkeypatch):
    app, archive, original = sandbox
    processes = iter(((), (), ('antigravity.exe',)))
    monkeypatch.setattr(ops, 'running_processes', lambda: next(processes))
    with pytest.raises(ops.InstallerError, match='antigravity.exe'):
        ops.apply(app)
    assert archive.read_bytes() == original
    assert archive.with_suffix('.asar.bak').read_bytes() == original
    assert not list(archive.parent.glob('.*.tmp'))


def test_io_failure_keeps_original_and_backup(sandbox, monkeypatch):
    app, archive, original = sandbox

    def fail(*_):
        raise PermissionError('simulated replace failure')

    monkeypatch.setattr(ops.os, 'replace', fail)
    with pytest.raises(PermissionError, match='simulated'):
        ops.apply(app)
    assert archive.read_bytes() == original
    assert archive.with_suffix('.asar.bak').read_bytes() == original
    assert not list(archive.parent.glob('.*.tmp'))


def test_restore_rejects_unknown_archives_and_recovers_missing_clone(sandbox):
    app, archive, original = sandbox
    ops.apply(app)
    archive.write_bytes(b'corrupt')
    with pytest.raises(ops.InstallerError, match='unreadable'):
        ops.restore(app)
    unknown = rebuild_asar(original, {'dist/test.js': b'let unknown = true;'})
    archive.write_bytes(unknown)
    assert ops.status(app).localization == 'unknown'
    for operation in (ops.apply, ops.restore):
        with pytest.raises(ops.InstallerError, match='supported'):
            operation(app)
        assert archive.read_bytes() == unknown
    archive.unlink()
    assert ops.restore(app) == ops.digest(original)
    archive.write_bytes(make_archive({'package.json': b'{"version":"2.40.1"}'}))
    with pytest.raises(ops.InstallerError, match='supported localization build'):
        ops.restore(app)
    assert ops.status(app).version == '2.40.1'


def test_unknown_localization_marker_does_not_authorize_upgrade_or_restore(sandbox):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    backup.write_bytes(original)
    unknown = rebuild_asar(original, {}, additions={ops.PRELOAD_PATH: b'exports.unknown = true;'})
    archive.write_bytes(unknown)
    assert ops.status(app).localization == 'localization-marker'
    for operation in (ops.apply, ops.restore):
        with pytest.raises(ops.InstallerError, match='supported'):
            operation(app)
        assert archive.read_bytes() == unknown and backup.read_bytes() == original


def test_blocks_sidecar_tampering_and_build_source_output(sandbox, tmp_path):
    app, archive, original = sandbox
    with pytest.raises(ops.InstallerError, match='differ'):
        ops.build(archive, archive)
    sidecar = archive.with_name('app.asar.unpacked')
    (sidecar / 'external/test.js').write_bytes(b'let bad = 9;')
    with pytest.raises(AsarError):
        ops.build(tmp_path / 'out.asar', archive)
    with pytest.raises(AsarError):
        ops.apply(app)
    assert archive.read_bytes() == original
    assert not archive.with_suffix('.asar.bak').exists()


def test_write_guard_before_process_or_filesystem_mutation(sandbox, monkeypatch):
    app, archive, _ = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    monkeypatch.setattr(ops, 'running_processes', lambda: pytest.fail('Write guard must run first'))
    for action in (ops.apply, ops.restore):
        with pytest.raises(ops.InstallerError, match='Protected'):
            action(app)
    with pytest.raises(ops.InstallerError, match='Protected'):
        ops.build(archive.with_name('output.asar'), archive)
    assert list(archive.parent.glob('*.asar')) == [archive]


def test_verify_rejects_js_even_with_valid_hash(tmp_path):
    archive = tmp_path / 'syntax.asar'
    archive.write_bytes(make_archive({'good.js': b'const = ;'}))
    with pytest.raises(JavaScriptError):
        ops.verify(archive)


def test_verify_respects_package_module_scope(tmp_path):
    archive = tmp_path / 'syntax.asar'
    archive.write_bytes(make_archive({'package.json': b'{"type":"module"}', 'main.js': b'export default 1;'}))
    assert ops.verify(archive)['javascript'] == 1


@pytest.mark.parametrize('command', ('apply', 'restore'))
def test_explicit_live_flag_requires_stopped_processes(sandbox, monkeypatch, command):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    monkeypatch.setattr(ops, 'running_processes', lambda: ('antigravity.exe', 'language_server.exe'))
    with pytest.raises(ops.InstallerError, match=r'请先完全退出正在运行的进程.*托盘图标.*antigravity\.exe, language_server\.exe'):
        getattr(ops, command)(app, allow_live_install=True)
    assert archive.read_bytes() == original
    assert not archive.with_suffix('.asar.bak').exists()
    assert not (archive.parent / '.antigravity-zh.lock').exists()


def test_live_round_trip_cli_and_hash_gates(sandbox, monkeypatch, capsys, tmp_path):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    for mode in ('apply', 'restore'):
        with pytest.raises(ops.InstallerError, match='Protected local installation'):
            getattr(ops, mode)(app)
    with pytest.raises(ops.InstallerError, match='Protected local installation'):
        ops.build(archive, tmp_path / 'missing.asar')
    with pytest.raises(SystemExit) as error:
        main(['apply', '--app-dir', str(app), '--allow-live'])
    assert error.value.code == 2

    with pytest.raises(FileNotFoundError):
        ops.restore(app, allow_live_install=True)
    tampered = rebuild_asar(original, {'dist/test.js': b'let changed = true;'})
    archive.write_bytes(tampered)
    with pytest.raises(ops.InstallerError, match='pinned factory'):
        ops.apply(app, allow_live_install=True)
    assert not backup.exists()
    archive.write_bytes(original)
    backup.write_bytes(tampered)
    for mode in ('apply', 'restore'):
        with pytest.raises(ops.InstallerError, match='pinned factory'):
            getattr(ops, mode)(app, allow_live_install=True)
    backup.unlink()
    capsys.readouterr()

    assert main(['apply', '--app-dir', str(app), '--allow-live-install']) == 0
    patched = archive.read_bytes()
    assert json.loads(capsys.readouterr().out)['sha256'] == ops.digest(patched)
    assert patched != original and backup.read_bytes() == original
    archive.write_bytes(tampered)
    with pytest.raises(ops.InstallerError, match='Current live archive'):
        ops.restore(app, allow_live_install=True)
    assert archive.read_bytes() == tampered
    archive.write_bytes(make_archive({'package.json': b'{"version":"2.40.1"}'}))
    with pytest.raises(ops.InstallerError, match='supported localization build'):
        ops.restore(app, allow_live_install=True)
    archive.write_bytes(patched)
    assert main(['restore', '--app-dir', str(app), '--allow-live-install']) == 0
    assert json.loads(capsys.readouterr().out)['sha256'] == ops.digest(original)
    assert archive.read_bytes() == backup.read_bytes() == original
    assert not list(archive.parent.glob('.*.tmp'))
    assert not (archive.parent / '.antigravity-zh.lock').exists()


def test_live_rechecks_process_just_before_restore(sandbox, monkeypatch):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    ops.apply(app, allow_live_install=True)
    patched = archive.read_bytes()
    processes = iter(((), ('language_server.exe',)))
    monkeypatch.setattr(ops, 'running_processes', lambda: next(processes))
    with pytest.raises(ops.InstallerError, match=r'language_server\.exe'):
        ops.restore(app, allow_live_install=True)
    assert archive.read_bytes() == patched
    assert archive.with_suffix('.asar.bak').read_bytes() == original
    assert not list(archive.parent.glob('.*.tmp'))


def test_upgrade_retains_old_backup_and_retries_idempotently(sandbox, monkeypatch, capsys):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    backup = archive.with_suffix('.asar.bak')
    previous = rebuild_asar(original, {'package.json': b'{"version":"2.39.0"}'})
    backup.write_bytes(previous)
    collision = backup.with_name(f'{backup.name}.2.39.0.{ops.digest(previous)[:12]}')
    collision.write_bytes(b'keep me')
    patched = ops.apply(app, allow_live_install=True)
    retained = collision.with_name(collision.name + '.1')
    assert retained.name in capsys.readouterr().err
    assert retained.read_bytes() == previous and collision.read_bytes() == b'keep me'
    assert backup.read_bytes() == original and patched == ops.digest(archive.read_bytes())
    stamp = backup.stat().st_mtime_ns
    assert ops.apply(app, allow_live_install=True) == patched
    assert backup.stat().st_mtime_ns == stamp
    assert ops.restore(app, allow_live_install=True) == ops.digest(original)
    assert archive.read_bytes() == backup.read_bytes() == original
    assert retained.read_bytes() == previous
    assert set(backup.parent.glob('app.asar.bak.*')) == {collision, retained}


@pytest.mark.parametrize('bad', [
    b'corrupt', make_archive({'package.json': b'{}'}),
    make_archive({'package.json': b'{"version":"../escape"}'}),
    make_archive({'package.json': b'{"version":"2.40.1"}'}),
    make_archive({'package.json': b'{"version":"2.39.0"}', 'other': b'abc'})[:-1] + b'x',
])
def test_upgrade_rejects_unidentifiable_same_version_or_damaged_backup(sandbox, bad):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    backup.write_bytes(bad)
    with pytest.raises(ops.InstallerError):
        ops.apply(app)
    assert backup.read_bytes() == bad and archive.read_bytes() == original
    assert not list(backup.parent.glob('app.asar.bak.*'))


@pytest.mark.parametrize('failure', ['unknown-current', 'bad-sidecar', 'archive-failed'])
def test_upgrade_needs_verified_factory_and_successful_retention(sandbox, monkeypatch, failure):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    previous = rebuild_asar(original, {'package.json': b'{"version":"2.39.0"}'})
    backup.write_bytes(previous)
    if failure == 'unknown-current':
        archive.write_bytes(rebuild_asar(original, {'dist/test.js': b'let modified = 1;'}))
    elif failure == 'bad-sidecar':
        (archive.with_name('app.asar.unpacked') / 'external/test.js').write_bytes(b'damaged')
    else:
        def fail(*args):
            raise PermissionError('failed to retain')
        monkeypatch.setattr(ops.os, 'link', fail)
    current = archive.read_bytes()
    with pytest.raises((ops.InstallerError, AsarError, PermissionError)):
        ops.apply(app)
    assert backup.read_bytes() == previous and archive.read_bytes() == current
    assert not list(backup.parent.glob('app.asar.bak.*'))


@pytest.mark.parametrize('failure', ['damage', 'prior-build', 'read-error'])
def test_apply_rolls_back_exact_preimage_under_lock(sandbox, monkeypatch, failure):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    backup = archive.with_suffix('.asar.bak')
    if failure == 'prior-build':
        backup.write_bytes(original)
        prior = rebuild_asar(original, {'dist/test.js': b'let previous = true;'})
        monkeypatch.setattr(ops, 'PRIOR_BUILD_SHA256S', {ops.digest(prior)})
        archive.write_bytes(prior)
    before = archive.read_bytes()
    replace = ops.os.replace
    read = ops.Path.read_bytes
    published = []

    def publish(source, target):
        assert (archive.parent / '.antigravity-zh.lock').exists()
        replace(source, target)
        published.append(read(target))
        if len(published) == 1 and failure != 'read-error':
            target.write_bytes(b'corrupt')

    def readback(path):
        if path == archive and len(published) == 1 and failure == 'read-error':
            raise OSError('simulated read failure')
        return read(path)

    monkeypatch.setattr(ops.os, 'replace', publish)
    monkeypatch.setattr(ops.Path, 'read_bytes', readback)
    with pytest.raises(ops.InstallerError, match='已自动回滚'):
        ops.apply(app, allow_live_install=True)
    assert len(published) == 2 and published[0] != before and published[1] == before
    assert archive.read_bytes() == before and backup.read_bytes() == original
    assert not list(archive.parent.glob('.*.tmp'))
    assert not (archive.parent / '.antigravity-zh.lock').exists()


@pytest.mark.parametrize('failure', [
    'external-replace', 'external-write', 'external-valid', 'rollback-damaged', 'process-started',
])
def test_apply_refuses_unsafe_rollback_and_reports_recovery(sandbox, monkeypatch, failure):
    app, archive, original = sandbox
    replace = ops.os.replace
    calls = []
    external = make_archive({'package.json': b'{"version":"2.41.0"}'})

    def publish(source, target):
        calls.append(target)
        replace(source, target)
        if failure == 'external-replace':
            other = archive.with_name('other.asar')
            other.write_bytes(external)
            replace(other, target)
        elif failure == 'external-valid':
            target.write_bytes(external)
        else:
            target.write_bytes(b'bad')

    def processes():
        if calls and failure == 'external-write':
            archive.write_bytes(external)
        return ('antigravity.exe',) if calls and failure == 'process-started' else ()

    monkeypatch.setattr(ops.os, 'replace', publish)
    monkeypatch.setattr(ops, 'running_processes', processes)
    with pytest.raises(ops.InstallerError, match='自动回滚未完成.*restore --force-recovery'):
        ops.apply(app)
    assert len(calls) == (2 if failure == 'rollback-damaged' else 1)
    assert archive.read_bytes() == (external if failure.startswith('external') else b'bad')
    assert archive.with_suffix('.asar.bak').read_bytes() == original


@pytest.mark.parametrize('damage', ['missing', 'invalid-header', 'invalid-payload'])
def test_force_recovery_protected_clone(sandbox, monkeypatch, capsys, damage):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    backup = archive.with_suffix('.asar.bak')
    backup.write_bytes(original)
    args = ['restore', '--app-dir', str(app), '--allow-live-install']
    if damage == 'missing':
        archive.unlink()
    else:
        damaged = b'corrupt' if damage == 'invalid-header' else original[:-1] + b'x'
        archive.write_bytes(damaged)
    with pytest.raises(ops.InstallerError, match='Protected'):
        ops.restore(app, force_recovery=True)
    assert main(args) == 1
    assert '--force-recovery' in capsys.readouterr().err
    assert not list(archive.parent.glob('app.asar.corrupt*'))
    assert main([*args, '--force-recovery']) == 0
    assert json.loads(capsys.readouterr().out)['sha256'] == ops.digest(original)
    retained = list(archive.parent.glob('app.asar.corrupt.*'))
    assert [item.read_bytes() for item in retained] == ([] if damage == 'missing' else [damaged])
    assert archive.read_bytes() == backup.read_bytes() == original
    assert ops.restore(app, force_recovery=True, allow_live_install=True) == ops.digest(original)
    assert list(archive.parent.glob('app.asar.corrupt.*')) == retained


@pytest.mark.parametrize('failure', ['other-version', 'unknown-build', 'bad-backup', 'bad-sidecar'])
def test_force_recovery_keeps_version_backup_and_integrity_guards(sandbox, monkeypatch, failure):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    backup = archive.with_suffix('.asar.bak')
    backup.write_bytes(original)
    archive.write_bytes(b'damaged')
    if failure == 'other-version':
        archive.write_bytes(make_archive({'package.json': b'{"version":"2.41.0"}'}))
    elif failure == 'unknown-build':
        archive.write_bytes(rebuild_asar(original, {'dist/test.js': b'let unknown = 1;'}))
    elif failure == 'bad-backup':
        backup.write_bytes(rebuild_asar(original, {'dist/test.js': b'let tampered = true;'}))
    else:
        (archive.with_name('app.asar.unpacked') / 'external/test.js').write_bytes(b'damaged')
    current, saved = archive.read_bytes(), backup.read_bytes()
    with pytest.raises((ops.InstallerError, AsarError)):
        ops.restore(app, force_recovery=True, allow_live_install=True)
    assert archive.read_bytes() == current and backup.read_bytes() == saved
    assert not list(archive.parent.glob('app.asar.corrupt*'))


def test_upgrade_retry_after_interrupted_backup_publication(sandbox, monkeypatch):
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    previous = rebuild_asar(original, {'package.json': b'{"version":"2.39.0"}'})
    backup.write_bytes(previous)
    with monkeypatch.context() as patch:
        def fail(source, target):
            assert target == backup
            raise PermissionError('backup in use')
        patch.setattr(ops.os, 'replace', fail)
        with pytest.raises(PermissionError, match='backup in use'):
            ops.apply(app)
    assert archive.read_bytes() == original and backup.read_bytes() == previous
    retained, = backup.parent.glob('app.asar.bak.*')
    assert retained.read_bytes() == previous
    ops.apply(app)
    assert list(backup.parent.glob('app.asar.bak.*')) == [retained]
    assert backup.read_bytes() == original


@pytest.mark.parametrize('missing', [True, False])
def test_recovery_does_not_overwrite_new_arrival_or_changed_archive(sandbox, monkeypatch, missing):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    archive.with_suffix('.asar.bak').write_bytes(original)
    if missing:
        archive.unlink()
    else:
        archive.write_bytes(b'corrupt')
    new = make_archive({'package.json': b'{"version":"2.41.0"}'})
    calls = 0

    def processes():
        nonlocal calls
        calls += 1
        if calls == (2 if missing else 3):
            archive.write_bytes(new)
        return ()

    monkeypatch.setattr(ops, 'running_processes', processes)
    with pytest.raises(ops.InstallerError, match='during operation'):
        ops.restore(app, allow_live_install=True, force_recovery=True)
    assert archive.read_bytes() == new


def test_factory_digest_is_not_a_prior_localization_build():
    assert ops.FACTORY_SHA256 not in ops.PRIOR_BUILD_SHA256S


def test_upgrade_and_direct_restore_from_0_3_1_reuse_factory_backup(sandbox, monkeypatch):
    prior_sha = '6abadf15c53812597d33e4c9a0914a3f0b9c3d392563b6bbd6acffbbf32fae13'
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    old = rebuild_asar(original, {'dist/test.js': b'let priorBuild = true;'},
                       archive.with_name('app.asar.unpacked'), additions={ops.PRELOAD_PATH: b'exports.old = true;'})
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    # Give only the miniature 0.3.1 fixture the release digest, keeping the real allowlist.
    digest = ops.digest
    monkeypatch.setattr(ops, 'digest', lambda data: prior_sha if data == old else digest(data))
    archive.write_bytes(old)
    assert ops.status(app).localization == 'localization-marker'
    with pytest.raises(ops.InstallerError, match='pinned factory'):
        ops.apply(app, allow_live_install=True)
    backup.write_bytes(original)
    assert ops.status(app).localization == 'localized'
    original_backup_time = backup.stat().st_mtime_ns
    with pytest.raises(ops.InstallerError, match='Protected local installation'):
        ops.apply(app)
    assert ops.apply(app, allow_live_install=True) == ops.digest(archive.read_bytes())
    assert archive.read_bytes() != old
    assert ops.status(app).localization == 'localized'
    assert backup.stat().st_mtime_ns == original_backup_time
    archive.write_bytes(old)
    assert ops.restore(app, allow_live_install=True) == ops.digest(original)
    assert archive.read_bytes() == backup.read_bytes() == original
    assert backup.stat().st_mtime_ns == original_backup_time


def test_abandoned_empty_lock_does_not_block_apply_or_restore(sandbox):
    app, archive, original = sandbox
    lock = archive.with_name('.antigravity-zh.lock')
    lock.touch()
    ops.apply(app)
    lock.touch()
    ops.restore(app)
    assert archive.read_bytes() == original


def test_concurrent_lock_and_process_exit(sandbox):
    import subprocess
    import sys

    app, archive, original = sandbox
    child = '''
import os, sys
from pathlib import Path
from antigravity_zh_cn.installer import _lock
with _lock(Path(sys.argv[1])):
    print('locked', flush=True)
    sys.stdin.readline()
    os._exit(17)
'''
    with subprocess.Popen([sys.executable, '-c', child, str(archive)], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as proc:
        try:
            assert proc.stdout.readline().strip() == 'locked'
            for action in (ops.apply, ops.restore):
                with pytest.raises(ops.InstallerError, match='holds the lock'):
                    action(app)
            assert archive.read_bytes() == original
            assert not archive.with_suffix('.asar.bak').exists()
        finally:
            proc.communicate('\n', timeout=10)
    assert proc.returncode == 17
    assert archive.with_name('.antigravity-zh.lock').exists()
    with ops._lock(archive):
        pass


@pytest.mark.parametrize('field,reason', [('missing', 'missing SHA-256 integrity'), ('wrong', 'SHA-256 mismatch')])
def test_verify_requires_complete_integrity(tmp_path, capsys, field, reason):
    from antigravity_zh_cn.asar import _encode, _integrity

    archive = tmp_path / 'bad.asar'
    meta = {'offset': '0', 'size': 3}
    if field == 'wrong':
        meta['integrity'] = _integrity(b'bad')
    archive.write_bytes(_encode({'files': {'test.txt': meta}}, b'abc'))
    with pytest.raises(AsarError, match=reason):
        ops.verify(archive)
    assert main(['verify', '--asar', str(archive)]) == 1
    assert reason in capsys.readouterr().err


def test_verify_reports_fallback_and_v8_levels(tmp_path, monkeypatch):
    from antigravity_zh_cn import js_check

    archive = tmp_path / 'scope.asar'
    archive.write_bytes(make_archive({'scope.cjs': b'const a=1; const a=2;'}))
    if js_check.find_runtime():
        with pytest.raises(JavaScriptError, match='Node --check'):
            ops.verify(archive)
        archive.write_bytes(make_archive({'scope.cjs': b'const a=1;'}))
        assert ops.verify(archive)['syntax_level'] == 'v8'
    monkeypatch.setattr(js_check, 'find_runtime', lambda: None)
    archive.write_bytes(make_archive({'scope.cjs': b'const a=1; const a=2;'}))
    checked = ops.verify(archive)
    assert checked['syntax_level'] == 'tree-sitter-only'
    assert checked['syntax_backend'] == 'tree-sitter'


def test_build_refuses_backup_sidecar_and_existing_output(sandbox, tmp_path):
    _, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    sidecar = archive.with_name('app.asar.unpacked')
    for source, dest in [(archive, backup), (archive, sidecar / 'external/new.asar'),
                         (archive, tmp_path / 'external/new.asar')]:
        with pytest.raises(ops.InstallerError, match='backup|sidecar'):
            ops.build(dest, source, tmp_path / 'external')
        assert not dest.exists()
    backup.write_bytes(original)
    existing = tmp_path / 'candidate.asar'
    existing.write_bytes(b'keep')
    for source, dest in [(archive, backup), (backup, archive), (archive, existing),
                         (backup, sidecar / 'external/test.js')]:
        before = dest.read_bytes()
        with pytest.raises(ops.InstallerError, match='backup|sidecar|already exists'):
            ops.build(dest, source)
        assert dest.read_bytes() == before


def test_build_does_not_clobber_late_writer(sandbox, tmp_path, monkeypatch):
    _, archive, _ = sandbox
    target = tmp_path / 'candidate.asar'
    build_candidate = ops._candidate

    def race(*args):
        data = build_candidate(*args)
        target.write_bytes(b'other writer')
        return data

    monkeypatch.setattr(ops, '_candidate', race)
    with pytest.raises(FileExistsError):
        ops.build(target, archive)
    assert target.read_bytes() == b'other writer'
