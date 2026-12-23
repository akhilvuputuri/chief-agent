import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { GitHubAutomation } from "../src/coding/github-automation.js";
import type { MergeTarget } from "../src/coding/merge-policy.js";
const repo = "akhilvuputuri/chief-agent",
  head = "b".repeat(40),
  base = "a".repeat(40),
  tree = "c".repeat(40),
  merged = "d".repeat(40);
function fixture() {
  const t: MergeTarget = {
    id: randomUUID(),
    revision: 2,
    head,
    tree,
    url: `https://github.com/${repo}/pull/9`,
  };
  const pr: any = {
    node_id: "PR_fixture",
    user: { login: "chief-coding-publisher[bot]" },
    head: {
      sha: head,
      ref: `chief/coding-${t.id}-r1`,
      repo: { full_name: repo },
    },
    base: { sha: base, ref: "main", repo: { full_name: repo } },
    draft: true,
    state: "open",
    merged: false,
    mergeable: true,
  };
  const ci: any = {
    id: 10,
    head_sha: head,
    repository: { full_name: repo },
    head_repository: { full_name: repo },
    path: ".github/workflows/ci.yml",
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
  };
  const devin: any = {
    context: "Devin Review",
    state: "success",
    creator: { login: "devin-ai-integration[bot]", type: "Bot" },
    target_url: `https://app.devin.ai/review/${repo}/pull/9`,
  };
  const comments: any[] = [],
    inline: any[] = [],
    reviews: any[] = [],
    writes: any[] = [];
  let statuses: any[] = [devin],
    runs: any[] = [ci];
  const permissions: Record<string, string> = {
    helper: "write",
    maintainer: "write",
    reader: "read",
  };
  const permissionReads: string[] = [];
  let lookupFailure: number | "network" | undefined;
  const api = async (path: string, method?: string, body?: any) => {
    if (method === "POST" || method === "PUT") {
      writes.push({ path, body });
      return path.endsWith("/merge") ? { merged: true, sha: merged } : {};
    }
    if (path === "pulls/9") return pr;
    if (path === "git/ref/heads/main") return { object: { sha: base } };
    if (path.startsWith("git/commits/")) return { tree: { sha: tree } };
    if (path.startsWith("actions/runs?"))
      return { total_count: runs.length, workflow_runs: runs };
    if (path.startsWith(`commits/${head}/statuses`)) return statuses;
    if (path === "issues/9/comments?per_page=100") return comments;
    if (path === "pulls/9/comments?per_page=100") return inline;
    if (path === "pulls/9/reviews?per_page=100") return reviews;
    if (path.startsWith("collaborators/")) {
      permissionReads.push(path);
      const failure = lookupFailure;
      if (failure === "network") throw new TypeError("fetch failed");
      if (failure)
        throw Object.assign(
          new Error(`GitHub repository request failed (${failure})`),
          { httpStatus: failure },
        );
      return { permission: permissions[path.split("/")[1]!] ?? "none" };
    }
    if (path.includes("/jobs?"))
      return {
        total_count: 1,
        jobs: [{ id: 111, name: "test", conclusion: ci.conclusion, steps: [] }],
      };
    throw Error("Unexpected fixture request " + path);
  };
  let threadNodes: any[] = [];
  let refuseGraph = false;
  let confirmResolve = true;
  const graph = async (query: string, variables?: any) => {
    if (query.includes("addPullRequestReviewThreadReply")) {
      if (refuseGraph) throw new Error("GitHub refused");
      writes.push({ reply: variables.thread, body: variables.body });
      return { addPullRequestReviewThreadReply: { comment: { id: "C" } } };
    }
    if (query.includes("resolveReviewThread")) {
      if (confirmResolve) writes.push({ resolve: variables.thread });
      return {
        resolveReviewThread: { thread: { isResolved: confirmResolve } },
      };
    }
    if (query.startsWith("query"))
      return {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false },
              nodes: threadNodes,
            },
          },
        },
      };
    writes.push({ ready: true });
    return {
      markPullRequestReadyForReview: { pullRequest: { isDraft: false } },
    };
  };
  const gh = new GitHubAutomation(repo, api, graph);
  return {
    failLookup: (failure: number | "network") => (lookupFailure = failure),
    permissionReads,
    t,
    pr,
    ci,
    devin,
    comments,
    inline,
    reviews,
    writes,
    gh,
    setThreads: (nodes: any[]) => (threadNodes = nodes),
    refuseGraph: () => (refuseGraph = true),
    confirmResolve: (v: boolean) => (confirmResolve = v),
    setStatuses: (s: any[]) => (statuses = s),
    setRuns: (r: any[]) => (runs = r),
  };
}
test("only the repository's own CI on the exact head passes, and unresolved MR feedback is collected privately", async () => {
  const f = fixture();
  f.inline.push({
    id: 1,
    updated_at: "x",
    user: { login: "reviewer" },
    body: "PRIVATE source finding",
    path: "src/fixture.ts",
    line: 1,
  });
  const r = await f.gh.inspect(f.t);
  assert.equal(r.checks, "passed");
  assert.equal(r.feedback.length, 1);
  assert.match(r.feedback[0].text, /PRIVATE source finding/);
  await f.gh.attest(f.t, "fixture/reviewer", "a".repeat(64), [
    r.feedback[0].id,
  ]);
  assert(!JSON.stringify(f.writes).includes("PRIVATE"));
});
test("Devin's status is not a gate: missing, skipped, failed or forged, CI alone decides (journal 238)", async () => {
  // PR 584: Devin's status was "success" with the text "Full review skipped: trial expired",
  // and the Merge card said Devin passed. The owner took Devin out of the gate.
  const f = fixture();
  for (const statuses of [
    [],
    [{ ...f.devin, description: "Full review skipped: trial expired" }],
    [{ ...f.devin, state: "failure" }],
    [{ ...f.devin, creator: { login: "owner", type: "User" } }],
  ]) {
    f.setStatuses(statuses);
    assert.equal((await f.gh.inspect(f.t)).checks, "passed");
  }
});
test("a newer failed CI attempt cannot fall back to an old success, and a wrong workflow cannot authorize merge", async () => {
  const f = fixture();
  f.setRuns([{ ...f.ci, id: 11, conclusion: "failure" }, f.ci]);
  assert.equal((await f.gh.inspect(f.t)).checks, "failed");
  f.setRuns([{ ...f.ci, status: "in_progress", conclusion: null }]);
  assert.equal((await f.gh.inspect(f.t)).checks, "pending");
  f.setRuns([{ ...f.ci, path: ".github/workflows/not-ci.yml" }]);
  assert.equal((await f.gh.inspect(f.t)).checks, "pending");
});
test("an inline comment's feedback names its comment id without changing its identity (journal 238)", async () => {
  const f = fixture();
  f.inline.push({
    id: 41,
    updated_at: "x",
    user: { login: "owner" },
    body: "Stop retrying after expiry",
    path: "src/fixture.ts",
    line: 3,
    original_line: 3,
  });
  f.comments.push({
    id: 42,
    updated_at: "y",
    user: { login: "owner" },
    body: "A general comment",
  });
  f.setThreads([
    {
      id: "T1",
      isResolved: false,
      comments: {
        pageInfo: { hasNextPage: false },
        nodes: [{ databaseId: 41 }, { databaseId: 43 }],
      },
    },
  ]);
  const { feedback } = await f.gh.inspect(f.t);
  const inline = feedback.find((i: any) => /Stop retrying/.test(i.text))!;
  const general = feedback.find((i: any) => /general/.test(i.text))!;
  assert.equal(JSON.parse(inline.text).comment_id, 41);
  assert.equal("comment_id" in JSON.parse(general.text), false);
  // The item names every comment of its review thread; a general comment has none.
  assert.deepEqual(inline.thread, [41, 43]);
  assert.equal("thread" in general, false);
  // The identity is the one the comment had before the id was added to its text, so a job
  // open across the release is not sent its handled comments again.
  const before = JSON.stringify({
    author: "owner",
    path: "src/fixture.ts",
    line: 3,
    comment: "Stop retrying after expiry",
  });
  assert.equal(
    inline.id,
    createHash("sha256").update(`41:x:${before}`).digest("hex"),
  );
});
test("review threads can be listed, answered and resolved, and Chief's own reply is not feedback (journal 238)", async () => {
  const f = fixture();
  const node = (id: string, ids: number[], isResolved = false) => ({
    id,
    isResolved,
    comments: {
      pageInfo: { hasNextPage: false },
      nodes: ids.map((databaseId) => ({ databaseId })),
    },
  });
  f.setThreads([node("T1", [1]), node("T2", [2, 3]), node("T3", [4], true)]);
  // Only unresolved threads, each with the ids of its comments.
  assert.deepEqual(await f.gh.openThreads(f.t), [
    { id: "T1", comments: [1] },
    { id: "T2", comments: [2, 3] },
  ]);
  await f.gh.replyToThread("T1", "Fixed in src/a.ts with a test");
  assert.equal(await f.gh.resolveThread("T1"), true);
  assert.deepEqual(f.writes, [
    {
      reply: "T1",
      body: "Chief feedback response: Fixed in src/a.ts with a test",
    },
    { resolve: "T1" },
  ]);
  // Only GitHub's own confirmation counts as resolved.
  f.confirmResolve(false);
  assert.equal(await f.gh.resolveThread("T2"), false);
  // Chief's reply on a thread that stays open is not feedback for the coder.
  f.inline.push({
    id: 5,
    in_reply_to_id: 2,
    path: "src/a.ts",
    user: { login: "chief-coding-publisher[bot]" },
    body: "Chief feedback response: Left as is: the request excludes it",
  });
  f.setThreads([node("T2", [2, 5])]);
  assert.equal((await f.gh.inspect(f.t)).feedback.length, 0);
  // A refused write is an error for the caller, and a moved head is never read for answers.
  f.refuseGraph();
  await assert.rejects(f.gh.replyToThread("T2", "Fixed"), /refused/);
  // A thread list that is cut off is refused: an answer's thread would look closed.
  f.setThreads([
    {
      ...node("T2", [2]),
      comments: { pageInfo: { hasNextPage: true }, nodes: [{ databaseId: 2 }] },
    },
  ]);
  await assert.rejects(f.gh.openThreads(f.t), /exceeds bounds/);
  f.pr.head.sha = "e".repeat(40);
  await assert.rejects(f.gh.openThreads(f.t), /target changed/);
});
test("comments edited after a prior review get a new feedback identity; oversized comments are not silently discarded", async () => {
  const f = fixture();
  f.comments.push({
    id: 1,
    body: "Fix case A",
    updated_at: "first",
    user: { login: "owner" },
  });
  const first = (await f.gh.inspect(f.t)).feedback[0].id;
  f.comments[0].body = "Fix case B";
  assert.notEqual((await f.gh.inspect(f.t)).feedback[0].id, first);
  f.comments[0].body = "x".repeat(8000);
  await assert.rejects(f.gh.inspect(f.t), /bounds/);
});
test("a push that makes a review comment outdated leaves its identity alone; an edit or a new comment does not (journal 242)", async () => {
  const f = fixture();
  // As GitHub returned one of Devin's findings before and after the coder's next push.
  const finding = {
    id: 4001,
    user: { login: "devin-ai-integration[bot]", type: "Bot" },
    path: "src/fixture.ts",
    line: 195 as number | null,
    original_line: 195,
    position: 1 as number | null,
    original_position: 1,
    commit_id: "e".repeat(40),
    original_commit_id: "e".repeat(40),
    created_at: "2026-11-27T12:59:55Z",
    updated_at: "2026-11-27T12:59:58Z",
    body: "The fallback is read before it is set.\n<!-- BUG_fixture_0001 -->",
  };
  f.inline.push(finding);
  const [current] = (await f.gh.inspect(f.t)).feedback;
  assert.match(current.text, /"line":195/);
  // A comment delivered before this change, while it was on the line it was written against,
  // keeps the identity it had then (the hash of its id, last edit and the text delivered
  // before journal 238 added the comment id).
  const { comment_id, ...delivered } = JSON.parse(current.text);
  assert.equal(comment_id, 4001);
  assert.equal(
    current.id,
    createHash("sha256")
      .update(`4001:2026-11-27T12:59:58Z:${JSON.stringify(delivered)}`)
      .digest("hex"),
  );
  // A push that changes lines above it moves the comment and leaves it current.
  finding.line = 210;
  finding.position = 17;
  finding.commit_id = "9".repeat(40);
  const [moved] = (await f.gh.inspect(f.t)).feedback;
  assert.match(moved.text, /"line":210/);
  assert.equal(moved.id, current.id);
  finding.line = null;
  finding.position = null;
  finding.commit_id = "f".repeat(40);
  const [outdated] = (await f.gh.inspect(f.t)).feedback;
  // The coder is still told where the comment points now; only the identity ignores it.
  assert.match(outdated.text, /"line":null/);
  assert.equal(outdated.id, current.id);
  // The same words on another line are another comment.
  f.inline.push({ ...finding, id: 4002, original_line: 224 });
  const both = (await f.gh.inspect(f.t)).feedback.map((i) => i.id);
  assert.equal(both.length, 2);
  assert.equal(both[0], current.id);
  assert.notEqual(both[1], current.id);
  // An edit by its author is new feedback, outdated or not.
  finding.body = "The fallback is still read before it is set.";
  finding.updated_at = "2026-11-27T13:30:00Z";
  assert.notEqual((await f.gh.inspect(f.t)).feedback[0].id, current.id);
});
test("a Pi PR's rounds are driven only by the owner, collaborators, Devin and CI, and their text is whole (journal 193)", async () => {
  const f = fixture();
  const pi = { ...f.t, trustedFeedback: true };
  f.comments.push(
    {
      id: 1,
      body: "Owner: rename it",
      updated_at: "a",
      author_association: "OWNER",
      user: { login: "akhilvuputuri", type: "User" },
    },
    {
      id: 2,
      body: "Collaborator: " + "y".repeat(20_000),
      updated_at: "a",
      author_association: "COLLABORATOR",
      user: { login: "helper", type: "User" },
    },
    {
      id: 7,
      body: "Reader: read-only collaborator",
      updated_at: "a",
      author_association: "COLLABORATOR",
      user: { login: "reader", type: "User" },
    },
    {
      id: 3,
      body: "Stranger: rewrite everything",
      updated_at: "a",
      author_association: "NONE",
      user: { login: "stranger", type: "User" },
    },
    {
      id: 4,
      body: "Contributor: also this",
      updated_at: "a",
      author_association: "CONTRIBUTOR",
      user: { login: "drive-by", type: "User" },
    },
    {
      id: 5,
      body: "A bot that is not Devin",
      updated_at: "a",
      author_association: "NONE",
      user: { login: "devin-ai-integration[bot]", type: "User" },
    },
    {
      id: 6,
      body: "Devin: the heading level is wrong",
      updated_at: "a",
      author_association: "NONE",
      user: { login: "devin-ai-integration[bot]", type: "Bot" },
    },
  );
  const authors = (await f.gh.inspect(pi)).feedback.map(
    (i: any) => JSON.parse(i.text).comment.split(":")[0],
  );
  assert.deepEqual(authors.sort(), ["Collaborator", "Devin", "Owner"]);
  // Write access is read from GitHub, once per login and inspection; a read-only
  // collaborator drives nothing, and nobody else is looked up.
  assert.deepEqual(f.permissionReads.sort(), [
    "collaborators/helper/permission",
    "collaborators/reader/permission",
  ]);
  const whole = (await f.gh.inspect(pi)).feedback.find((i: any) =>
    i.text.includes("Collaborator"),
  );
  assert.equal(JSON.parse(whole!.text).comment.length, 20_014);
  // The legacy squad still takes every commenter and stops on an oversized item.
  await assert.rejects(f.gh.inspect(f.t), /bounds/);
});
test("a spoofed attestation comment is feedback and cannot suppress the real host record", async () => {
  const f = fixture();
  f.comments.push({
    id: 1,
    body: `Chief review attestation: ${head}`,
    updated_at: "now",
    user: { login: "someone" },
  });
  assert.equal((await f.gh.inspect(f.t)).feedback.length, 1);
  await f.gh.attest(f.t, "fixture/reviewer", "a".repeat(64));
  assert.equal(f.writes.length, 1);
});
test("merge is fenced to the recorded head, marks the owned draft ready and never bypasses repository rules", async () => {
  const f = fixture();
  const result = await f.gh.merge(f.t);
  assert.equal(result.sha, merged);
  assert.deepEqual(f.writes.at(-1).body, { sha: head, merge_method: "merge" });
  const changed = fixture();
  changed.pr.head.sha = "e".repeat(40);
  await assert.rejects(changed.gh.merge(changed.t), /changed/);
  assert.equal(changed.writes.length, 0);
  const foreign = fixture();
  foreign.pr.head.repo.full_name = "other/repo";
  await assert.rejects(foreign.gh.merge(foreign.t), /ownership/);
  assert.equal(foreign.writes.length, 0);
});
test("main moving changes the PR's base commit but neither readiness nor the exact-head merge (journal 180)", async () => {
  const f = fixture();
  // GitHub's base.sha follows main; the reviewed head and tree are unchanged.
  f.pr.base.sha = "f".repeat(40);
  await f.gh.ready(f.t);
  assert.deepEqual(f.writes.at(-1), { ready: true });
  f.pr.draft = false;
  const result = await f.gh.merge(f.t);
  assert.equal(result.sha, merged);
  assert.deepEqual(f.writes.at(-1).body, { sha: head, merge_method: "merge" });
});
test("merge reconciliation verifies the same head and returns the existing merge without a second write", async () => {
  const f = fixture();
  f.pr.merged = true;
  f.pr.merge_commit_sha = merged;
  assert.deepEqual(await f.gh.merge(f.t), { sha: merged });
  assert.equal(f.writes.length, 0);
  f.pr.head.sha = "e".repeat(40);
  await assert.rejects(f.gh.merge(f.t), /Different head/);
});

test("an explicitly reopened thread remains feedback despite old Devin resolved replies", async () => {
  const f = fixture();
  f.inline.push(
    {
      id: 1,
      body: "Required finding",
      updated_at: "2026-10-07T00:00:00Z",
      user: { login: "devin-ai-integration[bot]" },
    },
    {
      id: 2,
      in_reply_to_id: 1,
      body: "✅ **Resolved**: historical",
      created_at: "2026-10-07T00:01:00Z",
      user: { login: "devin-ai-integration[bot]" },
    },
  );
  f.setThreads([
    {
      isResolved: false,
      comments: {
        pageInfo: { hasNextPage: false },
        nodes: [{ databaseId: 1 }, { databaseId: 2 }],
      },
    },
  ]);
  let i = await f.gh.inspect(f.t);
  assert.equal(i.feedback.length, 2);
  assert.equal(i.unresolvedThreads, 1);
  f.setThreads([
    {
      isResolved: true,
      comments: {
        pageInfo: { hasNextPage: false },
        nodes: [{ databaseId: 1 }, { databaseId: 2 }],
      },
    },
  ]);
  i = await f.gh.inspect(f.t);
  assert.equal(i.feedback.length, 0);
  assert.equal(i.unresolvedThreads, 0);
});

test("Devin's all-clear summary review is not feedback, while its inline findings and human reviews are", async () => {
  const f = fixture();
  f.reviews.push({
    id: 50,
    state: "COMMENTED",
    commit_id: head,
    submitted_at: "2026-10-15T15:17:00Z",
    user: { login: "devin-ai-integration[bot]" },
    body: '## ✅ Devin Review: No Issues Found\n\nDevin Review analyzed this PR and found no bugs or issues to report.\n\n<!-- devin-review-badge-begin -->\n<a href="https://app.devin.ai/review/x">badge</a>',
  });
  let i = await f.gh.inspect(f.t);
  assert.equal(i.feedback.length, 0);
  f.inline.push({
    id: 51,
    updated_at: "2026-10-15T15:18:00Z",
    user: { login: "devin-ai-integration[bot]" },
    body: "Heading level is wrong\n<!-- devin-review-badge-begin -->",
    path: "docs/releases.md",
    line: 3,
  });
  f.reviews.push({
    id: 52,
    state: "CHANGES_REQUESTED",
    commit_id: head,
    submitted_at: "2026-10-15T15:19:00Z",
    user: { login: "akhilvuputuri" },
    body: "Please keep the older entries unchanged",
  });
  i = await f.gh.inspect(f.t);
  assert.equal(i.feedback.length, 2);
  assert.match(JSON.stringify(i.feedback), /Heading level is wrong/);
  assert.match(JSON.stringify(i.feedback), /keep the older entries/);
});

test("an approving review is not feedback, while the comments left inline with it are (journal 242)", async () => {
  // Job cd6b97b4: the owner's APPROVE review with a body started a round that changed nothing.
  const f = fixture();
  f.reviews.push({
    id: 60,
    state: "APPROVED",
    commit_id: head,
    submitted_at: "2026-12-11T17:47:00Z",
    user: { login: "akhilvuputuri" },
    body: "Looks good, merge when ready",
  });
  assert.deepEqual((await f.gh.inspect(f.t)).feedback, []);
  // An inline comment submitted with the same approval still reaches the coder.
  f.inline.push({
    id: 61,
    pull_request_review_id: 60,
    updated_at: "2026-12-11T17:47:00Z",
    user: { login: "akhilvuputuri" },
    body: "Nit: rename this helper",
    path: "src/fixture.ts",
    line: 7,
    original_line: 7,
  });
  // A review that comments or asks for changes is still feedback.
  f.reviews.push(
    {
      id: 62,
      state: "COMMENTED",
      commit_id: head,
      submitted_at: "2026-12-11T17:50:00Z",
      user: { login: "akhilvuputuri" },
      body: "One more thought on naming",
    },
    {
      id: 63,
      state: "CHANGES_REQUESTED",
      commit_id: head,
      submitted_at: "2026-12-11T17:51:00Z",
      user: { login: "akhilvuputuri" },
      body: "Please add a test",
    },
  );
  const texts = (await f.gh.inspect(f.t)).feedback.map((i) => i.text);
  assert.equal(texts.length, 3);
  assert.match(texts.join("\n"), /rename this helper/);
  assert.match(texts.join("\n"), /thought on naming/);
  assert.match(texts.join("\n"), /add a test/);
  assert.doesNotMatch(texts.join("\n"), /merge when ready/);
});

test("a permission lookup that fails ignores only that commenter; the owner's and Devin's comments still count (journal 193)", async () => {
  const { setOpsSink } = await import("../src/ops-log.js");
  for (const failure of [403, 404, "network"] as const) {
    const f = fixture();
    f.failLookup(failure);
    const logs: any[] = [];
    const previous = setOpsSink((line) => logs.push(JSON.parse(line)));
    try {
      f.comments.push(
        {
          id: 1,
          body: "Collaborator: change it",
          updated_at: "a",
          author_association: "COLLABORATOR",
          user: { login: "helper", type: "User" },
        },
        {
          id: 2,
          body: "Owner: rename it",
          updated_at: "a",
          author_association: "OWNER",
          user: { login: "akhilvuputuri", type: "User" },
        },
        {
          id: 3,
          body: "Devin: the heading level is wrong",
          updated_at: "a",
          author_association: "NONE",
          user: { login: "devin-ai-integration[bot]", type: "Bot" },
        },
      );
      const { feedback } = await f.gh.inspect({
        ...f.t,
        trustedFeedback: true,
      });
      assert.deepEqual(
        feedback
          .map((i: any) => JSON.parse(i.text).comment.split(":")[0])
          .sort(),
        ["Devin", "Owner"],
        String(failure),
      );
      const logged = logs.filter(
        (l) => l.event === "coding.pr_permission_unreadable",
      );
      assert.equal(logged.length, 1);
      assert.equal(
        logged[0].httpStatus,
        failure === "network" ? undefined : failure,
      );
      assert(!JSON.stringify(logged).includes("helper"));
    } finally {
      setOpsSink(previous);
    }
  }
});
