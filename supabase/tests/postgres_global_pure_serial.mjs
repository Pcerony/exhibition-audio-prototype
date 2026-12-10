import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { releaseSql } from '../../scripts/release-global-pure-serial.mjs';

// Use separate local PostgreSQL sessions; never accept a remote database URL.
const runtime = process.env.EMBEDDED_PG_RUNTIME;
if (!runtime) throw Error('Set EMBEDDED_PG_RUNTIME to a prefix containing embedded-postgres and pg');
const require = createRequire(resolve(runtime, 'package.json'));
const EmbeddedPostgres = require('embedded-postgres').default;
const { Pool } = require('pg');
const port = Number(process.env.TEST_POSTGRES_PORT ?? 55443);
const password = randomUUID();
const server = new EmbeddedPostgres({
  databaseDir: join(tmpdir(), `pure-serial-${randomUUID()}`), user: 'postgres', password, port,
  persistent: false, postgresFlags: ['-h', '127.0.0.1'], onLog() {}, onError() {},
});
const migrations = new URL('../migrations/', import.meta.url);
const op = '10000000-0000-4000-8000-000000000001';
let pool;
let started = false;
try {
  await server.initialise();
  await server.start();
  started = true;
  pool = new Pool({host:'127.0.0.1', port, user:'postgres', password, database:'postgres', max:12});
  await pool.query(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;create schema extensions;create schema supabase_migrations;
    create table auth.users(id uuid primary key);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);`);
  for (const file of (await readdir(migrations)).sort()) {
    if (/^\d{12}_.*\.sql$/.test(file) && file.slice(0,12) <= '202612100001') {
      await pool.query(await readFile(new URL(file, migrations), 'utf8'));
    }
  }
  await pool.query(await readFile(new URL('./global_pure_serial.sql', import.meta.url), 'utf8'));
  // Exercise the same invariant checks used by the release transaction.
  await pool.query(releaseSql('--apply'));
  const stock = (await pool.query('select label,serial_number,status from public.tags order by id')).rows;
  assert.deepEqual(stock.map(t=>t.label), ['001','002','003','004','U000005','U000006']);
  assert.deepEqual(stock.map(t=>t.serial_number), ['001','002','003','004',null,null]);
  assert.equal(stock[2].status, 'disabled');
  const sequence = async () => (await pool.query('select last_value::int as n from public.memory_serial_sequence')).rows[0].n;
  assert.equal(await sequence(), 4);

  const admin = async (body, client = pool) =>
    (await client.query('select public.admin_action($1,$2) result', [op,body])).rows[0].result;
  const { tags } = await admin({action:'createCards',count:5,requestKey:randomUUID(),protocolVersion:3});
  const invite = async tag => {
    const id = randomUUID();
    await pool.query("select public.initialize_upload($1,$2,encode(extensions.digest('fixture','sha256'),'hex'),'audio/wav',10)", [tag.token,id]);
    return id;
  };
  const claim = async (id, code, client) => (await client.query(
    "select claim_status from public.claim_recording_classified($1,'fixture','',1,10,'audio/wav',null,$2)", [id,code],
  )).rows[0].claim_status;
  const concurrent = async (jobs, run) => {
    const clients = [];
    try {
      for (const _ of jobs) clients.push(await pool.connect());
      assert.equal(new Set(await Promise.all(clients.map(async client =>
        (await client.query('select pg_backend_pid() as pid')).rows[0].pid))).size, jobs.length);
      return await Promise.allSettled(jobs.map((job,i) => run(job,clients[i])));
    } finally {
      for (const client of clients) client.release();
    }
  };

  const uploads = await Promise.all(tags.slice(0,4).map(invite));
  const claims = await concurrent(uploads.map((id,i) => [id,'ABCD'[i]]), ([id,code],client) => claim(id,code,client));
  assert.deepEqual(claims, Array.from({length:4}, () => ({status:'fulfilled',value:'claimed'})));
  const assigned = await pool.query(`select t.serial_number,m.code from public.tags t
    join public.memory_topics m on m.id=t.topic_id where t.id=any($1) order by t.serial_number::numeric`,
    [tags.slice(0,4).map(t=>t.id)]);
  assert.deepEqual(assigned.rows.map(t=>t.serial_number), ['005','006','007','008']);
  assert.deepEqual(assigned.rows.map(t=>t.code).sort(), ['A','B','C','D']);
  const same = await Promise.all([invite(tags[4]),invite(tags[4])]);
  const race = await concurrent(same, (id,client) => claim(id,'D',client));
  assert.ok(race.every(r=>r.status==='fulfilled'));
  assert.deepEqual(race.map(r=>r.value).sort(), ['already-bound','claimed']);
  assert.equal(await sequence(), 9);

  const row = async () => (await pool.query(`select t.serial_number,t.label,t.batch,t.batch_date,t.version::int,m.code
    from public.tags t join public.memory_topics m on m.id=t.topic_id where t.id=$1`, [tags[4].id])).rows[0];
  const before = await row();
  assert.equal(before.serial_number,'009');
  const moves = await concurrent([1,2], (target,client) => admin({
    action:'bulkApply',operation:'move',kind:'recorded',cards:[{id:tags[4].id,version:before.version}],
    targetCategoryId:`00000000-0000-4000-8000-00000000000${target}`,requestKey:randomUUID(),
  },client));
  assert.equal(moves.filter(r=>r.status==='fulfilled').length, 1);
  assert.match(String(moves.find(r=>r.status==='rejected')?.reason), /VERSION_CONFLICT/);
  const after = await row();
  assert.ok(['A','B'].includes(after.code));
  assert.deepEqual(after,{...before,code:after.code,version:before.version+1});
  assert.equal(await sequence(), 9);
  console.log('PASS: PostgreSQL backfill invariants, concurrent global claims, losing claim, and concurrent serial-preserving move');
} finally {
  try {
    await pool?.end();
  } finally {
    if (started) await server.stop();
  }
}
