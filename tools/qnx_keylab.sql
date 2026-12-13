-- trace_processor_shell query --format csv -f tools/qnx_keylab.sql keylab.trace.json
-- One row per synchronous request. All four stamps are guest monotonic time.
-- The controller and both workers use distinct process tracks.
WITH spans AS (
  SELECT s.name AS phase, p.pid AS pid, s.ts AS lo, s.ts+s.dur AS hi,
         extract_arg(s.arg_set_id, 'args.call') AS request,
         extract_arg(s.arg_set_id, 'args.channel') AS channel,
         extract_arg(s.arg_set_id, 'args.signal') AS signal,
         extract_arg(s.arg_set_id, 'args.row') AS sample_index,
         extract_arg(s.arg_set_id, 'args.producer') AS worker_pid,
         extract_arg(s.arg_set_id, 'args.source_pid') AS source_pid,
         extract_arg(s.arg_set_id, 'args.round_trip_ns') AS total,
         extract_arg(s.arg_set_id, 'args.service_ns') AS service
    FROM slice s
    JOIN thread_track tt ON s.track_id=tt.id
    JOIN thread t ON t.utid=tt.utid
    JOIN process p ON p.upid=t.upid
   WHERE s.category='qnx.keylab'
),
calls AS (
  SELECT request, signal, sample_index, source_pid, worker_pid, channel, total, service,
         max(CASE WHEN phase='MsgSend' THEN pid END) AS controller,
         max(CASE WHEN phase='MsgSend' THEN lo END) AS sent,
         max(CASE WHEN phase='Replay' THEN lo END) AS received,
         max(CASE WHEN phase='Replay' THEN hi END) AS replying,
         max(CASE WHEN phase='MsgSend' THEN hi END) AS returned
    FROM spans
   GROUP BY request
  HAVING count(*)=2 AND sum(phase='MsgSend' AND pid<>worker_pid)=1
     AND sum(phase='Replay' AND pid=worker_pid)=1
     AND count(DISTINCT signal)=1 AND count(DISTINCT sample_index)=1
     AND count(DISTINCT source_pid)=1 AND count(DISTINCT worker_pid)=1
     AND count(DISTINCT channel)=1 AND count(DISTINCT total)=1 AND count(DISTINCT service)=1
     AND count(signal)=2 AND count(sample_index)=2 AND count(source_pid)=2
     AND count(worker_pid)=2 AND count(channel)=2 AND count(total)=2 AND count(service)=2
)
SELECT request, controller, worker_pid, channel, signal, sample_index, source_pid,
       received-sent AS deliver_ns, replying-received AS service_ns,
       returned-replying AS resume_ns, returned-sent AS total_ns
  FROM calls
 WHERE sent<=received AND replying<=returned AND returned-sent=total AND replying-received=service
 ORDER BY request;
