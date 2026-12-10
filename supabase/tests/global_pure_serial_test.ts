import { PGlite } from 'npm:@electric-sql/pglite@0.3.14';
import { preflightSql, privilegeAssertions, releaseSql } from '../../scripts/release-global-pure-serial.mjs';

const migration = '202612100002_global_pure_serial_numbering.sql';
const op = '10000000-0000-4000-8000-000000000001';
const tag = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function rejects(run: () => Promise<unknown>, code: string) {
  try {
    await run();
  } catch (error) {
    if (String(error).includes(code)) return;
    throw error;
  }
  throw new Error(`Expected ${code}`);
}

Deno.test('global pure serial migration preserves stock and serves the same number across RPCs', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create schema storage;create schema extensions;
      create table auth.users(id uuid primary key);
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create function extensions.gen_random_bytes(n integer) returns bytea language sql as 'select decode(left(string_agg(md5(random()::text),''''),n*2),''hex'') from generate_series(1,(n+15)/16)';
      create function extensions.digest(v bytea,algorithm text) returns bytea language sql immutable as 'select decode(md5(v)||md5(v),''hex'')';
      create function extensions.digest(v text,algorithm text) returns bytea language sql immutable as 'select extensions.digest(convert_to(v,''UTF8''),algorithm)';`);
    for (const file of [...Deno.readDirSync('supabase/migrations')].map(x => x.name).sort()) {
      if (file.slice(0, 12) > '202612100001') continue;
      await db.exec((await Deno.readTextFile(`supabase/migrations/${file}`)).replace('create extension if not exists pgcrypto with schema extensions;', ''));
    }
    await db.exec(`create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      alter default privileges in schema public grant all on sequences to service_role;
      alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;`);
    await db.exec(releaseSql('--rehearse')); // Empty stock: last_value=1, is_called=false.
    await db.exec(await Deno.readTextFile('supabase/tests/global_pure_serial.sql'));
    const counts = (await db.query<Record<string, unknown>>(preflightSql)).rows[0];
    equal(Number(counts.tag_collisions), 0);
    equal(Number(counts.history_collisions), 0);
    equal(Number(counts.active_provisioning_leases), 4);
    const readTags = () => db.query<{label: string; serial_number: string | null; topic_id: string | null}>(
      'select label,serial_number,batch_date::text,topic_id,status from public.tags order by id');
    const snapshot = async () => (await db.query(`select
      (select jsonb_agg(to_jsonb(t)-array['label','serial_number','batch_date','batch','version','updated_at'] order by id) from public.tags t) tags,
      (select jsonb_agg(r order by id) from public.recordings r) recordings,
      (select jsonb_agg(p order by tag_id) from public.tag_placements p) placements,
      (select jsonb_agg(p order by recording_id) from public.recording_pin_recommendations p) pins,
      (select jsonb_agg(t order by recording_id) from public.recording_transcriptions t) transcripts,
      (select jsonb_agg(j order by id) from public.provisioning_jobs j) jobs,
      (select jsonb_agg(to_jsonb(q)-'tag_version' order by id) from public.qr_card_attachments q) attachments,
      (select jsonb_agg(c order by batch_date,category_code) from public.daily_topic_counters c) counters`)).rows;
    const before = (await readTags()).rows;
    const protectedBefore = await snapshot();
    const sql = await Deno.readTextFile(`supabase/migrations/${migration}`);
    await db.query("update public.tags set label=' 001 ' where id=$1", [tag(5)]);
    await rejects(() => db.exec(sql), 'SERIAL_BACKFILL_TAG_CONFLICT');
    equal((await db.query("select to_regclass('public.memory_serial_sequence') as sequence")).rows, [{sequence:null}]);
    // Undo the collision fixture without affecting the preserved snapshot.
    await db.query("update public.tags set label=inventory_label where id=$1", [tag(5)]);
    await db.query("insert into public.label_history(label,tag_id) values('001',$1)", [tag(5)]);
    await rejects(() => db.exec(sql), 'SERIAL_BACKFILL_HISTORY_CONFLICT');
    await db.exec("delete from public.label_history where label='001'");
    await db.query("update public.tags set serial_number='001' where id=$1", [tag(2)]);
    equal(Number((await db.query<Record<string,unknown>>(preflightSql)).rows[0].history_collisions),1);
    await rejects(() => db.exec(sql), 'SERIAL_BACKFILL_HISTORY_CONFLICT');
    await db.query("update public.tags set serial_number=label where id=$1", [tag(2)]);
    const emptyBefore = (await db.query("select * from public.tags where status='unbound' order by id")).rows;
    await db.exec(releaseSql('--rehearse'));
    equal((await readTags()).rows, before);
    equal((await db.query('select version from supabase_migrations.schema_migrations')).rows, []);
    await db.exec(releaseSql('--apply'));
    equal((await db.query('select version from supabase_migrations.schema_migrations')).rows, [{version:'202612100002'}]);
    const after = (await readTags()).rows;
    equal(after.slice(0, 4).map(row => [row.label,row.serial_number]), ['001', '002', '003', '004'].map(x => [x,x]));
    equal(after.slice(4), before.slice(4));
    equal(await snapshot(), protectedBefore);
    equal((await db.query("select * from public.tags where status='unbound' order by id")).rows, emptyBefore);
    equal((await db.query('select batch_date::text,topic_id from public.tags where id=$1', [tag(1)])).rows,
      [{batch_date: '2026-10-16', topic_id: null}]);
    equal((await db.query<{label: string}>('select label from public.label_history order by label')).rows.map(x=>x.label),
      ['001','002','003','004','261017-a001','261017-b001','261018-a001','keep-001']);

    type Card = { id: string; label: string; version: number };
    type AdminResult = { tags: Card[]; job?: { tagId: string } };
    const admin = async (body: Record<string,unknown>, rpc = 'admin_action', user = op) =>
      (await db.query<{result: AdminResult}>(`select public.${rpc}($1,$2) result`, [user, JSON.stringify(body)])).rows[0].result;
    const version = async (id: string) =>
      (await db.query<{version: number}>('select version from public.tags where id=$1',[id])).rows[0].version;
    const sequence = async () =>
      (await db.query('select last_value::int,is_called from public.memory_serial_sequence')).rows;
    equal(await sequence(), [{last_value:4,is_called:true}]);
    equal((await db.query('select q.tag_version=t.version synced from public.qr_card_attachments q join public.tags t on t.id=q.tag_id')).rows,
      [{synced:true}]);
    equal((await admin({action:'prepareQrAttachment',tagId:tag(4),expectedVersion:await version(tag(4)),protocolVersion:3,deviceId:'fixture'})).job?.tagId, tag(4));
    equal((await admin({action:'qrCards',search:'261018-A001'})).tags.map(x=>x.id), [tag(4)]);
    await rejects(() => admin({action:'qrCards'}, 'admin_action', tag(1)), 'OPERATOR_REQUIRED');
    await rejects(() => admin({action:'qrCards',limit:51}), 'REQUEST_INVALID');

    const invite = async (id: string) => {
      const upload = crypto.randomUUID();
      await db.query(`select public.initialize_upload(public_token,$2,encode(extensions.digest('fixture','sha256'),'hex'),'audio/wav',10)
        from public.tags where id=$1`, [id,upload]);
      return upload;
    };
    const claim = async (upload: string, code: string | null) =>
      (await db.query<{claim_status: string}>(`select claim_status from
        public.claim_recording_classified($1,'fixture','',1,10,'audio/wav',null,$2)`, [upload,code])).rows[0].claim_status;
    const first = await invite(tag(5));
    const loser = await invite(tag(5));
    await rejects(() => claim(first,null), 'CATEGORY_REQUIRED');
    await rejects(() => claim(first,'X'), 'CATEGORY_INVALID');
    equal(await claim(first,'A'), 'claimed');
    equal(await claim(loser,'B'), 'already-bound');
    equal(await sequence(), [{last_value:5,is_called:true}]);
    equal(await claim(await invite(tag(6)),'B'), 'claimed');
    equal((await readTags()).rows.slice(4).map(x=>x.label), ['005','006']);
    equal(await sequence(), [{last_value:6,is_called:true}]);

    const movable = async () => (await db.query(`select to_jsonb(t)-array['topic_id','category_id','version','updated_at'] t,
      (select to_jsonb(j) from public.provisioning_jobs j where j.tag_id=t.id) job
      from public.tags t where id=$1`,[tag(2)])).rows;
    const moveBefore = await movable();
    const target = '00000000-0000-4000-8000-000000000002';
    await admin({action:'bulkApply',operation:'move',kind:'recorded',targetCategoryId:target,
      cards:[{id:tag(2),version:await version(tag(2))}],requestKey:crypto.randomUUID()});
    equal(await movable(), moveBefore);
    equal((await readTags()).rows[1].topic_id,target);
    equal((await db.query("select details from public.audit_log where action='move'")).rows, [{details:{
      toLabel:'002',fromLabel:'002',toCategoryId:target,fromCategoryId:'00000000-0000-4000-8000-000000000001',
    }}]);
    equal(await sequence(), [{last_value:6,is_called:true}]);
    await admin({action:'reset',tagId:tag(1)});
    equal((await db.query('select label,serial_number,topic_id,batch_date,batch from public.tags where id=$1',[tag(1)])).rows,
      [{label:'U000001',serial_number:null,topic_id:null,batch_date:null,batch:''}]);
    equal((await db.query("select tag_id from public.label_history where label='001'")).rows,[{tag_id:tag(1)}]);
    equal((await db.query('select lease_token from public.provisioning_jobs where tag_id=$1',[tag(1)])).rows,[{lease_token:null}]);
    await db.exec("select setval('public.memory_serial_sequence',1,false)");
    equal((await db.query('select public.next_memory_serial() as serial')).rows,[{serial:'007'}]);

    await db.exec(`select setval('public.memory_serial_sequence',998,true);
      insert into public.tags(id,label,inventory_label,entry_channel)
      select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'U00000'||n,'U00000'||n,'qr'
      from generate_series(7,9) n;`);
    equal(await claim(await invite(tag(7)),'C'), 'claimed');
    equal(await claim(await invite(tag(8)),'D'), 'claimed');
    equal((await readTags()).rows.slice(6,8).map(x=>x.label), ['999','1000']);
    await db.query("insert into public.label_history(label,tag_id) values('1001',$1)", [tag(1)]);
    await db.query("update public.tags set label='1002' where id=$1", [tag(1)]);
    equal(await claim(await invite(tag(9)),'A'), 'claimed');
    equal((await readTags()).rows[8].label, '1003');
    await db.query("update public.tags set label=inventory_label,entry_channel='qr' where id=$1", [tag(1)]);
    for (const [rpc,action] of [['admin_list','list'],['admin_action_v3','list'],['admin_action','qrCards']]) {
      const result = await admin({action,sort:'number'},rpc);
      equal(result.tags.filter(x=>[tag(1),tag(7),tag(8)].includes(x.id)).map(x=>x.label), ['999','1000','U000001']);
      const paged = await admin({action,sort:'number',offset:result.tags.findIndex(x=>x.id===tag(7)),limit:2},rpc);
      equal(paged.tags.map(x=>x.label), ['999','1000']);
    }
    await db.exec(privilegeAssertions);
  } finally {
    await db.close();
  }
});
