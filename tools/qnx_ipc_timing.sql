-- A Perfetto Trace Processor query for the trace exported by the QNX timing view.
-- ts and dur come from Perfetto's decoded slices. Receipt coordinates retain
-- the original decimal strings from the guest's monotonic clock.
SELECT
  EXTRACT_ARG(arg_set_id, 'args.arm') AS arm,
  name AS phase,
  EXTRACT_ARG(arg_set_id, 'args.caller_pid') AS caller_pid,
  EXTRACT_ARG(arg_set_id, 'args.worker_pid') AS worker_pid,
  ts AS offset_ns,
  dur AS duration_ns,
  EXTRACT_ARG(arg_set_id, 'args.origin_ns') AS origin_ns,
  EXTRACT_ARG(arg_set_id, 'args.start_ns') AS start_ns,
  EXTRACT_ARG(arg_set_id, 'args.end_ns') AS end_ns
FROM slice
WHERE category = 'qnx.ipc'
ORDER BY ts, arm, id;
