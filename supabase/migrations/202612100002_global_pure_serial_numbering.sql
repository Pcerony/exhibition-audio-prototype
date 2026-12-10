-- Run as one migration transaction. The legacy counters stay intact but unused.
create sequence public.memory_serial_sequence minvalue 1;

create function public.next_memory_serial() returns text
language plpgsql security definer set search_path = '' as $$
declare n bigint; v text;
begin
 loop
  n:=nextval('public.memory_serial_sequence');
  v:=lpad(n::text,greatest(3,length(n::text)),'0');
  exit when not exists(select 1 from public.label_history where label=lower(v))
   and not exists(select 1 from public.tags where serial_number=v or lower(btrim(label))=lower(v));
 end loop;
 return v;
end $$;

create or replace function public.allocate_memory_label(p_code text,p_date date) returns text
language plpgsql security definer set search_path = '' as $$
begin
 if p_code is null then raise exception 'CATEGORY_REQUIRED';end if;
 if not exists(select 1 from public.memory_topics where code=p_code) then raise exception 'CATEGORY_INVALID';end if;
 if p_date is null then raise exception 'REQUEST_INVALID';end if;
 return public.next_memory_serial();
end $$;

create or replace function public.claim_recording_classified(p_upload_id uuid,p_claim_token text,p_nickname text,p_duration_seconds integer,p_actual_size_bytes bigint,p_actual_mime_type text,p_location jsonb,p_category_code text)
returns table(claim_status text,recording_id uuid,recording_created_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare r record;v_date date;v_label text;v_tag uuid;begin
 if p_category_code is null or p_category_code='' then raise exception 'CATEGORY_REQUIRED';end if;
 if not exists(select 1 from public.memory_topics where code=p_category_code) then raise exception 'CATEGORY_INVALID';end if;
 -- Existing claim locks tag first; the lock remains held until classification commits.
 select * into r from public.claim_recording_with_location(p_upload_id,p_claim_token,p_nickname,p_duration_seconds,p_actual_size_bytes,p_actual_mime_type,p_location);
 if r.claim_status='claimed' then
  r.recording_created_at:=clock_timestamp();
  update public.recordings set created_at=r.recording_created_at where id=r.recording_id;
  v_date:=(r.recording_created_at at time zone 'Asia/Tokyo')::date;
  v_label:=public.next_memory_serial();
  select tag_id into v_tag from public.recordings where id=r.recording_id;
  insert into public.label_history(label,tag_id) values(lower(v_label),v_tag);
  update public.tags set label=v_label,serial_number=v_label,batch=v_date::text,batch_date=v_date,category_id=null,
   topic_id=(select id from public.memory_topics where code=p_category_code) where id=v_tag;
 end if;
 return query select r.claim_status::text,r.recording_id::uuid,r.recording_created_at::timestamptz;
end $$;

create or replace function public.admin_action_v3(p_operator uuid,p_body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare a text:=p_body->>'action';result jsonb;req public.management_requests%rowtype;t public.tags%rowtype;c public.memory_topics%rowtype;
 j public.provisioning_jobs%rowtype;ids uuid[];row jsonb;v_op text:=p_body->>'operation';v_kind text;v_label text;
 v_count integer;off integer;lim integer;v_sort text:=coalesce(p_body->>'sort','recorded_desc');
begin
 if not exists(select 1 from public.operator_profiles where user_id=p_operator and role in ('operator','admin')) then raise exception 'OPERATOR_REQUIRED';end if;
 if a in ('createCategory','renameCategory') then raise exception 'CATEGORIES_FIXED';end if;
 if a in ('createCards','jobs','leaseJob','nextJob','provision','createBatch') and (p_body->>'protocolVersion') is distinct from '3' then raise exception 'CLIENT_UPGRADE_REQUIRED';end if;
 if a='createBatch' then raise exception 'CLIENT_UPGRADE_REQUIRED';end if;
 if a in ('createCards','bulkApply') then
  if p_body->>'requestKey' is null then raise exception 'REQUEST_INVALID';end if;
  insert into public.management_requests values((p_body->>'requestKey')::uuid,p_operator,p_body,null) on conflict do nothing;
  select * into req from public.management_requests where request_key=(p_body->>'requestKey')::uuid for update;
  if req.operator_id<>p_operator or req.body<>p_body then raise exception 'REQUEST_KEY_CONFLICT';end if;
  if req.response is not null then return req.response;end if;
 end if;
 if a='categories' then
  select jsonb_build_object('categories',jsonb_agg(jsonb_build_object('id',id,'name',name,'code',code,'nextNumber',1) order by code)) into result from public.memory_topics;
 elsif a='createCards' then
  if p_body ? 'categoryId' or jsonb_typeof(p_body->'count') is distinct from 'number' or (p_body->>'count') !~ '^[0-9]+$' then raise exception 'REQUEST_INVALID';end if;
  v_count:=(p_body->>'count')::integer;if v_count not between 1 and 500 then raise exception 'REQUEST_INVALID';end if;
  ids:='{}';for i in 1..v_count loop
   v_label:=public.next_inventory_label();insert into public.tags(label,batch,inventory_label) values(v_label,'',v_label) returning * into t;
   insert into public.label_history(label,tag_id) values(lower(v_label),t.id);
   insert into public.provisioning_jobs(tag_id,visitor_url) values(t.id,'https://voice.heisei.space/#/t/'||t.public_token);
   insert into public.audit_log(operator_id,action,tag_id) values(p_operator,'create',t.id);ids:=array_append(ids,t.id);
  end loop;
  select jsonb_build_object('tags',jsonb_agg(public.tag_dto(x) order by u.n)) into result from unnest(ids) with ordinality u(id,n) join public.tags x on x.id=u.id;
 elsif a='list' then
  off:=coalesce((p_body->>'offset')::integer,0);lim:=coalesce((p_body->>'limit')::integer,50);
  if off<0 or lim not between 1 and 100 or length(coalesce(p_body->>'search',''))>120 or v_sort not in ('recorded_desc','recorded_asc','number')
   or (nullif(p_body->>'status','') is not null and p_body->>'status' not in ('unbound','bound','disabled'))
   or (p_body ? 'uncategorized' and jsonb_typeof(p_body->'uncategorized')<>'boolean') then raise exception 'REQUEST_INVALID';end if;
  if nullif(p_body->>'categoryId','') is not null and not exists(select 1 from public.memory_topics where id=(p_body->>'categoryId')::uuid) then raise exception 'CATEGORY_NOT_FOUND';end if;
  if nullif(p_body->>'batchDate','') is not null and ((p_body->>'batchDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (p_body->>'batchDate')::date::text<>p_body->>'batchDate') then raise exception 'REQUEST_INVALID';end if;
  with selected as(select x.*,r.created_at recorded_at from public.tags x left join public.recordings r on r.tag_id=x.id left join public.memory_topics topic on topic.id=x.topic_id
   where x.deleted_at is null
   and (nullif(p_body->>'categoryId','') is null or x.topic_id=(p_body->>'categoryId')::uuid)
   and (not coalesce((p_body->>'uncategorized')::boolean,false) or x.topic_id is null)
   and (nullif(p_body->>'batchDate','') is null or x.batch_date=(p_body->>'batchDate')::date)
   and (nullif(p_body->>'status','') is null or x.status::text=p_body->>'status')
   and (strpos(lower(x.label||' '||x.inventory_label||' '||x.batch||' '||coalesce(topic.name,'')||' '||coalesce(r.nickname,'')),lower(coalesce(p_body->>'search','')))>0
    or exists(select 1 from public.label_history h where h.tag_id=x.id and strpos(h.label,lower(coalesce(p_body->>'search','')))>0)))
  select jsonb_build_object('total',(select count(*) from selected),'tags',coalesce((select jsonb_agg(public.tag_dto(x) order by n) from
   (select id,row_number() over(order by case when v_sort='recorded_desc' then recorded_at end desc nulls last,case when v_sort='recorded_asc' then recorded_at end asc nulls last,
    case when v_sort='number' then case when serial_number is not null then 0 else 1 end end,
   case when v_sort='number' and serial_number ~ '^[0-9]+$' then serial_number::numeric end asc nulls last,
   case when v_sort='number' then substring(serial_number from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then serial_number end asc,
   case when v_sort='number' then substring(inventory_label from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then inventory_label end asc,id) n
    from selected order by n offset off limit lim) q join public.tags x using(id)),'[]')) into result;
 elsif a in ('bulkPreview','bulkApply') then
  if v_op is null or v_op not in ('move','delete','reset') then raise exception 'REQUEST_INVALID';end if;
  if a='bulkPreview' then
   if jsonb_typeof(p_body->'tagIds') is distinct from 'array' or jsonb_array_length(p_body->'tagIds') not between 1 and 500 then raise exception 'REQUEST_INVALID';end if;
   select array_agg(distinct value::uuid) into ids from jsonb_array_elements_text(p_body->'tagIds');
  else
   if jsonb_typeof(p_body->'cards') is distinct from 'array' or jsonb_array_length(p_body->'cards') not between 1 and 500 or p_body->>'kind' is null or p_body->>'kind' not in ('empty','recorded') then raise exception 'REQUEST_INVALID';end if;
   select array_agg(distinct (value->>'id')::uuid) into ids from jsonb_array_elements(p_body->'cards');
   if cardinality(ids)<>jsonb_array_length(p_body->'cards') then raise exception 'REQUEST_INVALID';end if;
  end if;
  perform pg_advisory_xact_lock(701015);
  perform 1 from public.tags where id=any(ids) order by id for update;
  if (select count(*) from public.tags where id=any(ids) and deleted_at is null)<>cardinality(ids) then raise exception 'TAG_NOT_FOUND';end if;
  if v_op='move' then
   select * into c from public.memory_topics where id=(p_body->>'targetCategoryId')::uuid;if not found then raise exception 'CATEGORY_NOT_FOUND';end if;
   if exists(select 1 from public.tags x where x.id=any(ids) and not exists(select 1 from public.recordings r where r.tag_id=x.id)) then raise exception 'CATEGORY_UNASSIGNED';end if;
  end if;
  if a='bulkPreview' then
   select jsonb_build_object('groups',coalesce(jsonb_agg(g),'[]')) into result from
    (select jsonb_build_object('kind',kind,'cards',jsonb_agg(jsonb_build_object('id',id,'version',version,'label',label) order by id),'recordingCount',sum(case when kind='recorded' then 1 else 0 end)) g
     from(select x.id,x.version,x.label,case when exists(select 1 from public.recordings r where r.tag_id=x.id) then 'recorded' else 'empty' end kind from public.tags x where id=any(ids)) q group by kind) z;
  else
   for row in select value from jsonb_array_elements(p_body->'cards') loop
    select * into t from public.tags where id=(row->>'id')::uuid;
    if (row->>'version')::bigint is distinct from t.version then raise exception 'VERSION_CONFLICT';end if;
    v_kind:=case when exists(select 1 from public.recordings where tag_id=t.id) then 'recorded' else 'empty' end;
    if v_kind is distinct from p_body->>'kind' then raise exception 'GROUP_CONFLICT';end if;
   end loop;
   for t in select * from public.tags where id=any(ids) order by id loop
    if v_op='move' then
     if t.topic_id is distinct from c.id then
      update public.tags set topic_id=c.id,category_id=null where id=t.id;
      insert into public.audit_log(operator_id,action,tag_id,details) values(p_operator,'move',t.id,jsonb_build_object('fromLabel',t.label,'toLabel',t.label,'fromCategoryId',t.topic_id,'toCategoryId',c.id));
     end if;
    else
     perform public.admin_action_legacy(p_operator,jsonb_build_object('action','reset','tagId',t.id));
     update public.tags set label=inventory_label,batch='',topic_id=null,category_id=null,batch_date=null,serial_number=null,
      deleted_at=case when v_op='delete' then now() else deleted_at end,status=case when v_op='delete' then 'disabled'::public.tag_status else status end where id=t.id;
     insert into public.audit_log(operator_id,action,tag_id) values(p_operator,v_op,t.id);
     update public.provisioning_jobs set lease_token=null,lease_expires_at=null where tag_id=t.id;
    end if;
   end loop;result:='{"ok":true}';
  end if;
 elsif a='jobs' then
  off:=coalesce((p_body->>'offset')::integer,0);lim:=coalesce((p_body->>'limit')::integer,500);
  if off<0 or lim not between 1 and 500 or (nullif(p_body->>'status','') is not null and p_body->>'status' not in ('pending','verified','failed')) then raise exception 'REQUEST_INVALID';end if;
  with selected as(select x.* from public.provisioning_jobs x join public.tags tag on tag.id=x.tag_id where tag.deleted_at is null and (nullif(p_body->>'status','') is null or x.status=p_body->>'status'))
  select jsonb_build_object('total',(select count(*) from selected),'jobs',coalesce((select jsonb_agg(public.job_dto(q) order by q.id) from(select * from selected order by id offset off limit lim) q),'[]')) into result;
 elsif a in ('leaseJob','nextJob','releaseJob','provision') then
  if a in ('leaseJob','nextJob') and length(coalesce(p_body->>'deviceId','')) not between 1 and 120 then raise exception 'REQUEST_INVALID';end if;
  if a in ('leaseJob','nextJob') then perform pg_advisory_xact_lock(hashtextextended('lease:'||p_operator::text||':'||(p_body->>'deviceId'),0));end if;
  if a='nextJob' then
   select x.* into t from public.tags x join public.provisioning_jobs z on z.tag_id=x.id where x.deleted_at is null and x.status='unbound' and z.status='pending' and z.lease_auto and z.lease_operator=p_operator and z.lease_device=p_body->>'deviceId' and z.lease_expires_at>now() and z.lease_tag_version=x.version and not exists(select 1 from public.recordings r where r.tag_id=x.id) order by x.id for update of x skip locked limit 1;
   if found then select * into j from public.provisioning_jobs where tag_id=t.id for update;return jsonb_build_object('job',public.job_dto(j),'leaseToken',j.lease_token,'expiresAt',j.lease_expires_at);end if;
   select x.* into t from public.tags x join public.provisioning_jobs z on z.tag_id=x.id where x.deleted_at is null and x.status='unbound' and z.status='pending' and not exists(select 1 from public.recordings r where r.tag_id=x.id) and (z.lease_expires_at is null or z.lease_expires_at<=now()) order by length(x.inventory_label),x.inventory_label,x.id for update of x skip locked limit 1;
   if not found then return '{"job":null}';end if;
  else
   select x.* into t from public.tags x join public.provisioning_jobs z on z.tag_id=x.id where z.id=(p_body->>'jobId')::uuid for update of x;
   if not found then raise exception 'JOB_NOT_FOUND';end if;
  end if;
  select * into j from public.provisioning_jobs where tag_id=t.id for update;
  if t.deleted_at is not null or t.status='disabled' then raise exception 'JOB_INELIGIBLE';end if;
  if a in ('leaseJob','nextJob') then
   if a='leaseJob' and j.lease_expires_at>now() and j.lease_operator=p_operator and j.lease_device=p_body->>'deviceId' and j.lease_tag_version=t.version then return jsonb_build_object('job',public.job_dto(j),'leaseToken',j.lease_token,'expiresAt',j.lease_expires_at);end if;
   if j.lease_expires_at>now() then raise exception 'LEASE_CONFLICT';end if;
   update public.provisioning_jobs set lease_token=gen_random_uuid(),lease_operator=p_operator,lease_device=p_body->>'deviceId',lease_expires_at=now()+interval '10 minutes',lease_tag_version=t.version,lease_auto=(a='nextJob'),last_report=null where id=j.id returning * into j;
   result:=jsonb_build_object('job',public.job_dto(j),'leaseToken',j.lease_token,'expiresAt',j.lease_expires_at);
  else
   if j.lease_token is null or j.lease_token::text is distinct from p_body->>'leaseToken' or j.lease_operator<>p_operator then raise exception 'LEASE_CONFLICT';end if;
   if a='provision' and j.last_report=p_body and j.lease_tag_version=t.version then return '{"ok":true}';end if;
   if a='provision' and j.status='verified' and j.last_report is not null then raise exception 'JOB_CONFLICT';end if;
   if j.lease_expires_at<=now() then raise exception 'LEASE_EXPIRED';end if;
   if a='releaseJob' then update public.provisioning_jobs set lease_token=null,lease_expires_at=null where id=j.id;
   else
    if j.lease_tag_version<>t.version or (p_body->>'version')::integer is distinct from j.version or p_body->>'visitorUrl' is distinct from j.visitor_url then raise exception 'JOB_CONFLICT';end if;
    if j.lease_auto and (t.status<>'unbound' or j.status<>'pending' or exists(select 1 from public.recordings where tag_id=t.id)) then raise exception 'JOB_INELIGIBLE';end if;
    if p_body->>'status' is null or p_body->>'status' not in ('verified','failed') or length(coalesce(p_body->>'errorCode',''))>80 then raise exception 'REQUEST_INVALID';end if;
    update public.provisioning_jobs set status=p_body->>'status',error_code=case when p_body->>'status'='failed' then coalesce(p_body->>'errorCode','WRITE_FAILED') end,updated_at=now(),last_report=p_body where id=j.id;
    insert into public.audit_log(operator_id,action,tag_id) values(p_operator,'provision',t.id);
   end if;result:='{"ok":true}';
  end if;
 else
  result:=public.admin_action_v2(p_operator,p_body);
  if a='reset' then
   update public.tags set label=inventory_label,batch='',topic_id=null,category_id=null,batch_date=null,serial_number=null where id=(p_body->>'tagId')::uuid;
   update public.provisioning_jobs set lease_token=null,lease_expires_at=null where tag_id=(p_body->>'tagId')::uuid;
  end if;
 end if;
 if a in ('createCards','bulkApply') then update public.management_requests set response=result where request_key=req.request_key;end if;
 return result;
end $$;

revoke all on function public.admin_action_v3(uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.admin_list(p_operator uuid,p_body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_search text:=coalesce(p_body->>'search','');
 v_status text:=nullif(p_body->>'status','');
 v_batch_date text:=nullif(p_body->>'batchDate','');
 v_category_id uuid;
 v_uncategorized boolean:=false;
 v_sort text:=coalesce(p_body->>'sort','recorded_desc');
 v_offset integer:=coalesce((p_body->>'offset')::integer,0);
 v_limit integer:=coalesce((p_body->>'limit')::integer,50);
 v_transcription_state text:=nullif(p_body->>'transcriptionState','');
 v_piece_code text:=nullif(p_body->>'pieceCode','');
 result jsonb;
begin
 if not exists(select 1 from public.operator_profiles where user_id=p_operator and role in ('operator','admin')) then raise exception 'OPERATOR_REQUIRED';end if;
 if v_offset<0 or v_limit not between 1 and 100 or length(v_search)>120
  or v_sort not in ('recorded_desc','recorded_asc','number')
  or (v_status is not null and v_status not in ('unbound','bound','disabled'))
  or (p_body ? 'uncategorized' and jsonb_typeof(p_body->'uncategorized')<>'boolean')
  or (v_transcription_state is not null and v_transcription_state not in ('not_consented','pending','processing','draft','published','failed'))
  or (v_piece_code is not null and not public.valid_map_piece_code(v_piece_code)) then
  raise exception 'REQUEST_INVALID';
 end if;
 if nullif(p_body->>'categoryId','') is not null then
  v_category_id:=(p_body->>'categoryId')::uuid;
  if not exists(select 1 from public.memory_topics where id=v_category_id) then raise exception 'CATEGORY_NOT_FOUND';end if;
 end if;
 if v_batch_date is not null and (v_batch_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v_batch_date::date::text<>v_batch_date) then
  raise exception 'REQUEST_INVALID';
 end if;
 if p_body ? 'uncategorized' then v_uncategorized:=(p_body->>'uncategorized')::boolean;end if;

 with selected as (
  select x.id,x.batch_date,x.topic_id,x.serial_number,x.inventory_label,r.created_at recorded_at
  from public.tags x
  left join public.recordings r on r.tag_id=x.id
  left join public.memory_topics topic on topic.id=x.topic_id
  left join public.recording_transcriptions transcription on transcription.recording_id=r.id
  left join public.recording_piece_assignments assignment on assignment.recording_id=r.id
  where x.deleted_at is null
   and (v_piece_code is null or assignment.piece_code=v_piece_code)
   and (v_category_id is null or x.topic_id=v_category_id)
   and (not v_uncategorized or x.topic_id is null)
   and (v_batch_date is null or x.batch_date=v_batch_date::date)
   and (v_status is null or x.status::text=v_status)
   and (strpos(lower(x.label||' '||x.inventory_label||' '||x.batch||' '||coalesce(topic.name,'')||' '||coalesce(r.nickname,'')),lower(v_search))>0
    or exists(select 1 from public.label_history h where h.tag_id=x.id and strpos(h.label,lower(v_search))>0))
   and (v_transcription_state is null or case v_transcription_state
    when 'not_consented' then r.id is not null and not r.transcription_consent
    when 'pending' then r.id is not null and r.transcription_consent and coalesce(transcription.status,'pending')='pending'
    when 'processing' then r.id is not null and r.transcription_consent and transcription.status='processing'
    when 'draft' then r.id is not null and r.transcription_consent and transcription.status='ready' and not transcription.published
    when 'published' then r.id is not null and r.transcription_consent and transcription.status='ready' and transcription.published
    when 'failed' then r.id is not null and r.transcription_consent and transcription.status='failed'
    else false end)
 ), paged as (
  select id,row_number() over(order by
   case when v_sort='recorded_desc' then recorded_at end desc nulls last,
   case when v_sort='recorded_asc' then recorded_at end asc nulls last,
   case when v_sort='number' then case when serial_number is not null then 0 else 1 end end,
   case when v_sort='number' and serial_number ~ '^[0-9]+$' then serial_number::numeric end asc nulls last,
   case when v_sort='number' then substring(serial_number from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then serial_number end asc,
   case when v_sort='number' then substring(inventory_label from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then inventory_label end asc,
   id) n
  from selected
  order by case when v_sort='recorded_desc' then recorded_at end desc nulls last,
   case when v_sort='recorded_asc' then recorded_at end asc nulls last,
   case when v_sort='number' then case when serial_number is not null then 0 else 1 end end,
   case when v_sort='number' and serial_number ~ '^[0-9]+$' then serial_number::numeric end asc nulls last,
   case when v_sort='number' then substring(serial_number from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then serial_number end asc,
   case when v_sort='number' then substring(inventory_label from '[0-9]+$')::numeric end asc nulls last,
   case when v_sort='number' then inventory_label end asc,
   id
  offset v_offset limit v_limit
 )
 select jsonb_build_object(
  'total',(select count(*) from selected),
  'tags',coalesce((select jsonb_agg(public.tag_dto(tag) order by paged.n) from paged join public.tags tag using(id)),'[]'::jsonb)
 ) into result;
 return result;
end $$;

revoke all on function public.admin_list(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_list(uuid,jsonb) to service_role;

alter function public.admin_action(uuid,jsonb) rename to admin_action_before_pure_serial;
create function public.admin_action(p_operator uuid,p_body jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 off integer; lim integer; q text; s text; d date; ordering text; result jsonb;
begin
 if (p_body->>'action') is distinct from 'qrCards' then
  return public.admin_action_before_pure_serial(p_operator,p_body);
 end if;
 if not exists(select 1 from public.operator_profiles where user_id=p_operator and role in ('operator','admin')) then raise exception 'OPERATOR_REQUIRED';end if;
 off:=coalesce((p_body->>'offset')::integer,0);lim:=coalesce((p_body->>'limit')::integer,50);
 if off<0 or lim not between 1 and 50 then raise exception 'REQUEST_INVALID';end if;
 q:=coalesce(p_body->>'search','');s:=coalesce(p_body->>'status','');ordering:=coalesce(p_body->>'sort','recorded_desc');d:=nullif(p_body->>'batchDate','')::date;
 if length(q)>200 or s not in ('','bound','unbound','disabled') or ordering not in ('recorded_desc','recorded_asc','number') then raise exception 'REQUEST_INVALID';end if;
 with selected as(select x.*,r.created_at as recorded_at from public.tags x left join public.recordings r on r.tag_id=x.id
  where x.entry_channel='qr' and x.deleted_at is null and (s='' or x.status::text=s)
  and (q='' or coalesce(x.serial_number,x.label) ilike '%'||q||'%' or x.inventory_label ilike '%'||q||'%' or x.id::text=q
  or exists(select 1 from public.label_history h where h.tag_id=x.id and h.label ilike '%'||q||'%'))
  and (d is null or (r.created_at at time zone 'Asia/Tokyo')::date=d))
 select jsonb_build_object('total',(select count(*) from selected),'tags',coalesce((select jsonb_agg(z.dto) from(
  select public.tag_dto(tag)||jsonb_build_object('attachment',(select public.qr_attachment_dto(k) from public.qr_card_attachments k where k.tag_id=x.id)) as dto
  from selected x join public.tags tag on tag.id=x.id order by
   case when ordering='recorded_desc' then x.recorded_at end desc nulls last,
   case when ordering='recorded_asc' then x.recorded_at end asc nulls last,
   case when ordering='number' then case when x.serial_number is not null then 0 else 1 end end,
   case when ordering='number' and x.serial_number ~ '^[0-9]+$' then x.serial_number::numeric end asc nulls last,
   case when ordering='number' then substring(x.serial_number from '[0-9]+$')::numeric end asc nulls last,
   case when ordering='number' then substring(x.inventory_label from '[0-9]+$')::numeric end asc nulls last,
   x.created_at desc,x.id
  offset off limit lim) z),'[]')) into result;
 return result;
end $$;

revoke all on function public.admin_action_before_pure_serial(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.admin_action(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_action(uuid,jsonb) to service_role;

do $$
declare v_max bigint;
begin
 perform pg_advisory_xact_lock(701015);
 -- Freeze new stock too, then take existing tag locks before touching dependent rows.
 lock table public.tags in exclusive mode;
 perform 1 from public.tags order by id for update;
 create temp table _renum_targets on commit drop as
 select t.id as tag_id,r.id as recording_id,t.label as old_label,t.serial_number as old_serial_number,
  coalesce(t.batch_date,(r.created_at at time zone 'Asia/Tokyo')::date) as next_batch_date,
  lpad((row_number() over stock_order)::text,greatest(3,length((row_number() over stock_order)::text)),'0') as new_serial,
  row_number() over stock_order as rn
 from public.recordings r join public.tags t on t.id=r.tag_id
 where t.deleted_at is null
 window stock_order as (order by r.created_at asc,t.id asc);

 if exists(select 1 from public.tags t join _renum_targets m
   on lower(btrim(t.label))=lower(m.new_serial) or t.serial_number=m.new_serial
   where not exists(select 1 from _renum_targets target where target.tag_id=t.id)) then
  raise exception 'SERIAL_BACKFILL_TAG_CONFLICT';
 end if;
 -- Old labels not yet in history will also be reserved by this transaction.
 if exists(select 1 from _renum_targets m join (
   select label,tag_id from public.label_history
   union all select lower(btrim(old_label)),tag_id from _renum_targets
   union all select lower(btrim(old_serial_number)),tag_id from _renum_targets where old_serial_number is not null
  ) h on h.label=lower(m.new_serial) where h.tag_id<>m.tag_id) then
  raise exception 'SERIAL_BACKFILL_HISTORY_CONFLICT';
 end if;

 insert into public.label_history(label,tag_id)
 select lower(btrim(old_label)),tag_id from _renum_targets on conflict do nothing;
 insert into public.label_history(label,tag_id)
 select lower(btrim(old_serial_number)),tag_id from _renum_targets where old_serial_number is not null on conflict do nothing;

 -- Clear unique keys first so existing numeric stock can be reordered safely.
 update public.tags t set serial_number=null,label='__renum__'||t.id::text
 from _renum_targets m where t.id=m.tag_id;
 update public.tags t set label=m.new_serial,serial_number=m.new_serial,batch_date=m.next_batch_date,batch=m.next_batch_date::text
 from _renum_targets m where t.id=m.tag_id;
 insert into public.label_history(label,tag_id)
 select lower(new_serial),tag_id from _renum_targets on conflict(label) do nothing;

 update public.qr_card_attachments q set tag_version=t.version
 from public.tags t join public.recordings r on r.tag_id=t.id
 where q.tag_id=t.id and q.recording_id=r.id and q.tag_version is distinct from t.version;

 select coalesce(max(rn),0) into v_max from _renum_targets;
 if v_max>0 then perform setval('public.memory_serial_sequence',v_max,true);
 else perform setval('public.memory_serial_sequence',1,false);end if;
end $$;

revoke all on sequence public.memory_serial_sequence from public,anon,authenticated,service_role;
grant usage,select on sequence public.memory_serial_sequence to service_role;
revoke all on function public.next_memory_serial(),public.allocate_memory_label(text,date) from public,anon,authenticated,service_role;
revoke all on function public.claim_recording_classified(uuid,text,text,integer,bigint,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.claim_recording_classified(uuid,text,text,integer,bigint,text,jsonb,text) to service_role;
