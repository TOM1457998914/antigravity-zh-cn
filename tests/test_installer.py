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
    archive.write_bytes(make_archive({'package.json': b'{"version":"2.39.0"}'}))
    with pytest.raises(ops.InstallerError, match='supported localization build'):
        ops.restore(app)
    assert ops.status(app).version == '2.39.0'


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
    archive.write_bytes(make_archive({'package.json': b'{"version":"2.39.0"}'}))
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


def test_factory_digest_is_not_a_prior_localization_build():
    assert ops.FACTORY_SHA256 not in ops.PRIOR_BUILD_SHA256S
    assert not ops.PRIOR_BUILD_SHA256S


def test_explicit_upgrade_from_prior_build_reuses_factory_backup(sandbox, monkeypatch):
    prior_sha = 'simulated-prior-build'
    app, archive, original = sandbox
    backup = archive.with_suffix('.asar.bak')
    old = rebuild_asar(original, {'dist/test.js': b'let priorBuild = true;'},
                       archive.with_name('app.asar.unpacked'))
    monkeypatch.setattr(ops, 'LOCAL_FACTORY', app)
    monkeypatch.setattr(ops, 'PRIOR_BUILD_SHA256S', (ops.PRIOR_BUILD_SHA256S - {prior_sha}) | {ops.digest(old)})
    archive.write_bytes(old)
    with pytest.raises(ops.InstallerError, match='pinned factory'):
        ops.apply(app, allow_live_install=True)
    backup.write_bytes(original)
    original_backup_time = backup.stat().st_mtime_ns
    with pytest.raises(ops.InstallerError, match='Protected local installation'):
        ops.apply(app)
    assert ops.apply(app, allow_live_install=True) == ops.digest(archive.read_bytes())
    assert archive.read_bytes() != old
    assert backup.stat().st_mtime_ns == original_backup_time
    archive.write_bytes(old)
    assert ops.restore(app, allow_live_install=True) == ops.digest(original)
    assert archive.read_bytes() == backup.read_bytes() == original
