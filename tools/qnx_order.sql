-- trace_processor_shell query --format csv -f tools/qnx_order.sql order.trace.json
-- Use a single capture per import. Each sample has one client MsgSend
-- and one server slice from release through receipt of its echo. The
-- server records the part of MsgSend spent holding the request.
WITH spans AS (
  SELECT s.name AS phase, p.pid AS pid, s.ts AS lo, s.ts+s.dur AS hi,
         extract_arg(s.arg_set_id, 'args.trial') AS trial,
         extract_arg(s.arg_set_id, 'args.step') AS step,
         extract_arg(s.arg_set_id, 'args.accepted') AS receive_step,
         extract_arg(s.arg_set_id, 'args.client') AS client_pid,
         extract_arg(s.arg_set_id, 'args.server') AS server_pid,
         extract_arg(s.arg_set_id, 'args.channel') AS channel,
         extract_arg(s.arg_set_id, 'args.slot') AS slot,
         extract_arg(s.arg_set_id, 'args.signal') AS signal,
         extract_arg(s.arg_set_id, 'args.revision') AS revision,
         extract_arg(s.arg_set_id, 'args.rcvid') AS rcvid,
         extract_arg(s.arg_set_id, 'args.echo_rcvid') AS echo_rcvid,
         extract_arg(s.arg_set_id, 'args.hold_ns') AS hold_ns,
         extract_arg(s.arg_set_id, 'args.total_ns') AS total_ns,
         extract_arg(s.arg_set_id, 'args.echo_ns') AS echo_ns
    FROM slice s
    JOIN thread_track tt ON s.track_id=tt.id
    JOIN thread t ON t.utid=tt.utid
    JOIN process p ON p.upid=t.upid
   WHERE s.category='qnx.order'
),
pairs AS (
  SELECT *, count(*) OVER (PARTITION BY trial,step) AS pair_size FROM spans
),
replies AS (
  SELECT trial, step, receive_step, client_pid, server_pid, channel, slot, signal, revision,
         rcvid, echo_rcvid, hold_ns, total_ns, echo_ns,
         max(CASE WHEN phase='MsgSend' THEN lo END) AS sent,
         max(CASE WHEN phase='MsgSend' THEN hi END) AS returned,
         max(CASE WHEN phase='Release to echo' THEN lo END) AS released,
         max(CASE WHEN phase='Release to echo' THEN hi END) AS observed
    FROM pairs
   WHERE pair_size=2 AND trial BETWEEN 1 AND 720 AND step BETWEEN 1 AND 6
     AND receive_step BETWEEN 1 AND 6 AND client_pid<>server_pid AND channel>=0
     AND slot BETWEEN 0 AND 5 AND signal IS NOT NULL
     AND revision=CASE WHEN slot<3 THEN 'A' ELSE 'B' END
     AND rcvid IS NOT NULL AND echo_rcvid IS NOT NULL
   GROUP BY trial, step, receive_step, client_pid, server_pid, channel, slot, signal,
            revision, rcvid, echo_rcvid, hold_ns, total_ns, echo_ns
  HAVING count(*)=2 AND sum(phase='MsgSend' AND pid=client_pid)=1
     AND sum(phase='Release to echo' AND pid=server_pid)=1
)
SELECT trial, step, receive_step, signal, revision, client_pid, server_pid, channel,
       rcvid, echo_rcvid, released-hold_ns-sent AS deliver_ns, hold_ns,
       returned-released AS resume_ns, echo_ns, total_ns
  FROM replies
 WHERE sent<=released-hold_ns AND hold_ns>=0 AND released<=returned AND returned<=observed
   AND total_ns=returned-sent AND total_ns>0 AND observed-returned=echo_ns
 ORDER BY trial, step;
