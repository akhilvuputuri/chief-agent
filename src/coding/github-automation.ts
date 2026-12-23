import { activeInlineComments } from "./mr-feedback.js";
import { createHash } from "node:crypto";
import { MergeRefused } from "./merge-policy.js";
import { opsLog } from "../ops-log.js";
import type {
  MergeTarget,
  PrAutomationRepository,
  PrInspection,
} from "./merge-policy.js";

type Api = (
  path: string,
  method?: string,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<any>;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const sha = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{40}$/.test(v);
/** Devin, when it comments on a PR: this login, as a GitHub App bot. */
const isDevin = (user: any) =>
  user?.login === "devin-ai-integration[bot]" && user?.type === "Bot";

/** GitHub operations remain on Chief, never in the coding sandbox. */
export class GitHubAutomation implements PrAutomationRepository {
  constructor(
    private repository: string,
    private api: Api,
    private graphql: (
      query: string,
      variables: Record<string, unknown>,
    ) => Promise<any>,
  ) {}
  private prNumber(url: string) {
    const prefix = `https://github.com/${this.repository}/pull/`;
    if (
      !url.startsWith(prefix) ||
      !/^[1-9][0-9]*$/.test(url.slice(prefix.length))
    )
      throw new Error("Invalid owned PR target");
    return Number(url.slice(prefix.length));
  }
  private number(t: MergeTarget) {
    if (![t.head, t.tree].every(sha))
      throw new Error("Invalid owned PR target");
    return this.prNumber(t.url);
  }
  private owned(t: MergeTarget, signal?: AbortSignal) {
    return this.ownedPr(t.id, this.number(t), signal);
  }
  private async ownedPr(id: string, number: number, signal?: AbortSignal) {
    const pr = await this.api(`pulls/${number}`, undefined, undefined, signal);
    if (
      pr.head?.repo?.full_name !== this.repository ||
      pr.base?.repo?.full_name !== this.repository ||
      pr.base?.ref !== "main" ||
      !new RegExp(`^chief/coding-${id}-r[1-9][0-9]*$`).test(pr.head?.ref ?? "")
    )
      throw new Error("PR ownership changed");
    return pr;
  }
  async outcome(job: { id: string; url: string }) {
    const pr = await this.ownedPr(
      job.id,
      this.prNumber(job.url),
      AbortSignal.timeout(30000),
    );
    return {
      merged: pr.merged === true,
      closed: pr.state !== "open",
      mergeSha: pr.merge_commit_sha,
    };
  }
  async inspect(t: MergeTarget): Promise<PrInspection> {
    const limit = AbortSignal.timeout(120000);
    const api = (path: string) => this.api(path, undefined, undefined, limit);
    const pr = await this.owned(t, limit);
    const main = await api("git/ref/heads/main");
    if (!sha(pr.head.sha)) throw new Error("PR head identity unavailable");
    const commit = await api(`git/commits/${pr.head.sha}`);
    if (!sha(pr.head.sha) || !sha(commit.tree?.sha) || !sha(main.object?.sha))
      throw new Error("PR identity unavailable");
    const result: PrInspection = {
      head: pr.head.sha,
      tree: commit.tree.sha,
      base: pr.base.sha,
      main: main.object.sha,
      merged: pr.merged === true,
      mergeSha: pr.merge_commit_sha,
      closed: pr.state !== "open",
      draft: pr.draft === true,
      mergeable: pr.mergeable,
      checks: "pending",
      feedback: [],
    };
    if (
      result.merged ||
      result.closed ||
      result.head !== t.head ||
      result.tree !== t.tree
    )
      return result;
    const runs = await api(
      `actions/runs?head_sha=${t.head}&event=pull_request&per_page=100`,
    );
    if (!Array.isArray(runs.workflow_runs) || runs.total_count > 100)
      throw new Error("Unbounded check history");
    const ci = runs.workflow_runs
      .filter(
        (r: any) =>
          r.head_sha === t.head &&
          r.head_repository?.full_name === this.repository &&
          r.repository?.full_name === this.repository &&
          r.path === ".github/workflows/ci.yml",
      )
      .sort((a: any, b: any) => b.id - a.id)[0];
    // The repository's own CI run on this exact head is the check. Devin's review status is
    // not read (owner decision, 13 December 2026, journal 238): its free review ended, and a
    // status that said "review skipped" had been counted as a pass.
    if (ci?.status === "completed")
      result.checks = ci.conclusion === "success" ? "passed" : "failed";
    const comments = await api(
      `issues/${this.number(t)}/comments?per_page=100`,
    );
    const inline = await api(`pulls/${this.number(t)}/comments?per_page=100`);
    const reviews = await api(`pulls/${this.number(t)}/reviews?per_page=100`);
    if (
      ![comments, inline, reviews].every(
        (a) => Array.isArray(a) && a.length < 100,
      )
    )
      throw new Error("Feedback exceeds inspection bound");
    const [owner, name] = this.repository.split("/");
    const threads = await this.graphql(
      "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){pageInfo{hasNextPage}nodes{isResolved comments(first:100){pageInfo{hasNextPage}nodes{databaseId}}}}}}}",
      { owner, name, number: this.number(t) },
    );
    const collection = threads.repository?.pullRequest?.reviewThreads;
    if (
      !collection ||
      collection.pageInfo?.hasNextPage ||
      !Array.isArray(collection.nodes) ||
      collection.nodes.some(
        (n: any) =>
          n.comments?.pageInfo?.hasNextPage ||
          !Array.isArray(n.comments?.nodes),
      )
    )
      throw new Error("Review thread state is unavailable or exceeds bounds");
    result.unresolvedThreads = collection.nodes.filter(
      (n: any) => n.isResolved !== true,
    ).length;
    const resolved = new Set<number>(
      collection.nodes
        .filter((n: any) => n.isResolved === true)
        .flatMap((n: any) => n.comments.nodes.map((c: any) => c.databaseId)),
    );
    // Each inline comment's thread, as the ids of every comment in it.
    const threadOf = new Map<number, number[]>();
    for (const n of collection.nodes) {
      const ids = n.comments.nodes.map((c: any) => c.databaseId as number);
      for (const id of ids) threadOf.set(id, ids);
    }
    /**
     * Who may drive a Pi PR's feedback rounds (journal 193): the repository's owner (GitHub's
     * author association), people with write access or more (GitHub's collaborator
     * permission for that login: `write`, which includes maintain, or `admin`; a read-only
     * collaborator does not count), and Devin. Anyone else's comment stays on GitHub and
     * reaches no coder. CI results are read from the repository's own workflow run.
     */
    const writers = new Map<string, boolean>();
    const trusted = async (c: any) => {
      if (isDevin(c.user) || c.author_association === "OWNER") return true;
      const login = c.user?.login;
      if (
        !["COLLABORATOR", "MEMBER"].includes(c.author_association) ||
        typeof login !== "string" ||
        !/^[A-Za-z0-9-]{1,39}$/.test(login)
      )
        return false;
      if (!writers.has(login)) {
        // A failed lookup leaves this login untrusted for this inspection only; it never
        // stops the reading, so the owner's and Devin's comments still count (journal 193).
        let permission: unknown;
        try {
          permission = (await api(`collaborators/${login}/permission`))
            ?.permission;
        } catch (error) {
          const status = (error as { httpStatus?: number })?.httpStatus;
          // The status alone: no token, no response body, no login.
          opsLog("coding.pr_permission_unreadable", "warn", {
            ref: t.id,
            ...(status ? { httpStatus: status } : {}),
          });
        }
        writers.set(
          login,
          typeof permission === "string" &&
            ["admin", "write"].includes(permission),
        );
      }
      return writers.get(login)!;
    };
    for (const c of [
      ...comments,
      ...activeInlineComments(inline, resolved),
      // An approval asks for no change, so its body is not feedback; comments left inline with
      // it arrive above, through the inline comments (journal 247).
      ...reviews.filter(
        (r: any) =>
          r.state !== "PENDING" &&
          r.state !== "APPROVED" &&
          r.commit_id === t.head,
      ),
    ]) {
      if (
        typeof c.body !== "string" ||
        !c.body.trim() ||
        (c.user?.login === "chief-coding-publisher[bot]" &&
          (c.body.startsWith("Chief review attestation:") ||
            c.body.startsWith("Chief feedback response:"))) ||
        c.user?.login === "github-actions[bot]" ||
        // Devin's summary (badge) bodies are verdicts, not findings; its findings arrive inline.
        (c.user?.login === "devin-ai-integration[bot]" &&
          c.path === undefined &&
          c.body.includes("<!-- devin-review-badge-begin -->")) ||
        (t.trustedFeedback && !(await trusted(c)))
      )
        continue;
      const fields = {
        author: c.user?.login,
        path: c.path,
        line: c.line,
        comment: c.body,
      };
      const text = JSON.stringify(fields);
      if (!t.trustedFeedback && text.length > 7000)
        throw new Error(
          "MR feedback exceeds supported bounds; explicit review needed",
        );
      /**
       * A comment's identity uses only what GitHub leaves alone once the comment is written:
       * its id, its last edit, its author, its path, its body and, for a review comment, the
       * line it was written against (`original_line`). GitHub rewrites `line` on later pushes:
       * it moves it when the lines above shift and sets it to null when the comment becomes
       * outdated. So the current line is no part of the identity: with it, the coder's own
       * fix turned a handled comment into a new one (journal 247). An identity issued while
       * the comment was still on the line it was written against is unchanged by this.
       */
      const identity = JSON.stringify({
        author: c.user?.login,
        path: c.path,
        line: c.original_line,
        comment: c.body,
      });
      result.feedback.push({
        // The identity is of the comment as written, so adding the id below re-delivers nothing.
        id: digest(`${c.id}:${c.updated_at ?? c.submitted_at}:${identity}`),
        // An inline comment belongs to a review thread; its id lets the coder answer that
        // thread in its report (journal 238).
        text:
          c.path !== undefined && Number.isSafeInteger(c.id)
            ? JSON.stringify({ ...fields, comment_id: c.id })
            : text,
        // Inline comments only: other collections have their own id spaces.
        ...(c.path !== undefined && threadOf.has(c.id)
          ? { thread: threadOf.get(c.id) }
          : {}),
      });
    }
    if (ci?.status === "completed" && ci.conclusion !== "success") {
      const jobs = await api(
        `actions/runs/${ci.id}/attempts/${ci.run_attempt}/jobs?per_page=100`,
      );
      if (!Array.isArray(jobs.jobs) || jobs.total_count > 100)
        throw new Error("Unbounded CI job history");
      for (const j of jobs.jobs.filter(
        (j: any) => j.conclusion !== "success",
      )) {
        let annotations: any[] = [];
        const check = /\/check-runs\/([0-9]+)$/.exec(j.check_run_url ?? "");
        if (check)
          annotations = await api(
            `check-runs/${check[1]}/annotations?per_page=100`,
          );
        if (!Array.isArray(annotations) || annotations.length === 100)
          throw new Error("Unbounded check annotations");
        const text = JSON.stringify({
          job: j.name,
          conclusion: j.conclusion,
          steps: j.steps?.filter((s: any) => s.conclusion !== "success"),
          annotations,
        });
        if (!t.trustedFeedback && text.length > 7000)
          throw new Error(
            "CI feedback exceeds supported bounds; explicit review needed",
          );
        result.feedback.push({
          id: `ci:${ci.id}:${ci.run_attempt}:${j.id}`,
          text,
        });
      }
    }
    return result;
  }
  async ready(t: MergeTarget) {
    const pr = await this.owned(t);
    // The PR's base.sha follows main as it moves; only the head identifies what was reviewed.
    if (pr.state !== "open" || pr.merged || pr.head.sha !== t.head)
      throw new Error("Readiness target changed");
    if (!pr.draft) return;
    const data = await this.graphql(
      "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}",
      { id: pr.node_id },
    );
    if (data.markPullRequestReadyForReview?.pullRequest?.isDraft !== false)
      throw new Error("PR readiness acknowledgement uncertain");
  }
  /** The PR's unresolved review threads, each with the ids of its comments. */
  async openThreads(t: MergeTarget) {
    const pr = await this.owned(t);
    if (pr.state !== "open" || pr.merged || pr.head.sha !== t.head)
      throw new Error("Thread answer target changed");
    const [owner, name] = this.repository.split("/");
    const data = await this.graphql(
      "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){pageInfo{hasNextPage}nodes{id isResolved comments(first:100){pageInfo{hasNextPage}nodes{databaseId}}}}}}}",
      { owner, name, number: this.number(t) },
    );
    const list = data.repository?.pullRequest?.reviewThreads;
    const threads = list?.nodes;
    // A list that is cut off would make an answer's thread look closed.
    if (
      !Array.isArray(threads) ||
      list.pageInfo?.hasNextPage ||
      threads.some(
        (n: any) =>
          typeof n?.id !== "string" ||
          !Array.isArray(n.comments?.nodes) ||
          n.comments.pageInfo?.hasNextPage,
      )
    )
      throw new Error("Review thread state is unavailable or exceeds bounds");
    return threads
      .filter((n: any) => n.isResolved !== true)
      .map((n: any) => ({
        id: n.id as string,
        comments: n.comments.nodes.map((c: any) => c.databaseId as number),
      }));
  }
  /** Posts a coder's answer on a review thread, marked as Chief's so inspection skips it. */
  async replyToThread(thread: string, reply: string) {
    await this.graphql(
      "mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}",
      { thread, body: `Chief feedback response: ${reply}` },
    );
  }
  /** Resolves a review thread; true only when GitHub confirms it is resolved. */
  async resolveThread(thread: string) {
    const data = await this.graphql(
      "mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){thread{isResolved}}}",
      { thread },
    );
    return data.resolveReviewThread?.thread?.isResolved === true;
  }
  async attest(
    t: MergeTarget,
    model: string,
    artifact: string,
    handledFeedback: string[] = [],
  ) {
    const marker = `Chief review attestation: ${t.head}`;
    const comments = await this.api(
      `issues/${this.number(t)}/comments?per_page=100`,
    );
    if (!Array.isArray(comments) || comments.length === 100)
      throw new Error("Attestation history unavailable");
    if (
      !comments.some(
        (c: any) =>
          c.user?.login === "chief-coding-publisher[bot]" &&
          c.body?.startsWith(marker),
      )
    )
      await this.api(`issues/${this.number(t)}/comments`, "POST", {
        body: `${marker}\n\nIndependent squad reviewer: ${model}. APPROVE of artifact ${artifact}; Chief verified the published Git tree ${t.tree} matches the reviewed candidate. The coder and reviewer used separate contexts, and the reviewer could not change the candidate. Required GitHub checks remain a separate merge gate. Private findings and source context are not copied here.${handledFeedback.length ? `\n\nChief feedback response: the squad rechecked this candidate against ${handledFeedback.length} collected MR feedback item(s). Reviewer approval is recorded above; external reviewers may still require their own recheck.` : ""}`,
      });
  }
  async merge(t: MergeTarget) {
    const pr = await this.owned(t);
    if (pr.merged === true) {
      if (pr.head.sha !== t.head || !sha(pr.merge_commit_sha))
        throw new Error("Different head was merged");
      return { sha: pr.merge_commit_sha as string };
    }
    // GitHub merges the pinned head onto main as it is now (journal 180); the result's tree
    // differs from the reviewed one when main has moved, and that is expected.
    if (pr.state !== "open" || pr.head.sha !== t.head)
      throw new Error("Merge target changed");
    if (pr.draft) await this.ready(t);
    let r;
    try {
      r = await this.api(`pulls/${this.number(t)}/merge`, "PUT", {
        sha: t.head,
        merge_method: "merge",
      });
    } catch (error) {
      if (
        [403, 404, 405, 409, 422].includes(
          (error as { httpStatus?: number }).httpStatus ?? 0,
        )
      )
        throw new MergeRefused(
          "GitHub refused merge; inspect branch rules or changed head before another attempt",
        );
      throw error;
    }
    if (r.merged !== true || !sha(r.sha))
      throw new Error("Merge acknowledgement uncertain");
    return { sha: r.sha };
  }
  async release(commit: string): Promise<"pending" | "success" | "failure"> {
    if (!sha(commit)) throw new Error("Invalid merge SHA");
    const statuses = await this.api(`commits/${commit}/statuses?per_page=100`);
    if (!Array.isArray(statuses) || statuses.length === 100)
      throw new Error("Release receipt history unavailable");
    const receipt = statuses.find(
      (s: any) => s.context === "companion/production",
    );
    if (!receipt) return "pending";
    const match = new RegExp(
      `^https://github.com/${this.repository}/actions/runs/([0-9]+)$`,
    ).exec(receipt.target_url ?? "");
    if (
      !match ||
      receipt.creator?.login !== "github-actions[bot]" ||
      receipt.creator?.type !== "Bot"
    )
      throw new Error("Untrusted release receipt");
    const run = await this.api(`actions/runs/${match[1]}`);
    if (
      run.path !== ".github/workflows/deploy.yml" ||
      run.head_sha !== commit ||
      run.head_branch !== "main" ||
      run.repository?.full_name !== this.repository ||
      run.head_repository?.full_name !== this.repository ||
      !["workflow_run", "workflow_dispatch"].includes(run.event)
    )
      throw new Error("Release identity mismatch");
    if (run.status !== "completed") return "pending";
    const jobs = await this.api(
      `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
    );
    const deploy = jobs.jobs?.find(
      (j: any) => j.name === "deploy" && j.run_id === run.id,
    );
    return receipt.state === "success" &&
      run.conclusion === "success" &&
      deploy?.conclusion === "success"
      ? "success"
      : "failure";
  }
}
