import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

from antigravity_zh_cn import installer as ops


ROOT = Path(__file__).resolve().parents[1]
APPLY = '一键安装汉化.bat'
RESTORE = '一键还原英文.bat'
STATUS = '查看状态.bat'
BUILD = '生成离线补丁包.bat'


@pytest.mark.parametrize('name', (APPLY, RESTORE, STATUS, BUILD))
def test_launcher_is_ascii_crlf(name):
    data = (ROOT / name).read_bytes()
    assert data.isascii()
    assert data.endswith(b'\r\n')
    assert b'\n' not in data.replace(b'\r\n', b'')
    assert b'\r' not in data.replace(b'\r\n', b'')


@pytest.fixture
def run_cmd936(tmp_path):
    if os.name != 'nt':
        pytest.skip('Requires Windows cmd.exe')
    env = os.environ.copy()
    uv = Path(env['USERPROFILE']) / '.local/bin/uv.exe'
    if not uv.is_file() and not shutil.which('uv.exe'):
        pytest.skip('Requires uv.exe')

    def run(launcher, *, response='', argument=None, isolated_appdata=None, expected_code=0):
        child_env = env | {'UV_PROJECT': str(ROOT)}
        if isolated_appdata is not None:
            child_env['LOCALAPPDATA'] = str(isolated_appdata)
        command = f'"{env["COMSPEC"]}" /d /v:off /c chcp 936 >nul && "{launcher}"'
        if argument is not None:
            command += f' "{argument}"'
        proc = subprocess.run(command, cwd=tmp_path, env=child_env, input=response.encode('utf-8'),
                              capture_output=True, timeout=120)
        output = proc.stdout.decode('utf-8')
        assert proc.stderr == b'', proc.stderr
        assert 'is not recognized' not in output.lower()
        assert proc.returncode == expected_code, output
        return output

    return run


@pytest.mark.parametrize('name', (APPLY, RESTORE))
@pytest.mark.parametrize('use_argument', (False, True))
def test_launcher_cancels_under_cmd936(run_cmd936, tmp_path, name, use_argument):
    local = tmp_path / '隔离 & data'
    local.mkdir()
    target = local / '副本 & clone' if use_argument else local / 'Programs/Antigravity'
    out = run_cmd936(ROOT / name, isolated_appdata=local, expected_code=1,
                     argument=target if use_argument else None, response='NO\n' if use_argument else '\nNO\n')
    assert ('默认安装目录' in out) == (not use_argument)
    assert f'本次操作目录：{target}' in out
    assert '继续操作请输入 YES' in out
    assert '操作已取消。' in out
    assert not target.exists()


@pytest.mark.parametrize('delivery', ('dragged', 'argument', 'trailing_backslash'))
def test_status_launcher_paths_under_cmd936(run_cmd936, sandbox, tmp_path, delivery):
    app, _, original = sandbox
    clone = tmp_path / '中文 & clone (copy)!'
    app.rename(clone)
    local = tmp_path / 'isolated-appdata'
    local.mkdir()
    if delivery == 'dragged':
        out = run_cmd936(ROOT / STATUS, isolated_appdata=local, response=f'  "{clone}"  \n')
    else:
        path = str(clone) + ('\\' if delivery == 'trailing_backslash' else '')
        out = run_cmd936(ROOT / STATUS, isolated_appdata=local, argument=path)
        assert '默认安装目录' not in out
    assert f'本次操作目录：{clone}' in out
    status, _ = json.JSONDecoder().raw_decode(out[out.index('{'):])
    assert status['sha256'] == ops.digest(original)
    assert status['version'] == '2.39.0'


def test_build_launcher_under_cmd936(run_cmd936, real_archive, tmp_path):
    # Run the actual launcher from a temporary copy so its output stays in pytest's sandbox.
    folder = tmp_path / '离线补丁 & output'
    folder.mkdir()
    launcher = folder / BUILD
    shutil.copyfile(ROOT / BUILD, launcher)
    out = run_cmd936(launcher)
    result, _ = json.JSONDecoder().raw_decode(out[out.index('{'):])
    candidate = folder / 'antigravity-2.39.0-zh-cn.asar'
    try:
        assert result == {'sha256': ops.digest(candidate.read_bytes())}
        assert result['sha256'] != ops.digest(real_archive.read_bytes())
    finally:
        candidate.unlink(missing_ok=True)
