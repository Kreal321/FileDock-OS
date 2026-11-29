"""System Pool boot ordering and exact-owned legacy unit migration."""
import configparser
from pathlib import Path
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[2]
NAME = 'filedock-system-pool-loop.service'
LEGACY = '''# FileDock system pool loop device
[Unit]
Before=mnt-filedock-pools-00000000\\x2d0000\\x2d7000\\x2d8000\\x2d000000000001.mount
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/lib/filedock/filedock-core system-pool-loop
[Install]
WantedBy=multi-user.target
'''


def test_packaged_loop_helper_precedes_local_filesystems_without_basic_target_cycle():
    unit = configparser.ConfigParser(interpolation=None)
    unit.read(ROOT / 'packaging/systemd' / NAME)
    assert unit['Unit']['DefaultDependencies'] == 'no'
    assert unit['Unit']['After'] == 'local-fs-pre.target'
    assert 'basic.target' not in unit['Unit']['After']
    assert '/var/lib/filedock/system-pool' in unit['Unit']['RequiresMountsFor']
    assert '/usr/lib/filedock/filedock-core' in unit['Unit']['RequiresMountsFor']
    assert unit['Unit']['Conflicts'] == unit['Unit']['Before'] == 'shutdown.target'
    build = (ROOT / 'packaging/debian/build-packages.sh').read_text()
    assert f'packaging/systemd/{NAME}' in build
    source = (ROOT / 'core/crates/fd-storage/src/system_pool/image.rs').read_text()
    assert 'Path::new("/etc/systemd/system/filedock-system-pool-loop.service")' not in source


@pytest.mark.parametrize('customized', [False, True])
def test_postinst_migrates_only_exact_generated_helper(tmp_path, customized):
    system = tmp_path / 'etc/systemd/system'
    system.mkdir(parents=True)
    legacy = system / NAME
    text = LEGACY + ('\n# Administrator customization\n' if customized else '')
    legacy.write_text(text)
    wants = system / 'multi-user.target.wants'
    wants.mkdir()
    link = wants / NAME
    link.symlink_to(legacy)
    postinst = tmp_path / 'postinst'
    postinst.write_text((ROOT / 'packaging/debian/filedock-core.postinst').read_text()
                       .replace('/etc/systemd/system', str(system))
                       .replace('/etc/tmpfiles.d/filedock.conf', str(tmp_path / 'absent-override'))
                       .replace('/run/systemd/system', str(tmp_path / 'no-running-systemd')))
    result = subprocess.run([
        'bash', '-c',
        'systemd-sysusers() { :; }; systemd-tmpfiles() { :; }; . "$1" configure',
        'test', str(postinst),
    ], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert legacy.exists() == customized
    assert link.is_symlink() == customized
    if customized:
        assert legacy.read_text() == text
