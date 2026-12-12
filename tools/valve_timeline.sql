-- One row per uninterrupted valve disagreement in the adjacent paint cost replay.
-- Times are on the synthetic beat clock. Job lines point into the selected QNX worker receipts.
SELECT
  EXTRACT_ARG(arg_set_id, 'args.interval_index') AS interval_index,
  ts AS start_ns,
  ts + dur AS end_ns,
  dur AS duration_ns,
  SUM(dur) OVER () AS total_disagreement_ns,
  EXTRACT_ARG(arg_set_id, 'args.policy') AS policy,
  EXTRACT_ARG(arg_set_id, 'args.beat') AS beat,
  EXTRACT_ARG(arg_set_id, 'args.load_pct') AS load_pct,
  EXTRACT_ARG(arg_set_id, 'args.left_cost_us') AS left_cost_us,
  EXTRACT_ARG(arg_set_id, 'args.right_cost_us') AS right_cost_us,
  EXTRACT_ARG(arg_set_id, 'args.left_slot') AS left_tag,
  EXTRACT_ARG(arg_set_id, 'args.right_slot') AS right_tag,
  EXTRACT_ARG(arg_set_id, 'args.left_open') AS left_valve_open,
  EXTRACT_ARG(arg_set_id, 'args.right_open') AS right_valve_open,
  EXTRACT_ARG(arg_set_id, 'args.left_line') AS left_stdout_line,
  EXTRACT_ARG(arg_set_id, 'args.left_job_row') AS left_job_row,
  EXTRACT_ARG(arg_set_id, 'args.left_proof_sha256') AS left_proof_sha256,
  EXTRACT_ARG(arg_set_id, 'args.right_line') AS right_stdout_line,
  EXTRACT_ARG(arg_set_id, 'args.right_job_row') AS right_job_row,
  EXTRACT_ARG(arg_set_id, 'args.right_proof_sha256') AS right_proof_sha256
FROM slice
WHERE category = 'valve.disagreement'
ORDER BY ts;
