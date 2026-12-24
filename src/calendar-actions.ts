import { randomUUID } from "node:crypto";
import { type Database, event } from "./db.js";
import {
  CalendarNotSentError,
  CalendarTools,
  GoogleAuthError,
  GoogleHttpError,
} from "./calendar.js";
import {
  validateDraft,
  calendarPreview,
  type CalendarDraft,
} from "./calendar-draft.js";
import { ToolValidationError } from "./tool-errors.js";
type Decision = { status: string; url?: string; reason?: string };
// An approval is claimed only before it expires, its insert is sent only within
// ATTEMPT_WINDOW_MS of the claim, and the insert itself times out after 20s. Five
// minutes after expiry no attempt can still be in flight, so a missing
// deterministic event ID then means it was never created.
const ATTEMPT_WINDOW_MS = 60_000;
// A draft this close to expiry is left to lapse: the owner may be tapping it right now.
const REVOKE_MARGIN = "30 seconds";
const UNRESOLVED = "payload->>'execution' IN ('creating','uncertain')";
const PAST_ATTEMPTS = "expires_at < now() - interval '5 minutes'";
/** The recorded outcome of an approved attempt, or null while unresolved. */
function recorded(payload: any): Decision | null {
  if (payload.execution === "created")
    return { status: "created", url: payload.result?.url };
  if (payload.execution === "failed")
    return { status: "failed", reason: payload.failure?.code };
  if (payload.execution === "deleted") return { status: "deleted" };
  return null;
}
/** A bounded error category for logs; never provider text. */
function cause(e: unknown) {
  return {
    cause:
      e instanceof GoogleHttpError
        ? "http"
        : e instanceof GoogleAuthError
          ? e.kind
          : (e as Error)?.name === "TimeoutError"
            ? "timeout"
            : "error",
    httpStatus: e instanceof GoogleHttpError ? e.status : undefined,
  };
}
/**
 * The owner's recent calendar approval cards with their real status, for each turn's state:
 * pending, approved, denied, revoked (withdrawn by Chief), or expired (a pending card past its expiry). Listing only live
 * pending cards made an approved or expired card vanish, so Chief could not explain it or
 * resolve "try again" to it (journal 217).
 */
export async function recentCalendarApprovals(db: Database, user: string) {
  return (
    await db.query(
      `SELECT id,CASE WHEN status='pending' AND expires_at<=now() THEN 'expired' WHEN status='denied' AND payload->>'execution'='revoked' THEN 'revoked' ELSE status END AS status,
         created_at,expires_at,payload->'draft' AS draft,payload->>'execution' AS execution,payload->'result' AS result
       FROM approvals WHERE user_id=$1 AND operation='calendar_create' AND created_at > now() - interval '1 day'
       ORDER BY created_at DESC,id LIMIT 5`,
      [user],
    )
  ).rows;
}
/**
 * What a saved draft's Telegram card should say now (journal 262), read from the approval
 * itself. `outcome` is absent while the card can still be approved. `unresolved` means it was
 * approved and nobody knows yet whether the event exists, so the owner must be able to check.
 */
export async function calendarCardState(
  db: Database,
  user: string,
  id: string,
): Promise<
  | {
      draft: CalendarDraft;
      messageId?: number;
      expired: boolean;
      unresolved: boolean;
      outcome?: string;
    }
  | undefined
> {
  const row = (
    await db.query(
      "SELECT status,payload,status='pending' AND expires_at<=now() AS expired FROM approvals WHERE id=$1 AND user_id=$2 AND operation='calendar_create'",
      [id, user],
    )
  ).rows[0];
  if (!row) return undefined;
  const { payload } = row;
  const outcome = row.expired
    ? "Expired. No event was created."
    : row.status === "denied"
      ? payload.execution === "revoked"
        ? "Withdrawn by Chief. No event was created."
        : "Declined. No event was created."
      : row.status === "approved"
        ? ({
            created: "Approved. Event created.",
            failed: "Approved, but no event was created.",
            deleted: "Approved. The event was created and later deleted.",
          }[payload.execution as string] ??
          "Approved. Not confirmed yet whether the event was created.")
        : undefined;
  return {
    draft: validateDraft(payload.draft),
    ...(payload.telegramMessageId
      ? { messageId: Number(payload.telegramMessageId) }
      : {}),
    expired: row.expired,
    unresolved: row.status === "approved" && !recorded(payload),
    ...(outcome ? { outcome } : {}),
  };
}
export class CalendarActions {
  constructor(
    private db: Database,
    private calendar: Pick<CalendarTools, "create" | "findCreated">,
    private owner: string,
    private clock: () => number = () => performance.now(),
  ) {}
  async draft(user: string, run: string, input: unknown) {
    if (!this.owner || user !== this.owner)
      throw new Error("Calendar is not connected for this user");
    const draft = validateDraft(input);
    const unresolved = (
      await this.db.query(
        "SELECT * FROM approvals WHERE user_id=$1 AND operation='calendar_create' AND status='approved' AND payload->>'execution' IN ('creating','uncertain') ORDER BY created_at",
        [user],
      )
    ).rows;
    for (const previous of unresolved) {
      const settled = await this.settle(previous).catch(async (e) => {
        await event(this.db, user, previous.run_id, "calendar.check_failed", {
          id: previous.id,
          ...cause(e),
        });
        return null;
      });
      if (settled?.status === "failed" || settled?.status === "deleted")
        continue;
      throw new ToolValidationError(
        settled?.status === "created"
          ? "A previous approved Calendar event was found in Google Calendar and is now recorded as created. No new draft was saved; confirm with the owner before drafting another."
          : settled
            ? "A previous approved Calendar event has an uncertain outcome. No new draft was saved. It is checked again automatically from 20 minutes after it was drafted; ask the owner to try again then, or use its Telegram Check status button."
            : "A previous approved Calendar event has an uncertain outcome and checking Google Calendar for it failed. No new draft was saved. Use its Telegram Check status button or request operator inspection before trying again.",
      );
    }
    const id = randomUUID();
    const saved = (
      await this.db.query(
        "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,$2,$3,'calendar_create',$4::jsonb) RETURNING expires_at",
        [id, user, run, JSON.stringify({ draft, execution: "not_started" })],
      )
    ).rows[0];
    return {
      approvalId: id,
      status: "awaiting_approval",
      expiresAt: new Date(saved.expires_at).toISOString(),
      preview: calendarPreview(draft),
      note: "Only saved a draft. The user must approve the exact event using the Telegram button before expiresAt; after that the button no longer works and a new draft is needed. No event exists yet.",
    };
  }
  /**
   * Withdraws one of the owner's own pending drafts by id. The row becomes denied with
   * execution "revoked", so its Telegram button can no longer claim it; the claim in decide()
   * needs status 'pending'. Only a draft that is still pending and not close to expiry is
   * revoked. Nothing is sent to Google, so a real calendar event is never touched.
   */
  async revoke(user: string, id: string) {
    if (!this.owner || user !== this.owner)
      throw new Error("Calendar is not connected for this user");
    const saved = (
      await this.db.query(
        `UPDATE approvals SET status='denied',payload=payload || jsonb_build_object('execution','revoked','revokedAt',now())
         WHERE id=$1 AND user_id=$2 AND operation='calendar_create' AND status='pending'
           AND expires_at>now()+$3::interval AND payload->>'execution'='not_started' RETURNING run_id`,
        [id, user, REVOKE_MARGIN],
      )
    ).rows[0];
    if (saved) {
      await event(this.db, user, saved.run_id, "calendar.revoked", { id });
      return {
        approvalId: id,
        status: "revoked",
        note: "The draft is withdrawn and its Telegram button no longer works. No event was created, and no calendar event was touched.",
      };
    }
    const row = (
      await this.db.query(
        "SELECT status,payload,expires_at<=now() AS expired FROM approvals WHERE id=$1 AND user_id=$2 AND operation='calendar_create'",
        [id, user],
      )
    ).rows[0];
    if (!row)
      throw new ToolValidationError(
        "No calendar draft with that id belongs to the owner. Nothing was revoked.",
      );
    if (row.status === "denied" && row.payload.execution === "revoked")
      return {
        approvalId: id,
        status: "revoked",
        note: "This draft was already withdrawn. No event was created.",
      };
    throw new ToolValidationError(
      row.status === "denied"
        ? "The owner already declined this draft. Nothing to revoke."
        : row.status === "approved"
          ? `This draft was already approved (${row.payload.execution === "created" ? "the event was created" : "the event is being created or its outcome is unconfirmed"}). It cannot be revoked, and no calendar event is ever deleted by this tool. Nothing was changed.`
          : row.expired
            ? "This draft has expired, so its button no longer works. Nothing to revoke."
            : "This draft is about to expire, so it is not revoked. It will lapse on its own and its button stops working then.",
    );
  }
  async decide(user: string, id: string, approve: boolean): Promise<Decision> {
    if (!this.owner || user !== this.owner)
      throw new Error("Calendar is not connected for this user");
    // Measured before the claim is sent: the claim commits after this instant and
    // before expiry, so however late its response arrives, no insert is sent
    // later than ATTEMPT_WINDOW_MS after expiry.
    const sendBy = this.clock() + ATTEMPT_WINDOW_MS;
    const claimed = (
      await this.db.query(
        "UPDATE approvals SET status=$3,payload=jsonb_set(payload,'{execution}',$4::jsonb) WHERE id=$1 AND user_id=$2 AND operation='calendar_create' AND status='pending' AND expires_at>now() RETURNING *",
        [
          id,
          user,
          approve ? "approved" : "denied",
          JSON.stringify(approve ? "creating" : "not_started"),
        ],
      )
    ).rows[0];
    if (!claimed) {
      const previous = (
        await this.db.query(
          "SELECT * FROM approvals WHERE id=$1 AND user_id=$2 AND operation='calendar_create'",
          [id, user],
        )
      ).rows[0];
      if (!previous || previous.status !== "approved" || !approve)
        throw new Error("Approval unavailable, expired, or already used");
      return recorded(previous.payload) ?? this.settle(previous);
    }
    await event(this.db, user, claimed.run_id, "calendar.approval_decided", {
      id,
      approved: approve,
    });
    if (!approve) return { status: "denied" };
    try {
      // create() validates the stored draft before sending, so a rejection there is also not sent.
      const result = await this.calendar.create(
        user,
        id,
        claimed.payload.draft,
        sendBy,
      );
      return await this.record(claimed, result);
    } catch (e) {
      if (e instanceof CalendarNotSentError) {
        // Nothing reached the Calendar API, so this is a definite non-creation, not an uncertain write.
        const reason = e.reason;
        const saved = await this.db.query(
          "UPDATE approvals SET payload=payload || $3::jsonb WHERE id=$1 AND user_id=$2 AND payload->>'execution'='creating' RETURNING id",
          [
            id,
            user,
            JSON.stringify({ execution: "failed", failure: { code: reason } }),
          ],
        );
        // Another process settled the row; report what was recorded.
        if (!saved.rows[0]) return this.current(claimed);
        await event(this.db, user, claimed.run_id, "calendar.not_sent", {
          id,
          reason,
        });
        return { status: "failed", reason };
      }
      const marked = await this.db.query(
        "UPDATE approvals SET payload=jsonb_set(payload,'{execution}','\"uncertain\"'::jsonb) WHERE id=$1 AND user_id=$2 AND payload->>'execution'='creating' RETURNING id",
        [id, user],
      );
      // A settlement already recorded a terminal outcome; never reopen it.
      if (!marked.rows[0]) return this.current(claimed);
      await event(this.db, user, claimed.run_id, "calendar.uncertain", {
        id,
        ...cause(e),
      });
      return { status: "uncertain" };
    }
  }
  /**
   * Read-only reconciliation of an approved attempt by its deterministic event
   * ID. Never replays a possibly completed POST. Absence counts as a definite
   * non-creation only once no attempt can still be in flight.
   */
  private async settle(approval: any): Promise<Decision> {
    const found = await this.calendar.findCreated(
      approval.user_id,
      approval.id,
    );
    // Created, then deleted by the owner in Google Calendar: settled, never recreated.
    if (found?.status === "cancelled")
      return this.conclude(approval, { execution: "deleted" }, "deleted", "");
    if (found) return this.record(approval, found);
    return this.conclude(
      approval,
      { execution: "failed", failure: { code: "not_found" } },
      "absent",
      `AND ${PAST_ATTEMPTS}`,
    );
  }
  private async conclude(
    approval: any,
    outcome: Record<string, unknown>,
    state: string,
    guard: string,
  ): Promise<Decision> {
    const saved = await this.db.query(
      `UPDATE approvals SET payload=payload || $3::jsonb WHERE id=$1 AND user_id=$2 AND ${UNRESOLVED} ${guard} RETURNING payload`,
      [approval.id, approval.user_id, JSON.stringify(outcome)],
    );
    if (saved.rows[0]) {
      await event(
        this.db,
        approval.user_id,
        approval.run_id,
        "calendar.reconciled",
        { id: approval.id, state },
      );
      return recorded(saved.rows[0].payload)!;
    }
    // Still inside the attempt window, or another check settled it first.
    return this.current(approval);
  }
  /** The approval's recorded outcome, or uncertain while it is unresolved. */
  private async current(approval: any): Promise<Decision> {
    const row = (
      await this.db.query(
        "SELECT payload FROM approvals WHERE id=$1 AND user_id=$2",
        [approval.id, approval.user_id],
      )
    ).rows[0];
    return (row && recorded(row.payload)) ?? { status: "uncertain" };
  }
  private async record(approval: any, result: any): Promise<Decision> {
    if (result.id !== approval.id.replaceAll("-", ""))
      throw new Error("Unexpected created event identity");
    const url =
      typeof result.htmlLink === "string" &&
      /^https:\/\/(calendar\.google\.com|www\.google\.com)\//.test(
        result.htmlLink,
      )
        ? result.htmlLink
        : undefined;
    const saved = await this.db.query(
      `WITH saved AS (
        UPDATE approvals SET payload=payload || $4::jsonb WHERE id=$1 AND user_id=$2 AND ${UNRESOLVED} RETURNING id
      ), receipt AS (
        INSERT INTO tool_receipts(id,user_id,run_id,task_id,operation,status,details)
        SELECT $1,$2,$3,(SELECT task_id FROM work_turns WHERE run_id=$3),'calendar_create','success',$5::jsonb FROM saved
        ON CONFLICT(id) DO NOTHING
      ) INSERT INTO events(user_id,run_id,type,data) SELECT $2,$3,'calendar.created',$5::jsonb FROM saved RETURNING id`,
      [
        approval.id,
        approval.user_id,
        approval.run_id,
        JSON.stringify({
          execution: "created",
          result: { id: result.id, url },
        }),
        JSON.stringify({ id: result.id, url, approvalId: approval.id }),
      ],
    );
    // Already recorded (a duplicate callback, or a settlement that won): report that.
    if (!saved.rows[0]) return this.current(approval);
    return { status: "created", url };
  }
}
