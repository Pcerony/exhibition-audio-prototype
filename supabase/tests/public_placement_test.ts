import { PGlite } from 'npm:@electric-sql/pglite@0.3.14';

Deno.test('public placement migration grants only the RPC and projects active data', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create schema storage;create schema extensions;
      create table auth.users(id uuid primary key);
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create function extensions.gen_random_bytes(n integer) returns bytea language sql as 'select decode(left(string_agg(md5(random()::text),''''),n*2),''hex'') from generate_series(1,(n+15)/16)';
      create function extensions.digest(v bytea,algorithm text) returns bytea language sql immutable as 'select decode(md5(v)||md5(v),''hex'')';
      create function extensions.digest(v text,algorithm text) returns bytea language sql immutable as 'select extensions.digest(convert_to(v,''UTF8''),algorithm)';`);
    for (const file of [...Deno.readDirSync('supabase/migrations')].map(entry => entry.name).sort()) {
      await db.exec((await Deno.readTextFile(`supabase/migrations/${file}`)).replace('create extension if not exists pgcrypto with schema extensions;', ''));
    }
    await db.exec(`do $$
      declare role_name text; table_name text; perm text;
      begin
        foreach role_name in array array['anon','authenticated','service_role'] loop
          foreach table_name in array array['public.tag_placements','public.recording_pin_recommendations'] loop
            foreach perm in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
              if has_table_privilege(role_name,table_name,perm) then raise exception 'Unexpected table privilege for %',role_name; end if;
            end loop;
          end loop;
          if has_function_privilege(role_name,'public.public_tag_placement(text)','EXECUTE') <> (role_name='service_role') then
            raise exception 'Unexpected RPC privilege for %',role_name;
          end if;
        end loop;
      end $$;

      insert into public.tags(id,label,batch,public_token,inventory_label,status) values
        ('20000000-0000-4000-8000-000000000001','TEST','test',repeat('a',48),'INV','bound');
      insert into public.upload_sessions(id,tag_id,object_path,claim_token_hash,mime_type,size_bytes,expires_at,claimed_at)
        values('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','secret/test',repeat('b',64),'audio/wav',10,now()+interval '1 hour',now());
      insert into public.recordings(id,tag_id,upload_session_id,object_path,nickname,mime_type,size_bytes,duration_seconds,location)
        values('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','secret/test','guest','audio/wav',10,1,'{"source":"place","placeId":"fixture"}');
      insert into public.tag_placements(tag_id,map_version,piece_code,x,y,version)
        values('20000000-0000-4000-8000-000000000001','fukuoka-road-73-v13','A1',100,200,7);
      insert into public.recording_pin_recommendations(recording_id,state,piece_code,x,y,confirmed_location)
        values('40000000-0000-4000-8000-000000000001','assigned','A2',100,200,'{"source":"pin","lat":33.59,"lng":130.4}');
      set role service_role;
      do $$
      declare result jsonb := public.public_tag_placement(repeat('a',48));
      begin
        if result#>>'{placement,pieceCode}' is distinct from 'A1'
          or result#>>'{recommendation,confirmedLocation,source}' is distinct from 'pin'
          or result#>>'{memoryLocation,placeId}' is distinct from 'fixture'
          or result->'placement' ? 'version'
          or result::text ~ 'token|object_path|secret/test|transcript' then raise exception 'Invalid projection: %',result; end if;
        if public.public_tag_placement('garbage') is not null then raise exception 'Invalid token accepted'; end if;
      end $$;
      reset role;
      update public.recording_pin_recommendations set confirmed_location='{"source":"pin","lat":33.59,"lng":130.4,"object_path":"secret"}';
      do $$ begin
        if public.public_tag_placement(repeat('a',48))#>'{recommendation,confirmedLocation}' is distinct from 'null'::jsonb then
          raise exception 'Malformed location leaked';
        end if;
      end $$;
      update public.tags set status='disabled';
      do $$
      declare result jsonb := public.public_tag_placement(repeat('a',48));
      begin
        if result#>>'{tag,status}' is distinct from 'disabled'
          or result#>'{tag,recording}' is distinct from 'null'::jsonb
          or result->'placement' is distinct from 'null'::jsonb
          or result->'memoryLocation' is distinct from 'null'::jsonb
          or result->'recommendation' is distinct from 'null'::jsonb then raise exception 'Disabled tag leaked data'; end if;
      end $$;
      update public.tags set deleted_at=now();
      do $$ begin
        if public.public_tag_placement(repeat('a',48)) is not null then raise exception 'Deleted tag visible'; end if;
      end $$;`);
  } finally {
    await db.close();
  }
});
