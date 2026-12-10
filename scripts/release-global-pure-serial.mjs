import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const version = '202612100002';
const name = 'global_pure_serial_numbering';
const migrationUrl = new URL(`../supabase/migrations/${version}_${name}.sql`, import.meta.url);

export const preflightSql = `
with recorded as (
 select t.*,r.created_at as recorded_at from public.recordings r join public.tags t on t.id=r.tag_id
), ranked as (
 select id,row_number() over(order by recorded_at,id)::text n from recorded where deleted_at is null
), targets as (
 select id,lpad(n,greatest(3,length(n)),'0') serial from ranked
), reserved as (
 select label,tag_id from public.label_history
 union select lower(btrim(r.label)),r.id from recorded r join targets m using(id)
 union select lower(btrim(r.serial_number)),r.id from recorded r join targets m using(id) where r.serial_number is not null
), breakdown as (
 select status,deleted_at is not null as deleted,batch_date is null as missing_batch_date,
  topic_id is null as missing_topic_id,count(*) as count from recorded group by 1,2,3,4
)
select coalesce((select jsonb_agg(b order by status,deleted,missing_batch_date,missing_topic_id)
  from breakdown b),'[]'::jsonb) as recorded_tags,
 (select count(*) from public.tags t
  where not exists(select 1 from targets m where m.id=t.id)
  and exists(select 1 from targets m where m.serial=t.serial_number or m.serial=lower(btrim(t.label)))) as tag_collisions,
 (select count(*) from reserved h join targets m on h.label=m.serial and h.tag_id<>m.id) as history_collisions,
 (select count(*) from public.provisioning_jobs where lease_token is not null and lease_expires_at>now()) as active_provisioning_leases,
 (select count(*) from public.qr_card_attachments where lease_token is not null and lease_expires_at>now()) as active_attachment_leases;
`;

const protectedRows = {
  tags: `select case when t.deleted_at is null and exists(select 1 from public.recordings r where r.tag_id=t.id)
    then to_jsonb(t)-array['label','serial_number','batch','batch_date','version','updated_at']
    else to_jsonb(t) end as data from public.tags t`,
  qr_card_attachments: "select to_jsonb(t)-'tag_version' as data from public.qr_card_attachments t",
  ...Object.fromEntries([
    'recordings', 'recording_transcriptions', 'recording_translations', 'recording_audio_state',
    'recording_audio_versions', 'tag_placements', 'recording_pin_recommendations',
    'provisioning_jobs', 'audit_log', 'daily_topic_counters',
  ].map(table => [table, `select to_jsonb(t) as data from public.${table} t`])),
};

export const privilegeAssertions = `
do $privileges$
declare role_name text; signature text; allowed boolean;
begin
 foreach role_name in array array['anon','authenticated','service_role'] loop
  foreach signature in array array[
   'next_memory_serial()', 'allocate_memory_label(text,date)', 'admin_action_v3(uuid,jsonb)',
   'admin_action_before_pure_serial(uuid,jsonb)', 'admin_action(uuid,jsonb)', 'admin_list(uuid,jsonb)',
   'claim_recording_classified(uuid,text,text,integer,bigint,text,jsonb,text)'
  ] loop
   allowed:=role_name='service_role' and signature in ('admin_action(uuid,jsonb)','admin_list(uuid,jsonb)',
    'claim_recording_classified(uuid,text,text,integer,bigint,text,jsonb,text)');
   if has_function_privilege(role_name,'public.'||signature,'execute')<>allowed then
    raise exception 'SERIAL_RPC_PRIVILEGE_MISMATCH';
   end if;
   if not exists(select 1 from pg_proc where oid=to_regprocedure('public.'||signature)
    and prosecdef and proconfig @> array['search_path=""']) then
    raise exception 'SERIAL_RPC_SEARCH_PATH_MISMATCH';
   end if;
  end loop;
  if has_sequence_privilege(role_name,'public.memory_serial_sequence','usage')<>(role_name='service_role')
   or has_sequence_privilege(role_name,'public.memory_serial_sequence','select')<>(role_name='service_role')
   or has_sequence_privilege(role_name,'public.memory_serial_sequence','update') then
   raise exception 'SERIAL_SEQUENCE_PRIVILEGE_MISMATCH';
  end if;
 end loop;
end $privileges$;`;

export function releaseSql(mode) {
  if (mode !== '--rehearse' && mode !== '--apply') throw Error('Invalid transaction mode');
  const migration = readFileSync(migrationUrl, 'utf8');
  const entries = Object.entries(protectedRows);
  const before = entries.map(([table, rows]) =>
    `create temp table preserve_${table} on commit drop as ${rows};`).join('\n');
  const compare = entries.map(([table, rows]) => `
   if exists((select data from pg_temp.preserve_${table} except all ${rows})
    union all (${rows} except all select data from pg_temp.preserve_${table})) then
    raise exception 'PROTECTED_TABLE_CHANGED: ${table}';
   end if;`).join('\n');
  const history = `insert into supabase_migrations.schema_migrations(version,name,statements)
    values('${version}','${name}',array[$migration$${migration}$migration$]);`;
  return `begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(701015);
lock table public.tags in exclusive mode;
${before}
${migration}
do $checks$
declare n bigint;
begin
 ${compare}
 select count(*) into n from pg_temp._renum_targets;
 if n<>(select count(*) from public.recordings r join public.tags t on t.id=r.tag_id where t.deleted_at is null)
 or exists(
  select 1 from (
   select t.*,row_number() over(order by r.created_at,t.id)::text as rn
   from public.recordings r join public.tags t on t.id=r.tag_id where t.deleted_at is null
  ) t left join pg_temp._renum_targets m on m.tag_id=t.id
  where m.tag_id is null or t.serial_number is distinct from lpad(t.rn,greatest(3,length(t.rn)),'0')
   or t.label is distinct from t.serial_number or t.batch_date is distinct from m.next_batch_date
   or t.batch is distinct from m.next_batch_date::text
 ) then
  raise exception 'SERIAL_BACKFILL_MISMATCH';
 end if;
 if exists(select 1 from public.memory_serial_sequence
  where last_value<>greatest(n,1) or is_called<>(n>0)) then
  raise exception 'SERIAL_SEQUENCE_STATE_MISMATCH';
 end if;
 if exists(select 1 from public.qr_card_attachments q join public.tags t on t.id=q.tag_id
  join public.recordings r on r.id=q.recording_id and r.tag_id=t.id
  where q.tag_version is distinct from t.version) then
  raise exception 'QR_ATTACHMENT_VERSION_MISMATCH';
 end if;
end $checks$;
${privilegeAssertions}
${mode === '--apply' ? history + '\ncommit;' : 'rollback;'}
select 'verified' as result;`;
}

function main() {
  const [mode, ...extra] = process.argv.slice(2);
  const cli = process.env.SUPABASE_CLI;
  const project = process.env.SUPABASE_PROJECT_REF;
  if (!cli || !/^[a-z]{20}$/.test(project ?? '') || extra.length ||
    !['--preflight','--rehearse','--apply'].includes(mode)) {
    throw Error('Set SUPABASE_CLI and SUPABASE_PROJECT_REF; pass exactly one of --preflight, --rehearse, --apply');
  }
  const preflight = mode === '--preflight';
  let result;
  try {
    const output = execFileSync(cli, ['db','query',`--remote=${project}`,'--output-format','json',
      preflight ? '--read-only' : '--yes', preflight ? preflightSql : releaseSql(mode)], {
      encoding: 'utf8', stdio: ['ignore','pipe','pipe'], timeout: 180000,
    });
    // CLI versions may wrap rows in a result object or return an array directly.
    const findRow = (value, matches) => {
      if (!value || typeof value !== 'object') return;
      if (matches(value)) return value;
      for (const child of Object.values(value)) {
        const row = findRow(child,matches);
        if (row) return row;
      }
    };
    const payload = JSON.parse(output);
    if (preflight) {
      const row = findRow(payload,value => Array.isArray(value.recorded_tags));
      const count = value => {
        if (!/^\d+$/.test(String(value))) throw Error('Invalid aggregate count');
        return String(value);
      };
      result = {
        recorded_tags: row.recorded_tags.map(b => {
          if (!['unbound','bound','disabled'].includes(b.status) ||
            ![b.deleted,b.missing_batch_date,b.missing_topic_id].every(v => typeof v === 'boolean')) {
            throw Error('Invalid recorded-tag breakdown');
          }
          return {status:b.status,deleted:b.deleted,missing_batch_date:b.missing_batch_date,
            missing_topic_id:b.missing_topic_id,count:count(b.count)};
        }),
        tag_collisions: count(row.tag_collisions),
        history_collisions: count(row.history_collisions),
        active_provisioning_leases: count(row.active_provisioning_leases),
        active_attachment_leases: count(row.active_attachment_leases),
      };
    } else if (!findRow(payload,value => value.result === 'verified')) {
      throw Error('Missing verification result');
    }
  } catch {
    throw Error('Release query failed; database diagnostics suppressed. Check migration history before retrying --apply.');
  }
  if (preflight) console.log(JSON.stringify(result));
  else console.log(mode === '--apply' ? 'PASS: migration applied and verified' : 'PASS: migration verified and rolled back');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
