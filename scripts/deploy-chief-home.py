#!/usr/bin/env python3
"""Reviewed one-time operator rollout for Chief's persistent home and scheduled commands
(docs/shell.md, docs/scheduled-routines.md, journal 215).

Migration 038 only adds columns. The Compose change mounts a new named volume at /home/chief
in the gateway and sets CHIEF_HOME to it; the gateway image creates that directory owned by
the user the gateway runs as. After the gateway is healthy the script checks that the home can
be written from inside the container, and restores the previous application if it cannot.
Postgres itself is not restarted. The volume is left in place on a rollback: it is empty."""
import fcntl
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

LIVE = pathlib.Path('/opt/hermes-companion')
LOCK = pathlib.Path('/var/lock/companion-release.lock')
# Baseline: main when this change was built (verify before rollout).
# Reconcile with the live RELEASE immediately before rollout; never rewrite RELEASE to match.
BASE = '5b34e14b9bc2aeda58b5518c517ed498ea4c4684'
BASES = {BASE}
IMAGE = 'hermes-companion-gateway'
CONTAINER = 'hermes-companion-gateway-1'
HOME = '/home/chief'
MIGRATION = '038_script_routines.sql'
# Each reviewed Compose change is an anchor that must occur exactly once in the live file and
# the text that follows it in the candidate.
COMPOSE_CHANGES = [
    # The migration joins the migrate service's list.
    (b'        "/migrations/037_google_connections.sql",\n',
     b'        "-f",\n        "/migrations/038_script_routines.sql",\n'),
    # The gateway is told where its home is.
    (b'      OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT: ${CHIEF_TRACE_CONTENT:-true}\n'
     b'      AGENTWATCH_API_KEY: ${AGENTWATCH_API_KEY:-}\n',
     b"      # Chief's home (docs/shell.md): the shell's working directory, on the volume below.\n"
     b'      CHIEF_HOME: /home/chief\n'),
    # The volume is mounted in the gateway, which stays read-only otherwise.
    (b'      migrate: { condition: service_completed_successfully }\n    read_only: true\n    tmpfs: [/tmp]\n',
     b'    volumes: ["chief-home:/home/chief"]\n'),
    # The volume is declared.
    (b'volumes:\n  postgres-data:\n  agentwatch-data:\n',
     b'  chief-home:\n'),
]
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024


def run(args, **kwargs):
    # Never echo expanded Compose environment or raw subprocess diagnostics.
    kwargs.setdefault('capture_output', True)
    return subprocess.run(args, check=True, **kwargs)


def compose(*args, **kwargs):
    return run(['docker', 'compose', '--project-directory', str(LIVE),
                '-p', 'hermes-companion', *args], **kwargs)


def sql(statement):
    return run(['docker', 'exec', '-i', 'hermes-companion-postgres-1',
                'psql', '-X', '-U', 'companion', '-d', 'companion',
                '-v', 'ON_ERROR_STOP=1', '-tA'],
               input=statement, text=True).stdout.strip()


def healthy():
    for _ in range(30):
        result = subprocess.run(
            ['curl', '--fail', '--silent', '--max-time', '3',
             'http://127.0.0.1:3000/healthz'], capture_output=True)
        if result.returncode == 0:
            time.sleep(3)
            state = compose('ps', '--format', 'json', 'gateway', text=True).stdout
            if 'healthy' in state and 'unhealthy' not in state:
                return True
        time.sleep(2)
    return False


def home_writable():
    """From inside the running gateway, as the user it runs as: the home exists on the volume,
    can be written, and a file there can be executed (the scratch /tmp cannot)."""
    probe = HOME + '/.rollout-check'
    try:
        run(['docker', 'exec', CONTAINER, 'sh', '-c',
             'printf "#!/bin/sh\\nexit 0\\n" > ' + probe + ' && chmod +x ' + probe
             + ' && ' + probe + ' && rm ' + probe])
        return True
    except Exception:
        return False


def unpack(archive_path, sha, stage):
    path = pathlib.Path(archive_path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise RuntimeError('Expected a bounded regular git archive')
    with tarfile.open(path) as archive:
        if archive.pax_headers.get('comment') != sha:
            raise RuntimeError('Archive commit does not match requested SHA')
        members = archive.getmembers()
        if len(members) > 10000 or sum(m.size for m in members) > MAX_ARCHIVE_BYTES:
            raise RuntimeError('Expanded archive exceeds the supported size')
        seen = set()
        for member in members:
            relative = pathlib.PurePosixPath(member.name)
            if (not relative.parts or relative.is_absolute() or '..' in relative.parts
                    or not (member.isfile() or member.isdir())
                    or relative.parts[0] in {'RELEASE', '.git', '.RELEASE-chief-home'}
                    or any(p.startswith('.env') and p != '.env.example' for p in relative.parts)
                    or relative in seen):
                raise RuntimeError('Unsafe archive entry')
            seen.add(relative)
        archive.extractall(stage, members=members, filter='data')


def expected_compose(baseline):
    """The live Compose file with exactly the reviewed changes, or an error if it does not
    match the file this rollout was reviewed against."""
    expected = baseline
    for anchor, addition in COMPOSE_CHANGES:
        if baseline.count(anchor) != 1 or addition in baseline:
            raise RuntimeError('Compose baseline does not match the reviewed file')
        expected = expected.replace(anchor, anchor + addition)
    return expected


def validate_changes(stage):
    for name in ['Dockerfile', 'Dockerfile.postgres', 'package.json', 'package-lock.json', 'compose.yaml',
                 'src/main.ts', 'scripts/cloud-release.py']:
        if not (stage / name).is_file():
            raise RuntimeError('Incomplete source archive')

    def files(directory):
        if not directory.is_dir() or directory.is_symlink():
            raise RuntimeError('Migration directory unavailable')
        result = {}
        for path in directory.rglob('*'):
            if path.is_symlink() or not (path.is_file() or path.is_dir()):
                raise RuntimeError('Unsafe migration file')
            if path.is_file():
                result[str(path.relative_to(directory))] = path.read_bytes()
        return result

    old, new = files(LIVE / 'db'), files(stage / 'db')
    if any(new.get(name) != content for name, content in old.items()):
        raise RuntimeError('Historical migration changed or removed')
    if new.keys() - old.keys() != {MIGRATION}:
        raise RuntimeError('Unexpected migration set; only 038 is permitted')
    if (stage / 'compose.yaml').read_bytes() != expected_compose((LIVE / 'compose.yaml').read_bytes()):
        raise RuntimeError('Unexpected Compose change; only the migration 038 entry, CHIEF_HOME and the chief-home volume are permitted')
    if (stage / 'scripts/cloud-release.py').read_bytes() != (LIVE / 'scripts/cloud-release.py').read_bytes():
        raise RuntimeError('Trusted release-handler source changed; requires separate review')
    # The release guard does not cover this file, and this rollout does not restart Postgres.
    if (stage / 'Dockerfile.postgres').read_bytes() != (LIVE / 'Dockerfile.postgres').read_bytes():
        raise RuntimeError('Postgres image source changed; requires its own rollout')


def copy_entry(source, destination):
    if destination.is_symlink():
        raise RuntimeError('Source destination must not be a symlink')
    if destination.exists():
        if destination.is_dir():
            shutil.rmtree(destination)
        else:
            destination.unlink()
    if source is not None:
        if source.is_dir():
            shutil.copytree(source, destination)
        else:
            shutil.copy2(source, destination)


def backup_source(stage, backup):
    original = {}
    for item in stage.iterdir():
        destination = LIVE / item.name
        if destination.is_symlink():
            raise RuntimeError('Source destination must not be a symlink')
        original[item.name] = destination.exists()
        if original[item.name]:
            copy_entry(destination, backup / item.name)
    return original


def publish_source(stage):
    for item in stage.iterdir():
        copy_entry(item, LIVE / item.name)


def restore_source(backup, original):
    for name, existed in original.items():
        copy_entry(backup / name if existed else None, LIVE / name)


def write_release(content):
    pending = LIVE / '.RELEASE-chief-home'
    try:
        pending.write_bytes(content)
        pending.replace(LIVE / 'RELEASE')
    finally:
        pending.unlink(missing_ok=True)


def main():
    if len(sys.argv) != 3 or not re.fullmatch('[0-9a-f]{40}', sys.argv[2]):
        raise RuntimeError('Usage: deploy-chief-home.py <git-archive.tar> <exact reviewed main SHA>')
    archive_path, sha = sys.argv[1:]
    with open(LOCK, 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        old_release = (LIVE / 'RELEASE').read_bytes()
        if old_release.decode().strip() not in BASES:
            raise RuntimeError('Chief home rollout requires the exact documented baseline; reconcile newer releases first')
        with tempfile.TemporaryDirectory(prefix='companion-chief-home-') as temporary:
            stage, backup = pathlib.Path(temporary) / 'stage', pathlib.Path(temporary) / 'backup'
            stage.mkdir()
            backup.mkdir()
            unpack(archive_path, sha, stage)
            validate_changes(stage)
            original = backup_source(stage, backup)
            candidate = IMAGE + ':' + sha
            try:
                run(['docker', 'build', '--build-arg', 'RELEASE_SHA=' + sha, '-t', candidate, str(stage)])
            except Exception:
                raise RuntimeError('Candidate build failed; live application unchanged') from None
            if not healthy():
                raise RuntimeError('Baseline application is not healthy; inspect before rollout')
            if sql("SELECT count(*) FROM runtime_runs WHERE state='running'") != '0':
                raise RuntimeError('Active work; retry when idle without cancelling it')
            if sql("SELECT count(*) FROM conversation_inputs WHERE state IN ('queued','running')") != '0':
                raise RuntimeError('Pending conversation input; retry after scheduled work and execution finish')
            previous = compose('images', '-q', 'gateway', text=True).stdout.strip()
            if not previous:
                raise RuntimeError('Previous image unavailable')
            old_compose = (LIVE / 'compose.yaml').read_bytes()
            run(['docker', 'tag', previous, IMAGE + ':rollback'])
            source_changed = False
            try:
                compose('stop', 'gateway')
                sql((stage / 'db' / MIGRATION).read_text())
                if sql('SELECT count(*) FROM runtime_migrations WHERE version=38') != '1':
                    raise RuntimeError('Migration 038 marker unavailable')
                (LIVE / 'compose.yaml').write_bytes((stage / 'compose.yaml').read_bytes())
                run(['docker', 'tag', candidate, IMAGE + ':latest'])
                compose('up', '-d', '--no-deps', '--no-build', 'gateway')
                if not healthy():
                    raise RuntimeError('Candidate failed startup health')
                if not home_writable():
                    raise RuntimeError('Home volume cannot be written or executed from the gateway')
                source_changed = True
                publish_source(stage)
                write_release((sha + '\n').encode())
            except Exception:
                try:
                    compose('stop', 'gateway')
                    # The previous image does not know the new columns or the home and ignores them.
                    if source_changed:
                        restore_source(backup, original)
                    (LIVE / 'compose.yaml').write_bytes(old_compose)
                    run(['docker', 'tag', previous, IMAGE + ':latest'])
                    compose('up', '-d', '--no-deps', '--no-build', 'gateway')
                    if not healthy():
                        raise RuntimeError('Rollback health failed')
                    write_release(old_release)
                except Exception:
                    raise RuntimeError('Rollback needs operator inspection; no database reversal or task replay was attempted') from None
                raise RuntimeError('Candidate failed; previous application healthy; any committed additive migration 038 and the empty volume retained') from None
            # The trusted /usr/local/sbin release command is unchanged and is not installed here.
            print(json.dumps({'deployed': sha, 'healthy': True, 'migration': 38, 'home': HOME}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error) if isinstance(error, RuntimeError) else 'Rollout failed; inspect the reviewed procedure locally', file=sys.stderr)
        sys.exit(1)
