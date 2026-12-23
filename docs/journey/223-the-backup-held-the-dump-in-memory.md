# 223 — Why did every container go unhealthy at 11:19?

Work date(s): 2026-12-03 to 2026-12-04. Written/revised: 2026-12-04.
Status: released 3 December 2026 in `988ad100` (PR 555); the first nightly run on the new script, on 4 December, took 4 minutes with a 188 MB memory peak and no swap (see "The first nightly run"). Part of item 0.11 (host hygiene) of [the upgrade plan](../chief-computer-plan.md). Operations: [database backup and recovery](../backups.md).

## User-visible problem and preceding iteration

On 3 December, a routine look at the host before a merge found the gateway, both browsers and both proxies reporting "unhealthy" at once, with Postgres and agentwatch still healthy. Nothing had been released for 35 minutes. Chief answers slowly or not at all while the host is in this state, and it was 11:34 in Singapore, the middle of the owner's morning.

The plan already listed "stream the backup so it does not hold the dump in memory" under host hygiene, from reading the script. It had not been measured.

## Evidence

Measured on the host over SSH, read-only, 3 December:

- **At 03:34 UTC:** load average 13.5; 1,709 MB of 1,906 MB memory used; all 2,047 MB of swap used. Each unhealthy container's health check had "exceeded timeout (3s)" five times in a row.
- **The process:** one `openssl` process held 50.2% of memory and had run for 15 minutes 44 seconds.
- **The service:** `hermes-backup.service` started at 03:19:32 UTC and finished at 03:35:48 with success. systemd recorded "40.129s CPU time, 962.0M memory peak, 1.0G memory swap peak". Forty seconds of work took sixteen minutes because the host was swapping.
- **Afterwards:** within a minute of the service finishing, memory use fell to 852 MB, swap to 1,023 MB, and all seven containers were healthy again. No container restarted.
- **Every day:** the eight runs from 26 November to 3 December each recorded a memory peak between 962 MB and 1.0 GB and took 12 to 16 minutes.
- **Size:** each encrypted dump is about 1.03 GB. Fourteen are kept, and the backup directory holds 15 GB of the 36 GB used on the disk.

Measured locally with a throwaway key and 300 MB of random data (OpenSSL 3.6.4; the host has 3.0.13):

| Command                                     | Peak memory | Decrypts with the documented command |
| ------------------------------------------- | ----------- | ------------------------------------ |
| `openssl cms -encrypt` as the script had it | 1,703 MB    | identical                            |
| the same with `-stream`                     | 5.7 MB      | identical                            |

Not measured: the backup with `-stream` on the host. The first nightly run after the release is that measurement.

## Diagnosis and alternatives

`deploy/backup-database.sh` pipes `pg_dump` into `openssl cms -encrypt`. The pipe suggests a stream, and [the backup note](../backups.md) says the script "streams" the dump, but `openssl cms -encrypt` without `-stream` reads all of its input before it writes anything. So the whole dump sat in memory: about 1 GB on a host with 2 GB, shared with Postgres, the gateway and two browsers.

The dump is that large because of one table: `coding_model_calls` holds 1.39 GB of a 1.68 GB database (measured 2 December), most of it the full request bodies of coding model calls.

- **Add `-stream`.** Chosen: it removes the cause. The output is still CMS in DER form with the same cipher and recipient, written with indefinite lengths, and the documented restore command reads it.
- **Give the service a memory limit or a lower priority.** Rejected: a limit over the cause. The dump would still be read into memory, and with a limit the backup would fail or swap by itself.
- **Move the backup to night-time in Singapore.** Rejected for the same reason: it hides the stall, and scheduled work runs at night too.
- **Shrink the dump** (stop keeping request bodies, or keep fewer days of backups). Separate and still open: both delete data and are the owner's decisions. With a stream, the size costs disk and time, not memory.

## Implementation and review

- `deploy/backup-database.sh`: `-stream` added to the `openssl cms -encrypt` command, with a comment giving the reason. The script is part of the release tree on the host (`/opt/hermes-companion/deploy/`), which the systemd unit runs, so an ordinary release installs it. No unit, timer, key or retention change.
- `tests/backup-script.test.ts`: reads the script's own `openssl` options, requires `-stream`, encrypts 2 MiB with a throwaway certificate using those options, decrypts with the command in the backup note and compares. It is skipped where `openssl` is not installed.

Also in this change, from the second review of [journal 222](222-files-in-and-out-of-the-home.md): `src/file-space.ts` guesses a file's type from its name when the tool that wrote it gave only `application/octet-stream`, so a browser download named `chart.png` is an image to the file tools. And the release closure of journal 222.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** see Evidence. After the first nightly run on the new script (about 03:15 UTC), read `journalctl -u hermes-backup.service` for the memory peak and the duration, and check that the new file is about the size of the earlier ones.
- **Not done:** a restore of a streamed backup from the host. The private key is on the operator's Mac and is not available to an agent ([the backup note](../backups.md)); the owner can repeat the restore validation described there.
- **Known limits of this step:**
  - **The dump is still about 1 GB** and takes as long to write as Postgres and the disk allow.
  - **No alert for a failed or missing backup.** The host health script records the service's last result; nothing tells the owner.

### Release closure — 2026-12-03

[PR 555](https://github.com/akhilvuputuri/chief-agent/pull/555) merged as `988ad100`. An independent review (Claude Opus 5.5) approved head `a1cb32c3` and repeated the measurements with its own throwaway key: 1,674 MB peak without `-stream` and 5.7 MB with it for 300 MB, both decrypting to the input; a write that fails midway makes `openssl` exit non-zero, so the script stops before the rename and no partial file is published. Every PR check passed on that head. On main, `checks` run 47030778182 and `release` run 47031413095 succeeded.

Tested before the merge: `tests/backup-script.test.ts` and `tests/file-tools.test.ts` passed locally and in hosted CI. A full local check had one failure, in `tests/calendar-approval.test.ts` (journal 217's test of card order), which this change does not touch and which passed three times of three alone.

Measured on the host over SSH after the release:

- `RELEASE` is `988ad100` and all seven containers are healthy; the gateway logged no warning or error.
- `/opt/hermes-companion/deploy/backup-database.sh`, the file the systemd unit runs, has the same SHA-256 as the merged script and is executable.
- The timer's next run is 4 December, 03:17:37 UTC.

Measured locally at the real dump's size (1,034,742,736 bytes of random data, throwaway key, OpenSSL 3.6.4, a Mac with 16 GB):

| Form           | Encrypt, peak memory | Decrypt, peak memory | Decrypt, time | Decrypts to the input |
| -------------- | -------------------- | -------------------- | ------------- | --------------------- |
| as before      | 2,829 MB             | 3,673 MB             | 2.7 s         | yes                   |
| with `-stream` | 5 MB                 | 4,066 MB             | 4.2 s         | yes                   |

So a restore takes about 4 GB of memory on the machine that decrypts, a little more than before. Restores run on the operator's Mac, which has it. The host has 2 GB, less than either form took, so it should not be used to decrypt.

Not measured: the nightly backup itself on the new script, and a restore of a real streamed backup with the real key.

### The first nightly run — 2026-12-04

Read on the host over SSH, read-only, at 04:30 UTC, about an hour after the run. Each run below ended with systemd's "Deactivated successfully" and "Finished" lines.

| Run (UTC)             | Duration       | CPU time | Memory peak | Swap peak | Result  |
| --------------------- | -------------- | -------- | ----------- | --------- | ------- |
| 30 November, 03:18    | 13 min 20 s    | 40.9 s   | 1.0 GB      | 1.0 GB    | success |
| 1 December, 03:16     | 11 min 56 s    | 35.1 s   | 1.0 GB      | 1.0 GB    | success |
| 2 December, 03:17     | 13 min 36 s    | 41.1 s   | 1,000 MB    | 903 MB    | success |
| 3 December, 03:19     | 16 min 16 s    | 40.1 s   | 962 MB      | 1.0 GB    | success |
| **4 December, 03:17** | **4 min 14 s** | 15.1 s   | **188 MB**  | **0 B**   | success |

- **The cause is gone.** The service no longer swaps: its swap peak fell from about 1 GB to nothing, and its memory peak to a fifth of what it was.
- **The file is the same size.** `database-20261204T031752Z.dump.cms` is 1,035,776,988 bytes; the day before's was 1,034,742,736. Its checksum file was written beside it.
- **The host stayed responsive.** The gateway's heartbeat was logged on schedule before, during and after the run (03:16:55, 03:21:55, 03:26:55). The host health record that ran during the backup took one second; the one that ran during the 3 December backup took seventeen. The kernel logged no out-of-memory event.
- **The Docker daemon logged no health-check timeout** during the run, and none on 4 December up to the time of reading. It logged three during the 3 December run and four during the 30 November run. It logged none during the runs of 1 and 2 December, which were as slow, so this alone does not show the containers stayed healthy.
- **Not measured: each container's health status during the run.** Docker keeps only its most recent events, about three minutes' worth on this host, so by the time of reading the run's events were gone. A reading taken during a run, as on 3 December, would show it.
- **Why 188 MB and not 5 MB.** The 5 MB measured locally was `openssl` alone. The service's figure is for everything the unit ran (the `docker compose exec` that carries the dump, `openssl`, the checksum) and, as systemd counts it, the file cache charged to the unit while it wrote 1 GB. Which part is largest was not measured.
- **Not done:** a restore of this streamed backup with the real key. The key is on the operator's Mac.

## Follow-up and next iteration

- Read the first nightly run's memory peak and duration.
  - Added 3 December after the release: `journalctl -u hermes-backup.service --since "2026-12-04"` on the host. Expect a peak far below 962 MB, a run of a few minutes or less, and a file of about 1.03 GB.
- Owner decisions still open in item 0.11: the request bodies in `coding_model_calls`, and how many days of backups to keep on the host.
