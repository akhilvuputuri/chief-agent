-- How Chief is doing, week by week, from what the host already records
-- (docs/chief-computer-plan.md, Phase 7). Read-only: eight SELECTs over the last eight
-- weeks, in Singapore weeks that start on Monday. Nothing here asks the owner to rate
-- anything.
-- It prints counts, tool names and error codes only: no message, argument or result text.
-- The numbers are still the owner's usage, so keep the output off the repo.
--
--   psql -At -F ' | ' < scripts/weekly-signals.sql

-- 1. Turns by how they ended. A conversation turn answers the owner; a background turn
-- is a routine's run, a watch or other queued work. "answer" is the ordinary ending;
-- "budget_exhausted" ran out of its allocation; "failed" stopped on an error;
-- "interrupted" was overtaken by a new message.
WITH turns AS (
  SELECT date_trunc('week', r.started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    CASE WHEN w.background THEN 'background' ELSE 'conversation' END AS kind,
    coalesce(r.stop_reason, r.state) AS ended
  FROM runtime_runs r JOIN work_turns w ON w.run_id=r.id AND w.user_id=r.user_id
  WHERE r.started_at >= now() - interval '8 weeks')
SELECT 'turns' AS row, week, kind, ended, count(*) AS turns
FROM turns GROUP BY week, kind, ended ORDER BY week, kind, count(*) DESC, ended;

-- 2. The share of conversation turns that failed or ran out of their allocation, and the
-- time charged to a conversation turn (its model and tool calls, not the wall clock), in
-- seconds.
WITH turns AS (
  SELECT date_trunc('week', r.started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    coalesce(r.stop_reason, r.state) AS ended, r.used_ms
  FROM runtime_runs r JOIN work_turns w ON w.run_id=r.id AND w.user_id=r.user_id
  WHERE NOT w.background AND r.started_at >= now() - interval '8 weeks')
SELECT 'conversation' AS row, week, count(*) AS turns,
  count(*) FILTER (WHERE ended IN ('failed','budget_exhausted')) AS failed_or_out_of_allocation,
  round(100.0 * count(*) FILTER (WHERE ended IN ('failed','budget_exhausted')) / count(*), 1) AS percent,
  round((percentile_cont(0.5) WITHIN GROUP (ORDER BY used_ms) / 1000)::numeric) AS median_seconds,
  round((percentile_cont(0.9) WITHIN GROUP (ORDER BY used_ms) / 1000)::numeric) AS p90_seconds
FROM turns GROUP BY week ORDER BY week;

-- 3. Tool calls, and how many did not succeed. "uncertain" is a write to another service
-- whose outcome is unknown; "interrupted" was not run or was cut off: the owner wrote again,
-- the turn was cancelled, or the gateway restarted.
SELECT 'calls' AS row,
  date_trunc('week', c.started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
  count(*) AS calls,
  count(*) FILTER (WHERE c.state='failed') AS failed,
  count(*) FILTER (WHERE c.state='uncertain') AS uncertain,
  count(*) FILTER (WHERE c.state='interrupted') AS interrupted,
  round(100.0 * count(*) FILTER (WHERE c.state<>'success') / count(*), 1) AS percent_not_success
FROM runtime_calls c WHERE c.started_at >= now() - interval '8 weeks'
GROUP BY 2 ORDER BY 2;

-- 4. Calls that did not succeed, by tool and error code. The tool is the name the model
-- called, so a name it made up appears as it wrote it, cut to 40 characters.
WITH failed AS (
  SELECT date_trunc('week', c.started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    left(c.operation, 40) AS tool,
    coalesce(c.result->'error'->>'code', c.state) AS code
  FROM runtime_calls c
  WHERE c.state<>'success' AND c.started_at >= now() - interval '8 weeks')
SELECT 'failures' AS row, week, tool, code, count(*) AS calls
FROM failed GROUP BY week, tool, code ORDER BY week, count(*) DESC, tool, code;

-- 5. Owner messages that signal a miss: one that is only punctuation (a bare "?"), and one
-- that repeats the message before it within ten minutes. Also the messages the host marked
-- failed: their turn failed, or they were set aside by a cancel, a stopped turn or a restart,
-- or could not be prepared.
WITH inputs AS (
  SELECT date_trunc('week', received_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    btrim(message) AS text, state, received_at,
    lag(btrim(message)) OVER (PARTITION BY user_id ORDER BY received_at, ordinal) AS before_text,
    lag(received_at) OVER (PARTITION BY user_id ORDER BY received_at, ordinal) AS before_at
  FROM conversation_inputs WHERE received_at >= now() - interval '8 weeks' - interval '10 minutes')
SELECT 'owner' AS row, week, count(*) AS messages,
  count(*) FILTER (WHERE text ~ '^[?!.…[:space:]]+$') AS only_punctuation,
  count(*) FILTER (WHERE text = before_text AND received_at - before_at < interval '10 minutes') AS repeated_within_10_minutes,
  count(*) FILTER (WHERE state='failed') AS marked_failed
FROM inputs WHERE received_at >= now() - interval '8 weeks'
GROUP BY week ORDER BY week;

-- 6. Final replies of conversation turns that push the work back to the owner or say it
-- could not be done. The phrases are a rough net: read a week that stands out, do not
-- trust one number.
-- A run's stored messages begin with the earlier conversation it was given, so a turn's
-- reply is looked for only after its last message from the owner: a turn that failed
-- before replying has none, and is not counted with the turn before it. A reply replaced
-- before it was sent is left out.
WITH turns AS (
  SELECT r.id AS run_id, r.user_id,
    date_trunc('week', r.started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    (SELECT max(m.ordinal) FROM run_messages m
      JOIN message_contents c ON c.user_id=m.user_id AND c.hash=m.hash
      WHERE m.run_id=r.id AND m.user_id=r.user_id AND c.payload->>'role'='user') AS asked_at
  FROM runtime_runs r
  JOIN work_turns w ON w.run_id=r.id AND w.user_id=r.user_id AND NOT w.background
  WHERE r.started_at >= now() - interval '8 weeks'),
finals AS (
  SELECT DISTINCT ON (m.run_id) t.week, c.payload->>'content' AS reply
  FROM turns t
  JOIN run_messages m ON m.run_id=t.run_id AND m.user_id=t.user_id AND m.ordinal > t.asked_at
  JOIN message_contents c ON c.user_id=m.user_id AND c.hash=m.hash
  WHERE c.payload->>'role'='assistant'
    AND coalesce(jsonb_array_length(c.payload->'tool_calls'),0)=0
    AND coalesce(c.payload->>'content','')<>''
    AND NOT EXISTS (SELECT 1 FROM run_message_context_exclusions x
      WHERE x.user_id=m.user_id AND x.run_id=m.run_id AND x.message_index=m.ordinal
        AND x.reason='superseded')
  ORDER BY m.run_id, m.ordinal DESC)
SELECT 'replies' AS row, week, count(*) AS final_replies,
  count(*) FILTER (WHERE reply ~* '(try again later|ask (me )?again|ask me later|come back later)') AS ask_again_later,
  count(*) FILTER (WHERE reply ~* '(i (can''t|cannot|couldn''t|could not)|i(''m| am| was) (unable|not able)|i wasn''t able|i don''t have (access|a way|the ability))') AS could_not
FROM finals GROUP BY week ORDER BY week;

-- 7. Whether the machine Chief was given is in use: shell and file-tool calls, tool calls
-- made by commands (chief tool), messages commands sent (chief notify), turns commands
-- asked for (chief wake), and routine commands the host ran with no model turn.
WITH weeks AS (
  SELECT generate_series(
    date_trunc('week', (now() - interval '8 weeks') AT TIME ZONE 'Asia/Singapore'),
    date_trunc('week', now() AT TIME ZONE 'Asia/Singapore'), interval '1 week')::date AS week),
calls AS (
  SELECT date_trunc('week', started_at AT TIME ZONE 'Asia/Singapore')::date AS week,
    count(*) FILTER (WHERE operation='shell' AND call_id NOT LIKE 'chief-%') AS shell,
    count(*) FILTER (WHERE operation IN ('file_read','file_write','file_edit')) AS file_tools,
    count(*) FILTER (WHERE call_id LIKE 'chief-%') AS chief_tool
  FROM runtime_calls WHERE started_at >= now() - interval '8 weeks' GROUP BY 1),
notified AS (
  SELECT date_trunc('week', created_at AT TIME ZONE 'Asia/Singapore')::date AS week, count(*) AS n
  FROM events WHERE type='command.notified' AND created_at >= now() - interval '8 weeks' GROUP BY 1),
woken AS (
  SELECT date_trunc('week', created_at AT TIME ZONE 'Asia/Singapore')::date AS week, count(*) AS n
  FROM work_tasks WHERE delivery_context->>'source'='command' AND created_at >= now() - interval '8 weeks' GROUP BY 1),
commands AS (
  SELECT date_trunc('week', scheduled_at AT TIME ZONE 'Asia/Singapore')::date AS week, count(*) AS n
  FROM routine_occurrences WHERE command IS NOT NULL AND scheduled_at >= now() - interval '8 weeks' GROUP BY 1)
SELECT 'machine' AS row, w.week, coalesce(c.shell,0) AS shell, coalesce(c.file_tools,0) AS file_tools,
  coalesce(c.chief_tool,0) AS chief_tool, coalesce(n.n,0) AS chief_notify,
  coalesce(k.n,0) AS chief_wake, coalesce(r.n,0) AS routine_commands
FROM weeks w LEFT JOIN calls c USING (week) LEFT JOIN notified n USING (week)
LEFT JOIN woken k USING (week) LEFT JOIN commands r USING (week) ORDER BY w.week;

-- 8. Messages sent with no message from the owner just before: replies of routines' and
-- other background turns, and routine outputs sent as they are. It includes owner-requested
-- work that finished in the background, and leaves out watch findings, reminders, alerts
-- and chief notify (row 7).
SELECT 'background_sent' AS row, week, sum(sent) AS sent FROM (
  SELECT date_trunc('week', sent_at AT TIME ZONE 'Asia/Singapore')::date AS week, count(*) AS sent
  FROM routine_deliveries WHERE state='sent' AND sent_at >= now() - interval '8 weeks' GROUP BY 1
  UNION ALL
  SELECT date_trunc('week', sent_at AT TIME ZONE 'Asia/Singapore')::date, count(*)
  FROM work_deliveries WHERE state='sent' AND sent_at >= now() - interval '8 weeks' GROUP BY 1) d
GROUP BY week ORDER BY week;
