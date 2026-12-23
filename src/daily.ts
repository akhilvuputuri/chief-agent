import { errorFields, opsLog } from "./ops-log.js";
import { randomUUID } from "node:crypto";
import type { Database } from "./db.js";
import type { Action } from "./protocol.js";
export type DailyAction = Extract<
  Action,
  {
    operation:
      `item_${string}` | `schedule_${string}` | "calendar_list" | "daily_sync";
  }
>;
export { ScheduleParser } from "./schedule.js";
import { ScheduleParser } from "./schedule.js";
import { ToolValidationError } from "./tool-errors.js";
import { summaryScheduleId } from "./subscription-summary.js";
/** Parsing runs before any write, so a rejected schedule is a validation failure. */
async function parseSchedule(
  parser: Pick<ScheduleParser, "next">,
  schedule: string,
  saved?: unknown,
) {
  try {
    return await parser.next(schedule, saved);
  } catch (error) {
    throw new ToolValidationError(
      error instanceof Error ? error.message : "Invalid schedule",
    );
  }
}
async function scheduleWrite(db: Database, sql: string, values: unknown[]) {
  try {
    return await db.query(sql, values);
  } catch (error) {
    if (
      (error as { constraint?: string }).constraint ===
      "daily_schedule_capacity_limit"
    )
      throw new ToolValidationError("Limit of 50 active schedules reached");
    throw error;
  }
}
export class DailyTools {
  constructor(
    private db: Database,
    private parser: Pick<ScheduleParser, "next">,
    private calendar: {
      list(user: string, start: string, end: string): Promise<unknown>;
    },
    private mirror: { sync(user: string): Promise<unknown> },
  ) {}
  async call(user: string, a: DailyAction): Promise<unknown> {
    const db = this.db;
    if (a.operation === "calendar_list")
      return this.calendar.list(user, a.start, a.end);
    if (a.operation === "daily_sync") return this.mirror.sync(user);
    if (a.operation === "item_list")
      return (
        await db.query(
          `SELECT * FROM daily_items WHERE user_id=$1 AND ($2::text IS NULL OR kind=$2) AND ($3::text IS NULL OR status=$3) ORDER BY due_at NULLS LAST,updated_at DESC LIMIT 200`,
          [user, a.kind ?? null, a.status ?? null],
        )
      ).rows;
    if (a.operation === "item_save")
      return (
        await db.query(
          `INSERT INTO daily_items(id,user_id,kind,title,content,due_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [randomUUID(), user, a.kind, a.title, a.content, a.dueAt ?? null],
        )
      ).rows[0];
    if (a.operation === "item_update") {
      const row = (
        await db.query(
          `UPDATE daily_items SET title=COALESCE($3,title),content=COALESCE($4,content),status=COALESCE($5,status),due_at=CASE WHEN $6 THEN $7::timestamptz ELSE due_at END,updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *`,
          [
            a.id,
            user,
            a.title ?? null,
            a.content ?? null,
            a.status ?? null,
            a.dueAt !== undefined,
            a.dueAt ?? null,
          ],
        )
      ).rows[0];
      if (!row) throw new Error("Item not found");
      return row;
    }
    // Sent and cancelled reminders are history, kept to answer whether one went out. Listed by
    // default and oldest first, they pushed the live ones past what the model is shown of a
    // long result (journal 251). A failed one is listed: it needs a decision.
    if (a.operation === "schedule_list")
      return (
        await db.query(
          `SELECT id,kind,content,schedule,next_run,status,include_email,include_calendar,last_delivered,last_error FROM daily_schedules
           WHERE user_id=$1 AND ($2 OR status NOT IN ('completed','cancelled'))
           ORDER BY status IN ('completed','cancelled'),CASE WHEN status IN ('completed','cancelled') THEN next_run END DESC,next_run LIMIT 200`,
          [user, a.includeFinished === true],
        )
      ).rows;
    if (a.operation === "schedule_create") {
      const n = await parseSchedule(this.parser, a.schedule);
      if (!n.next || Date.parse(n.next) <= Date.now())
        throw new ToolValidationError("Choose a future time");
      const row = (
        await scheduleWrite(
          db,
          `INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run,include_email,include_calendar) SELECT $1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9 WHERE (SELECT count(*) FROM daily_schedules WHERE user_id=$2 AND status IN ('scheduled','processing'))<50 RETURNING *`,
          [
            randomUUID(),
            user,
            a.kind,
            a.content,
            a.schedule,
            JSON.stringify(n.parsed),
            n.next,
            a.includeEmail,
            a.includeCalendar,
          ],
        )
      ).rows[0];
      // The conditional insert saved nothing.
      if (!row)
        throw new ToolValidationError("Limit of 50 active schedules reached");
      return {
        ...row,
        timezone: "Asia/Singapore",
        note: "Briefings use a fixed summary of open tasks plus explicitly selected email/calendar sources. Task due dates alone do not create reminders.",
      };
    }
    const old = (
      await db.query(
        "SELECT * FROM daily_schedules WHERE id=$1 AND user_id=$2",
        [a.id, user],
      )
    ).rows[0];
    if (!old) throw new Error("Schedule not found");
    if (old.id === summaryScheduleId(user))
      throw new ToolValidationError(
        "This is the monthly subscription summary; use subscription_summary_set so its schedule and contents stay together.",
      );
    if (old.subscription_id)
      throw new ToolValidationError(
        "This reminder belongs to a subscription; use subscription_settings or update the subscription date so the record and reminder stay together.",
      );
    const n = a.schedule
      ? await parseSchedule(this.parser, a.schedule)
      : a.status === "scheduled"
        ? await parseSchedule(this.parser, old.schedule, old.parsed)
        : null;
    if (n && !n.next)
      throw new ToolValidationError(
        "Supply a new future schedule to resume this reminder",
      );
    return (
      await scheduleWrite(
        db,
        `UPDATE daily_schedules SET schedule=COALESCE($3,schedule),parsed=COALESCE($4::jsonb,parsed),next_run=COALESCE($5::timestamptz,next_run),status=COALESCE($6,status),lease=NULL,last_error=NULL,updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *`,
        [
          a.id,
          user,
          a.schedule ?? null,
          n ? JSON.stringify(n.parsed) : null,
          n?.next ?? null,
          a.status ?? (n ? "scheduled" : null),
        ],
      )
    ).rows[0];
  }
}
export class DailyWorker<T = string> {
  private busy = false;
  constructor(
    private db: Database,
    private parser: Pick<ScheduleParser, "next">,
    private send: (user: string, text: string | T) => Promise<unknown>,
    private briefing: (job: any) => Promise<T>,
    private sync: (user: string) => Promise<unknown>,
  ) {}
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      // Delivery may have reached Telegram before a crash. Never replay an ambiguous send automatically.
      await this.db.query(
        `UPDATE daily_schedules SET status='failed',last_error='Delivery interrupted; check Telegram before rescheduling',lease=NULL WHERE status='processing' AND started_at<now()-interval '10 minutes'`,
      );
      for (let i = 0; i < 5; i++) {
        const lease = randomUUID();
        const j = (
          await this.db.query(
            `UPDATE daily_schedules SET status='processing',lease=$1,started_at=now() WHERE id=(SELECT id FROM daily_schedules WHERE status='scheduled' AND next_run<=now() ORDER BY next_run FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
            [lease],
          )
        ).rows[0];
        if (!j) break;
        try {
          const text =
            j.kind === "reminder"
              ? `Reminder: ${j.content}`
              : await this.briefing(j);
          const valid = (
            await this.db.query(
              `SELECT id FROM daily_schedules WHERE id=$1 AND lease=$2 AND status='processing'`,
              [j.id, lease],
            )
          ).rows[0];
          const currentSubscription =
            !j.subscription_id ||
            (
              await this.db.query(
                // A price-change notice follows priceAlerts; every other linked reminder needs reminders on.
                "SELECT 1 FROM subscriptions s JOIN daily_schedules d ON d.id=$4 AND d.subscription_id=s.id WHERE s.id=$1 AND s.user_id=$2 AND s.revision=$3 AND s.data->>'status' IN ('active','trial') AND (s.data->>'reminderEnabled'='true' OR (s.data->>'pendingEffectiveDate'=to_char(d.subscription_date,'YYYY-MM-DD') AND coalesce(s.data->>'priceAlerts','true')<>'false'))",
                [j.subscription_id, j.user_id, j.subscription_revision, j.id],
              )
            ).rows.length > 0;
          if (!valid || !currentSubscription) {
            await this.db.query(
              "UPDATE daily_schedules SET status='cancelled',lease=NULL,last_error='Subscription changed before delivery; read its reminder settings' WHERE id=$1 AND lease=$2 AND status='processing'",
              [j.id, lease],
            );
            continue;
          }
          await this.send(j.user_id, text);
          const n =
            j.parsed.kind === "once"
              ? null
              : await this.parser.next(j.schedule, j.parsed);
          await this.db.query(
            `UPDATE daily_schedules SET status=$3,next_run=COALESCE($4::timestamptz,next_run),last_delivered=now(),lease=NULL,last_error=NULL WHERE id=$1 AND lease=$2`,
            [j.id, lease, n?.next ? "scheduled" : "completed", n?.next ?? null],
          );
          opsLog("daily.delivered", "info", { ref: j.id, kind: j.kind });
        } catch (error) {
          opsLog("daily.failed", "error", {
            ref: j.id,
            kind: j.kind,
            ...errorFields(error),
          });
          await this.db.query(
            `UPDATE daily_schedules SET status='failed',lease=NULL,last_error='Run or delivery failed; check Telegram before rescheduling' WHERE id=$1 AND lease=$2`,
            [j.id, lease],
          );
        }
        try {
          await this.sync(j.user_id);
        } catch {
          /* Delivery state remains in Postgres if Sheets is unavailable. */
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
