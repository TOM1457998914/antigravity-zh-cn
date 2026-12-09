import io
import json
import sys

import pytest

from antigravity_zh_cn import installer as ops
from antigravity_zh_cn.cli import main


def _stdin(monkeypatch, text):
    monkeypatch.setattr(sys, 'stdin', io.StringIO(text))


@pytest.mark.parametrize('target', ('default', 'dragged', 'unpaired_quote', 'positional', 'named'))
def test_interactive_status(sandbox, tmp_path, monkeypatch, capsys, target):
    app, _, original = sandbox
    app_dir = tmp_path / '中文 & clone'
    app.rename(app_dir)
    monkeypatch.setattr(ops, 'DEFAULT_APP_DIR', app_dir if target == 'default' else tmp_path / 'unused')
    extra = []
    if target == 'positional':
        extra = [str(app_dir)]
    elif target == 'named':
        extra = ['--app-dir', str(app_dir)]
    responses = {'default': '\n', 'dragged': f'  "{app_dir}"  \n', 'unpaired_quote': f'  "{app_dir}\n'}
    _stdin(monkeypatch, responses.get(target, ''))

    assert main(['status', '--interactive', *extra]) == 0
    out, err = capsys.readouterr()
    assert err == ''
    assert ('默认安装目录' in out) == (not extra)
    assert f'本次操作目录：{app_dir}' in out
    assert '请输入 YES' not in out
    assert json.loads(out[out.index('{'):])['sha256'] == ops.digest(original)


@pytest.mark.parametrize('command', ('apply', 'restore'))
@pytest.mark.parametrize('response', ('yes\n', ' YES\n', 'YES \n', '\n', ''))
def test_interactive_cancel(sandbox, monkeypatch, capsys, command, response):
    app, archive, original = sandbox
    monkeypatch.setattr(ops, 'DEFAULT_APP_DIR', app)

    def unexpected_operation(*args, **kwargs):
        pytest.fail('Cancellation must occur before calling the installer')

    monkeypatch.setattr(ops, command, unexpected_operation)
    _stdin(monkeypatch, '\n' + response)
    assert main([command, '--interactive']) == 1
    out, err = capsys.readouterr()
    assert err == ''
    for text in ('托盘图标', 'language_server.exe', '服务条款风险', '更新可能覆盖汉化', '操作已取消。'):
        assert text in out
    assert archive.read_bytes() == original
    assert not archive.with_suffix('.asar.bak').exists()


def test_interactive_apply_and_restore_with_yes(sandbox, monkeypatch, capsys):
    app, archive, original = sandbox
    # Protect the fixture as the default installation to exercise the real safety gate.
    monkeypatch.setattr(ops, 'DEFAULT_APP_DIR', app)
    _stdin(monkeypatch, '')
    assert main(['apply', '--app-dir', str(app)]) == 1
    assert '--allow-live-install' in capsys.readouterr().err

    _stdin(monkeypatch, '\nYES\n')
    assert main(['apply', '--interactive']) == 0
    out, err = capsys.readouterr()
    patched = archive.read_bytes()
    backup = archive.with_suffix('.asar.bak')
    assert err == ''
    assert json.loads(out[out.index('{'):]) == {'sha256': ops.digest(patched)}
    assert patched != original and backup.read_bytes() == original

    _stdin(monkeypatch, f' "{app}" \nYES\n')
    assert main(['restore', '--interactive']) == 0
    out, err = capsys.readouterr()
    assert err == ''
    assert json.loads(out[out.index('{'):]) == {'sha256': ops.digest(original)}
    assert archive.read_bytes() == backup.read_bytes() == original
