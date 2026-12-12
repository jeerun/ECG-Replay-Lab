-- For a single run exported from Priority lab or tools/check_priority.mjs.
-- Compare elapsed intervals. A background interval may itself include a wait.
-- CHECK denotes missing, duplicated or inconsistent evidence. MISS denotes
-- a complete call that exceeded the chosen software budget.
WITH expected(cell, load_kind, policy, effective, parts) AS (
  VALUES (0, 'idle', 'fixed', 12, 2), (1, 'idle', 'inherit', 20, 2),
         (2, 'busy', 'fixed', 12, 3), (3, 'busy', 'inherit', 20, 3)
),
events AS (
  SELECT ts, dur, name,
         extract_arg(arg_set_id, 'args.cell') AS cell,
         extract_arg(arg_set_id, 'args.load') AS load_kind,
         extract_arg(arg_set_id, 'args.policy') AS policy,
         extract_arg(arg_set_id, 'args.base_priority') AS base,
         extract_arg(arg_set_id, 'args.sender_priority') AS sender,
         extract_arg(arg_set_id, 'args.server_priority') AS effective,
         extract_arg(arg_set_id, 'args.budget_ns') AS budget_ns,
         extract_arg(arg_set_id, 'args.peer_cpu_ns') AS peer_cpu_ns,
         extract_arg(arg_set_id, 'args.cpu') AS cpu,
         extract_arg(arg_set_id, 'args.model_ms') AS model_ms,
         extract_arg(arg_set_id, 'args.pressure_mmhg') AS pressure
  FROM slice WHERE category = 'qnx.priority'
),
cells AS (
  SELECT x.cell, x.load_kind, x.policy, x.effective, x.parts,
         count(e.name) AS pieces,
         sum(CASE WHEN e.load_kind = x.load_kind AND e.policy = x.policy
               AND e.effective = x.effective AND e.sender = 20 AND e.base = 12
               AND e.cpu = 0 AND e.model_ms = 404 AND e.pressure = 130.511639
               AND e.dur >= 0 AND e.budget_ns BETWEEN 1000 AND 20000000
               AND e.budget_ns % 1000 = 0
               AND ((x.parts = 2 AND e.peer_cpu_ns = 0)
                 OR (x.parts = 3 AND e.peer_cpu_ns BETWEEN 8000000 AND 499999999))
             THEN 1 ELSE 0 END) AS valid,
         min(e.budget_ns) AS budget_ns, max(e.budget_ns) AS max_budget,
         min(e.peer_cpu_ns) AS peer_cpu_ns, max(e.peer_cpu_ns) AS max_cpu,
         max(CASE WHEN e.name = 'MsgSend / ' || x.load_kind || ' / ' || x.policy THEN e.ts END) AS sent,
         max(CASE WHEN e.name = 'MsgSend / ' || x.load_kind || ' / ' || x.policy THEN e.dur END) AS elapsed_ns,
         max(CASE WHEN e.name = 'Prepare reply' THEN e.ts END) AS received,
         max(CASE WHEN e.name = 'Prepare reply' THEN e.ts + e.dur END) AS replying,
         max(CASE WHEN e.name = 'Competing work' THEN e.ts END) AS started,
         max(CASE WHEN e.name = 'Competing work' THEN e.ts + e.dur END) AS finished
  FROM expected AS x LEFT JOIN events AS e ON e.cell = x.cell
  GROUP BY x.cell, x.load_kind, x.policy, x.effective, x.parts
)
SELECT load_kind AS workload, policy, effective AS server_priority,
       received - sent AS wait_ns,
       CASE WHEN parts = 2 THEN 0
            ELSE max(0, min(received, finished) - max(sent, started)) END AS overlap_ns,
       peer_cpu_ns, elapsed_ns, budget_ns,
       CASE WHEN pieces = parts AND valid = parts AND budget_ns = max_budget
              AND peer_cpu_ns = max_cpu AND elapsed_ns > 0
              AND sent <= received AND replying <= sent + elapsed_ns
              AND (parts = 2 OR (finished > started AND finished - started + 1000000 >= peer_cpu_ns))
            THEN CASE WHEN elapsed_ns <= budget_ns THEN 'PASS' ELSE 'MISS' END
            ELSE 'CHECK' END AS verdict
FROM cells ORDER BY cell;
