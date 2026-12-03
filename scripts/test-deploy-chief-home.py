#!/usr/bin/env python3
"""Offline operator-rollout tests: subprocesses, database and health are stubbed."""
import contextlib
import importlib.util
import io
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'deploy_chief_home', pathlib.Path(__file__).with_name('deploy-chief-home.py'))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHA = 'a' * 40
BASE_COMPOSE = ('services:\n  migrate:\n    command:\n      [\n'
                '        "-f",\n        "/migrations/037_google_connections.sql",\n'
                '      ]\n  gateway:\n    build: .\n    environment:\n'
                '      OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT: ${CHIEF_TRACE_CONTENT:-true}\n'
                '      AGENTWATCH_API_KEY: ${AGENTWATCH_API_KEY:-}\n'
                '    depends_on:\n'
                '      migrate: { condition: service_completed_successfully }\n'
                '    read_only: true\n    tmpfs: [/tmp]\n'
                'volumes:\n  postgres-data:\n  agentwatch-data:\n')


def candidate_compose(base=BASE_COMPOSE):
    return release.expected_compose(base.encode()).decode()


class ChiefHomeRolloutTests(unittest.TestCase):
    def test_single_verified_baseline(self):
        self.assertEqual(release.BASES, {release.BASE})

    def test_repository_compose_is_the_baseline_plus_exactly_the_reviewed_changes(self):
        live = (ROOT / 'compose.yaml').read_bytes()
        baseline = live
        for anchor, addition in release.COMPOSE_CHANGES:
            self.assertEqual(live.count(anchor + addition), 1, addition)
            baseline = baseline.replace(anchor + addition, anchor)
        self.assertEqual(release.expected_compose(baseline), live)
        # The gateway stays read-only apart from the one volume, and still runs unprivileged.
        self.assertIn(b'    read_only: true\n    tmpfs: [/tmp]\n    volumes: ["chief-home:/home/chief"]\n    cap_drop: [ALL]\n', live)

    def test_image_creates_the_home_for_the_gateway_user(self):
        dockerfile = (ROOT / 'Dockerfile').read_text()
        self.assertIn('RUN mkdir -p /home/chief && chown node:node /home/chief', dockerfile)
        self.assertLess(dockerfile.index('chown node:node /home/chief'), dockerfile.index('USER node'))

    def test_migration_only_adds_columns(self):
        statement = (ROOT / 'db' / release.MIGRATION).read_text()
        safe = re.sub(r'--[^\n]*', '', statement.upper())
        self.assertNotRegex(safe, r'\b(DELETE\s+FROM|DROP|TRUNCATE|UPDATE\s|RENAME|ALTER\s+COLUMN)')
        for alteration in re.findall(r'ALTER\s+TABLE[^;]*;', safe):
            self.assertRegex(alteration, r'^ALTER\s+TABLE\s+\w+\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s')
        self.assertIn('VALUES(38)', safe)

    def scenario(self, *, running=0, pending=0, baseline=None, requested_sha=SHA,
                 archive_sha=SHA, changes=None, unsafe=None, health=None,
                 build_failure=False, migration_failure=False, publish_failure=False,
                 home_failure=False, expected_error=None, expected_migration=False):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            live = root / 'live'
            live.mkdir()
            original = {
                'Dockerfile': 'FROM scratch\n', 'Dockerfile.postgres': 'FROM postgres\n',
                'package.json': '{}\n',
                'package-lock.json': '{}\n', 'compose.yaml': BASE_COMPOSE,
                'src/main.ts': '// previous application\n',
                'scripts/cloud-release.py': '# unchanged restricted entrypoint\n',
                'db/001_initial.sql': '-- original migration\n',
                'db/017_routines.sql': '-- original routines migration\n',
            }
            for name, content in original.items():
                path = live / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content)
            (live / 'RELEASE').write_text((baseline or release.BASE) + '\n')
            (live / '.env').write_text('PRIVATE_SENTINEL=must-stay-private\n')
            candidate = dict(original)
            candidate['src/main.ts'] = '// reviewed candidate\n'
            candidate['docs/new.md'] = 'New reviewed source\n'
            candidate['db/' + release.MIGRATION] = (ROOT / 'db' / release.MIGRATION).read_text()
            candidate['compose.yaml'] = candidate_compose()
            for name, content in (changes or {}).items():
                if content is None:
                    candidate.pop(name, None)
                else:
                    candidate[name] = content
            archive_path = root / 'source.tar'
            with tarfile.open(archive_path, mode='w', format=tarfile.PAX_FORMAT,
                              pax_headers={'comment': archive_sha}) as archive:
                for name, content in candidate.items():
                    member = tarfile.TarInfo(name)
                    data = content.encode()
                    member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
                if unsafe:
                    member = tarfile.TarInfo(unsafe)
                    if unsafe == 'malicious-link':
                        member.type = tarfile.SYMTYPE
                        member.linkname = '/tmp/outside-release'
                        archive.addfile(member)
                    else:
                        member.size = 1
                        archive.addfile(member, io.BytesIO(b'x'))

            commands, statements = [], []
            database = {'migration38': False, 'tasks': [('existing-task', [])]}

            def run(args, **kwargs):
                commands.append(tuple(args))
                if args[:2] == ['docker', 'build'] and build_failure:
                    raise subprocess.CalledProcessError(1, args, stderr='PRIVATE_SENTINEL')
                if args[:3] == ['docker', 'exec', release.CONTAINER] and home_failure:
                    raise subprocess.CalledProcessError(1, args, stderr='PRIVATE_SENTINEL')
                return subprocess.CompletedProcess(args, 0, stdout='')

            def compose(*args, **kwargs):
                commands.append(('compose', *args))
                return subprocess.CompletedProcess(args, 0, stdout='previous-image\n')

            def sql(statement):
                statements.append(statement)
                if statement == "SELECT count(*) FROM runtime_runs WHERE state='running'":
                    return str(running)
                if statement == "SELECT count(*) FROM conversation_inputs WHERE state IN ('queued','running')":
                    return str(pending)
                if statement == 'SELECT count(*) FROM runtime_migrations WHERE version=38':
                    return str(int(database['migration38']))
                self.assertEqual(statement, candidate['db/' + release.MIGRATION])
                if migration_failure:
                    raise RuntimeError('simulated transactional migration failure')
                database['migration38'] = True
                return ''

            real_publish = release.publish_source

            def publish(stage):
                if publish_failure:
                    (live / 'src/main.ts').write_text('// interrupted publication\n')
                    (live / 'docs').mkdir(exist_ok=True)
                    (live / 'docs/new.md').write_text('partial copy\n')
                    raise RuntimeError('simulated source publication failure')
                return real_publish(stage)

            output = io.StringIO()
            with patch.object(release, 'LIVE', live), \
                    patch.object(release, 'LOCK', root / 'release.lock'), \
                    patch.object(sys, 'argv', ['deploy-chief-home.py', str(archive_path), requested_sha]), \
                    patch.object(release, 'run', side_effect=run), \
                    patch.object(release, 'compose', side_effect=compose), \
                    patch.object(release, 'sql', side_effect=sql), \
                    patch.object(release, 'healthy', side_effect=health or [True, True]), \
                    patch.object(release, 'publish_source', side_effect=publish), \
                    contextlib.redirect_stdout(output):
                if expected_error:
                    with self.assertRaisesRegex(RuntimeError, expected_error) as caught:
                        release.main()
                    self.assertNotIn('PRIVATE_SENTINEL', str(caught.exception))
                else:
                    release.main()

            self.assertEqual(database['migration38'], expected_migration)
            self.assertEqual(database['tasks'], [('existing-task', [])])
            self.assertEqual((live / '.env').read_text(), 'PRIVATE_SENTINEL=must-stay-private\n')
            self.assertNotIn('PRIVATE_SENTINEL', output.getvalue())
            self.assertFalse(any('/usr/local/sbin/' in str(c) for c in commands))
            self.assertFalse(any('postgres' in c for c in commands if c[0] == 'compose'))
            # The volume is never removed, and no container's environment is printed.
            self.assertFalse(any('volume' in c or 'inspect' in c for c in commands))
            stop = ('compose', 'stop', 'gateway')
            if not expected_error:
                self.assertEqual((live / 'RELEASE').read_text(), SHA + '\n')
                self.assertEqual((live / 'src/main.ts').read_text(), candidate['src/main.ts'])
                self.assertEqual((live / 'compose.yaml').read_text(), candidate['compose.yaml'])
                self.assertTrue((live / 'db' / release.MIGRATION).is_file())
                self.assertLess(next(i for i, c in enumerate(commands) if c[:2] == ('docker', 'build')), commands.index(stop))
                up = commands.index(('compose', 'up', '-d', '--no-deps', '--no-build', 'gateway'))
                probe = next(i for i, c in enumerate(commands) if c[:3] == ('docker', 'exec', release.CONTAINER))
                self.assertLess(up, probe)
            else:
                self.assertEqual((live / 'RELEASE').read_text(), (baseline or release.BASE) + '\n')
                self.assertEqual((live / 'compose.yaml').read_text(), BASE_COMPOSE)
                self.assertEqual((live / 'src/main.ts').read_text(), original['src/main.ts'])
                self.assertFalse((live / 'docs/new.md').exists())
                if stop in commands:
                    self.assertIn(('docker', 'tag', 'previous-image', release.IMAGE + ':latest'), commands)
                else:
                    self.assertFalse(database['migration38'])
                    self.assertFalse(any(c[0] == 'compose' and c[1] in ('stop', 'up') for c in commands))
                    self.assertFalse(any('ALTER TABLE' in s for s in statements))
            return commands

    def test_running_work_and_pending_input_refuse_before_stop(self):
        for args, message in [({'running': 1}, 'Active work'), ({'pending': 1}, 'Pending conversation input')]:
            with self.subTest(args=args):
                self.scenario(**args, expected_error=message)

    def test_exact_baseline_and_archive_commit(self):
        for args, message in [({'baseline': 'b' * 40}, 'exact documented baseline'),
                              ({'archive_sha': 'b' * 40}, 'Archive commit'),
                              ({'requested_sha': 'main'}, 'Usage:')]:
            with self.subTest(args=args):
                self.scenario(**args, expected_error=message)

    def test_unsafe_archive_entries_refuse_before_stop(self):
        for unsafe in ['../escape', '/absolute', 'malicious-link', '.env',
                       'nested/.env.production', 'RELEASE', 'src/main.ts']:
            with self.subTest(entry=unsafe):
                self.scenario(unsafe=unsafe, expected_error='Unsafe archive entry')

    def test_unexpected_database_changes_refuse_before_stop(self):
        cases = [({'db/001_initial.sql': '-- modified'}, 'Historical migration'),
                 ({'db/001_initial.sql': None}, 'Historical migration'),
                 ({'db/016_unrelated.sql': '-- unrelated'}, 'Unexpected migration set'),
                 ({'db/nested/unreviewed.txt': 'unreviewed'}, 'Unexpected migration set'),
                 ({'db/' + release.MIGRATION: None}, 'Unexpected migration set')]
        for changes, message in cases:
            with self.subTest(changes=changes):
                self.scenario(changes=changes, expected_error=message)

    def test_only_the_exact_reviewed_compose_changes_are_allowed(self):
        correct = candidate_compose()
        invalid = [BASE_COMPOSE, correct.replace('read_only: true', 'read_only: false'),
                   correct + '  unreviewed: {}\n',
                   correct.replace('chief-home:/home/chief', 'chief-home:/app'),
                   correct.replace('chief-home:/home/chief', '/:/home/chief'),
                   correct.replace('      CHIEF_HOME: /home/chief\n', '      CHIEF_HOME: /home/chief\n      SECRET: x\n')]
        # Each reviewed change on its own missing is refused too.
        for anchor, addition in release.COMPOSE_CHANGES:
            invalid.append(correct.replace((anchor + addition).decode(), anchor.decode()))
        for candidate in invalid:
            with self.subTest(compose=candidate):
                self.assertNotEqual(candidate, correct)
                self.scenario(changes={'compose.yaml': candidate}, expected_error='Unexpected Compose change')

    def test_a_live_compose_that_already_differs_is_refused(self):
        with patch.object(sys.modules[__name__], 'BASE_COMPOSE', candidate_compose()):
            self.scenario(expected_error='Compose baseline does not match')

    def test_postgres_image_source_cannot_change(self):
        self.scenario(changes={'Dockerfile.postgres': 'FROM other\n'}, expected_error='Postgres image source changed')

    def test_trusted_release_handler_cannot_change_incidentally(self):
        self.scenario(changes={'scripts/cloud-release.py': '# modified'}, expected_error='Trusted release-handler source changed')

    def test_build_and_baseline_health_failures_do_not_stop_gateway(self):
        self.scenario(build_failure=True, expected_error='Candidate build failed')
        self.scenario(health=[False], expected_error='Baseline application is not healthy')

    def test_success_applies_only_additive_migration_and_publishes_source(self):
        self.scenario(expected_migration=True)

    def test_a_home_that_cannot_be_written_restores_the_previous_app(self):
        commands = self.scenario(home_failure=True, health=[True, True, True],
                                 expected_error='previous application healthy', expected_migration=True)
        self.assertEqual(commands.count(('compose', 'up', '-d', '--no-deps', '--no-build', 'gateway')), 2)

    def test_candidate_health_failure_restores_previous_app_retaining_migration(self):
        self.scenario(health=[True, False, True], expected_error='previous application healthy', expected_migration=True)

    def test_failed_migration_restores_previous_app_without_reversal(self):
        self.scenario(migration_failure=True, health=[True, True], expected_error='previous application healthy')

    def test_source_publication_failure_restores_files_and_app(self):
        self.scenario(publish_failure=True, health=[True, True, True], expected_error='previous application healthy', expected_migration=True)

    def test_unhealthy_rollback_requires_operator_inspection(self):
        self.scenario(health=[True, False, False], expected_error='Rollback needs operator inspection', expected_migration=True)


if __name__ == '__main__':
    unittest.main()
