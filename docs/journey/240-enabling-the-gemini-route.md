# 240 — What does it take to let production Chief use the Gemini route?

Work date: 13 December 2026. Written: 13 December 2026.
Status: rolled out 23 December 2026 (`355f3c27`, PR 590); Gemini is live as the fallback behind Claude. Earlier: prepared; not merged; not rolled out. Branch `ops/gemini-key-rollout`. It changes `compose.yaml`, so it ships only through the reviewed operator rollout in [model providers](../model-providers.md#gemini-key-rollout-procedure). `BASE` in the rollout script is unset on purpose: it is set to the live release SHA in a reviewed commit just before merging.

## User-visible problem and preceding iteration

[Journal 239](239-gemini-direct-provider.md) added a direct Gemini pathway as the second step of each model's chain, between Anthropic direct and OpenRouter. It is inert in production even once released, because Compose does not pass `GEMINI_API_KEY` to the gateway. The automatic release refuses any Compose change, so adding the line needs a reviewed operator script, as the Anthropic key needed in [journal 161](161-enabling-direct-anthropic.md).

## Evidence

- **Tested (13 December 2026, offline, on this branch):** `python3 scripts/test-deploy-gemini-key.py` ran 20 tests; 19 passed and one failed by design, `test_base_is_set_once_compose_carries_the_line`, because `compose.yaml` carries the line while `BASE` is unset. With `BASE` patched to a fixture SHA in the same process, all 20 passed. `python3 scripts/test-deploy-anthropic-key.py` (which checks this repository's `compose.yaml`) still passed, 20 of 20, with the new line in place.

  > **Update, 23 December 2026:** `BASE` is set to `cb0d8dd0` (PR 596, Pi coding on Gemini), the host's `RELEASE` that day after its automatic release succeeded (`release` run 51357772335). With it set, `python3 scripts/test-deploy-gemini-key.py` passes 20 of 20 and `python3 scripts/test-deploy-anthropic-key.py` 20 of 20; every other `scripts/test-*.py` passes.

- **Not run:** the rollout itself, any command on the host, and a call to the real Gemini API from production.

## Diagnosis and alternatives

- **One Compose line, after the Anthropic lines.** `GEMINI_API_KEY: ${GEMINI_API_KEY:-}` goes directly after the gateway's `ANTHROPIC_WORKSPACE_ID` line. The empty default keeps Gemini out of every chain until the key is in the server `.env`.
- **A copy of the Anthropic script, not a new design.** `scripts/deploy-gemini-key.py` is `scripts/deploy-anthropic-key.py` with the names changed, so a reviewer can diff the two. It drops the optional workspace ID and its format check; the key is checked for presence only.
- **The key goes in before the merge.** Once the PR merges, no other release can land until the rollout runs. The owner puts the key in the host `.env` first, so the rollout can run straight after the merge; the Anthropic procedure added it after the merge.

## Implementation and review

- `compose.yaml`: the one line above.
- `scripts/deploy-gemini-key.py`: required key `GEMINI_API_KEY`; anchor the `ANTHROPIC_WORKSPACE_ID` line; the baseline must contain the anchor once and no `GEMINI_API_KEY`; `db/` and `scripts/cloud-release.py` unchanged; the same lock, archive checks, build-first, baseline health, idle checks without cancelling, rollback tag, switch, health, publish, `RELEASE` and full restore on failure. It prints `{"deployed": …, "healthy": true, "geminiKey": "configured"}`. `BASE = None`.

  > **Update, 23 December 2026:** the key is in the host's `/opt/hermes-companion/.env`, placed by the agent on the owner's instruction ("you can place secrets"), over SSH standard input from the local private file used for journal 239's live check. Checked without printing it: one `GEMINI_API_KEY` line with a 39-character value, the file still root-owned with mode 600, its other 91 non-empty lines unchanged, and a backup `.env.bak-20261223-gemini` kept beside it.

- `scripts/test-deploy-gemini-key.py`: the Anthropic tests adapted, with the optional workspace-ID test replaced by one that a quoted or reassigned key counts as present, a missing-key case where only the Anthropic key is set, and Compose cases for the line before the anchor, with a default value or required.
- `.env.example`, [configuration](../configuration.md) and [model providers](../model-providers.md#gemini-key-rollout-procedure): dated notes and the procedure.
- Independent review: not yet done.

## Verification and outcome

Offline tests only (above). Before merging: PR 588 (the Gemini provider) released; a live check of the adapter against the real API (the list in [journal 239](239-gemini-direct-provider.md#verification-and-outcome)); the owner's key in the host `.env`; `BASE` set to the live release in a reviewed commit; independent review.

> **Update, 13 December 2026:** the live check is done ([journal 239](239-gemini-direct-provider.md#live-verification--2026-12-13)); no code change was needed. What remains before merging: the owner's key in the host `.env`, `BASE` set to the live release, and independent review.

### Release closure — 2026-12-23

[PR 590](https://github.com/akhilvuputuri/chief-agent/pull/590) merged as `355f3c27` after the independent review (Claude Opus 5.5) approved head `3754d452` with no required fix, and every check on that head passed. `BASE` was `cb0d8dd0`, the host's `RELEASE` after PR 596's automatic release.

- **Rollout:** the archive of the exact merge commit and the merged script went to the host. The uploaded script's SHA-256 matched the merged file (`3106cf71…`). `sudo python3 /tmp/deploy-gemini-key.py /tmp/gemini-release.tar 355f3c27…` printed `{"deployed": "355f3c27…", "healthy": true, "geminiKey": "configured"}`. The uploaded files were then removed.
- **On the host:** `RELEASE` is `355f3c27`, `/healthz` is ok, the gateway container has a non-empty `GEMINI_API_KEY` (presence only), and `model.routes` shows `geminiKey: true`. Every Claude role is still first on `anthropic-direct`, and there were no warn or error lines after the start.
- **Later releases:** the automatic `checks` (51359897374) and `release` (51360864697) runs for `355f3c27` succeeded, so the installed Compose file is accepted.
- **A real fallback** from Anthropic to Gemini, and on to OpenRouter, was then tested from a development machine ([journal 243](243-latest-models-and-gemini-fallback.md)).

## Follow-up and next iteration

After the rollout: the first live checks in the procedure (`model.routes` with `geminiKey: true`, and the first Gemini-served call in the logs). With `MODEL_PROVIDER` `anthropic`, Gemini serves only after an Anthropic fault, so the route may stay unused in production until one happens or the owner switches `MODEL_PROVIDER`.
