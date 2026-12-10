create function public.public_tag_placement(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  t public.tags%rowtype;
  r public.recordings%rowtype;
  category_code text;
  placement jsonb;
  recommendation jsonb;
  recording jsonb;
  memory_location jsonb;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{48}$' then return null; end if;
  select * into t from public.tags where public_token=p_token and deleted_at is null;
  if not found then return null; end if;
  select code into category_code from public.memory_topics where id=t.topic_id;

  if t.status in ('bound','unbound') then
    select jsonb_build_object('mapVersion',p.map_version,'pieceCode',p.piece_code,'x',p.x,'y',p.y)
      into placement from public.tag_placements p where p.tag_id=t.id;
  end if;

  if t.status='bound' then
    select * into r from public.recordings where tag_id=t.id;
    if found then
      recording := jsonb_build_object('id',r.id,'durationSeconds',r.duration_seconds,'createdAt',r.created_at);
      if public.valid_memory_location(r.location) then memory_location := r.location; end if;
      select jsonb_build_object('mapVersion','fukuoka-road-73-v13','state',p.state,
        'pieceCode',p.piece_code,'x',p.x,'y',p.y,'confirmedLocation',
        case when public.valid_memory_location(p.confirmed_location) then p.confirmed_location end)
        into recommendation from public.recording_pin_recommendations p where p.recording_id=r.id;
    end if;
  end if;

  return jsonb_build_object('tag',jsonb_build_object(
    'id',t.id,'label',coalesce(t.serial_number,t.label),'serialNumber',t.serial_number,
    'inventoryLabel',t.inventory_label,'categoryCode',category_code,'status',t.status,
    'createdAt',t.created_at,'recording',recording),
    'placement',placement,'memoryLocation',memory_location,'recommendation',recommendation);
end
$$;
revoke all on function public.public_tag_placement(text) from public, anon, authenticated;
grant execute on function public.public_tag_placement(text) to service_role;
