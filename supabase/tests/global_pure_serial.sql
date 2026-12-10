-- Shared synthetic stock for the PGlite and multi-session PostgreSQL tests.
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001');
insert into public.operator_profiles(user_id,role)
values ('10000000-0000-4000-8000-000000000001','admin');

insert into public.tags(id,label,inventory_label,serial_number,batch,batch_date,topic_id,status,entry_channel)
select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 label,'U'||lpad(n::text,6,'0'),serial,coalesce(d::text,'legacy'),d,
 (select id from public.memory_topics where code=topic),status::public.tag_status,channel
from (values
 (1,'KEEP-001',null,null::date,null,'bound','nfc'),
 (2,'261017-A001','261017-A001',date '2026-10-17','A','bound','nfc'),
 (3,'261017-B001','261017-B001',date '2026-10-17','B','disabled','nfc'),
 (4,'261018-A001','261018-A001',date '2026-10-18','A','bound','qr'),
 (5,'U000005',null,null,null,'unbound','nfc'),
 (6,'U000006',null,null,null,'unbound','qr')
) as stock(n,label,serial,d,topic,status,channel);

insert into public.upload_sessions(tag_id,object_path,claim_token_hash,mime_type,size_bytes,expires_at,claimed_at)
select id,'fixture/'||id,'fixture','audio/wav',10,now()+interval '1 hour',now()
from public.tags where status<>'unbound';

insert into public.recordings(tag_id,upload_session_id,object_path,mime_type,size_bytes,duration_seconds,created_at)
select tag_id,id,object_path,mime_type,size_bytes,1,
 case right(tag_id::text,1)
  when '1' then timestamptz '2026-10-15 16:00Z'
  when '4' then timestamptz '2026-10-18 00:00Z'
  else timestamptz '2026-10-17 00:00Z' end
from public.upload_sessions order by tag_id desc;

insert into public.qr_card_attachments(tag_id,recording_id,tag_version)
select t.id,r.id,t.version from public.tags t join public.recordings r on r.tag_id=t.id where t.entry_channel='qr';
insert into public.tag_placements(tag_id,map_version,piece_code,x,y,version)
select tag_id,'fukuoka-road-73-v13','A1',100,200,7 from public.qr_card_attachments;
insert into public.recording_pin_recommendations(recording_id,state,piece_code,x,y,confirmed_location)
select recording_id,'assigned','A2',100,200,'{"source":"pin","lat":33.59,"lng":130.4}' from public.qr_card_attachments;
insert into public.recording_transcriptions(recording_id,status,text,published)
select recording_id,'ready','Fixture transcript',true from public.qr_card_attachments;
insert into public.provisioning_jobs(tag_id,visitor_url,lease_token,lease_expires_at)
select id,'https://example.test/#/t/'||public_token,gen_random_uuid(),now()+interval '1 hour'
from public.tags where entry_channel='nfc';
insert into public.daily_topic_counters values ('2026-10-17','A',2);
