-- Perfetto Trace Processor query for one ECG Replay Lab recovery trace.
-- Keep missing observations visible, including a completely absent scenario.
WITH expected(scenario, failure, marker) AS (
  VALUES ('exit', 'ESRCH', 'Exit marker'),
         ('timeout', 'ETIMEDOUT', 'Late MsgReply · ESRCH')
),
events AS (
  SELECT ts, dur, name,
         extract_arg(arg_set_id, 'args.scenario') AS scenario,
         extract_arg(arg_set_id, 'args.sequence') AS request_no,
         extract_arg(arg_set_id, 'args.worker_pid') AS worker_pid,
         extract_arg(arg_set_id, 'args.model_ms') AS model_ms,
         extract_arg(arg_set_id, 'args.result') AS result,
         extract_arg(arg_set_id, 'args.pressure_mmhg') AS pressure
  FROM slice
  WHERE category = 'qnx.ipc'
),
calls AS (
  SELECT *, count(*) OVER (PARTITION BY scenario, request_no) AS copies,
         row_number() OVER (PARTITION BY scenario, request_no ORDER BY ts) AS instance
  FROM events
  WHERE name GLOB '* / MsgSend · *'
),
markers AS (
  SELECT e.*, count(*) OVER (PARTITION BY scenario) AS copies,
         row_number() OVER (PARTITION BY scenario ORDER BY ts) AS instance
  FROM events AS e
  WHERE request_no = 2 AND name IN (SELECT marker FROM expected)
)
SELECT x.scenario, f.result AS caller_error, f.model_ms,
       f.worker_pid AS first_pid, r.worker_pid AS retry_pid,
       f.dur AS blocked_ns,
       r.ts + r.dur - (f.ts + f.dur) AS recovery_ns,
       CASE WHEN x.scenario = 'timeout'
            THEN m.ts - (f.ts + f.dur) END AS late_reply_ns,
       CASE WHEN f.copies = 1 AND r.copies = 1 AND m.copies = 1
              AND f.result = x.failure AND f.model_ms = 404
              AND r.result = 'OK' AND r.model_ms = f.model_ms
              AND f.pressure = 'no reply' AND r.pressure = 130.511639
              AND f.dur > 0 AND r.dur > 0 AND f.ts + f.dur <= r.ts
              AND m.name = x.marker AND m.worker_pid = f.worker_pid
              AND m.ts BETWEEN f.ts AND r.ts
              AND ((x.scenario = 'exit' AND f.worker_pid <> r.worker_pid
                    AND m.ts <= f.ts + f.dur)
                OR (x.scenario = 'timeout' AND f.worker_pid = r.worker_pid
                    AND f.dur >= 40000000 AND m.ts >= f.ts + f.dur))
            THEN 'PASS' ELSE 'CHECK' END AS recovery
FROM expected AS x
LEFT JOIN calls AS f ON f.scenario = x.scenario AND f.request_no = 2 AND f.instance = 1
LEFT JOIN calls AS r ON r.scenario = x.scenario AND r.request_no = 3 AND r.instance = 1
LEFT JOIN markers AS m ON m.scenario = x.scenario AND m.instance = 1
ORDER BY x.scenario;
