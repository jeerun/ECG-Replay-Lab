-- trace_processor_shell query --format csv -f tools/qnx_cache.sql run.trace.json
-- Batch and request numbers are one-based. Source rows are zero-based.
WITH events AS (
  SELECT name, ts, dur, extract_arg(arg_set_id,'args.key') AS policy,
         extract_arg(arg_set_id,'args.batch') AS batch,
         extract_arg(arg_set_id,'args.request') AS request,
         extract_arg(arg_set_id,'args.writer') AS writer,
         extract_arg(arg_set_id,'args.source_pid') AS source_pid,
         extract_arg(arg_set_id,'args.row') AS sample_index,
         extract_arg(arg_set_id,'args.verified') AS correct,
         extract_arg(arg_set_id,'args.total_ns') AS total_ns,
         extract_arg(arg_set_id,'args.work_ns') AS work_ns
  FROM slice WHERE category = 'qnx.cache'
),
pairs AS (
  SELECT policy,batch,request,max(writer) AS writer,max(source_pid) AS source_pid,
         max(sample_index) AS sample_index,max(correct) AS correct,
         max(CASE WHEN name='MsgSend' THEN ts END) AS sent,
         max(CASE WHEN name!='MsgSend' THEN ts END) AS received,
         max(CASE WHEN name!='MsgSend' THEN ts+dur END) AS replied,
         max(CASE WHEN name='MsgSend' THEN ts+dur END) AS returned,
         max(total_ns) AS total,max(work_ns) AS work,
         max(CASE WHEN name!='MsgSend' THEN name END) AS operation
  FROM events GROUP BY policy,batch,request
  HAVING count(*)=2 AND sum(name='MsgSend')=1 AND sum(name IN ('Replace','Reuse'))=1
)
SELECT policy,batch,request,writer,source_pid,sample_index,operation,
       received-sent AS deliver_ns,replied-received AS service_ns,
       returned-replied AS resume_ns,returned-sent AS total_ns,
       CASE correct WHEN 1 THEN 'PASS' WHEN 0 THEN 'FAIL' END AS binding
FROM pairs
WHERE policy IN ('text','time','identity') AND batch>=1 AND request>=1
  AND writer BETWEEN 1 AND request AND source_pid>0 AND sample_index>=0 AND correct IN (0,1)
  AND sent<=received AND received<=replied AND replied<=returned AND sent<returned
  AND total=returned-sent AND work=replied-received
  AND operation=CASE WHEN request=writer THEN 'Replace' ELSE 'Reuse' END
ORDER BY sent;
