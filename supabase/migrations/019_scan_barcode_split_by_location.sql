-- Split scan_items by (session_id, product_code, normalized location_note)
-- so identical products scanned at different locations are tracked as separate rows,
-- while identical products scanned at the same location accumulate quantity.

alter table public.scan_items
  drop constraint if exists scan_items_session_code_unique;

drop index if exists public.scan_items_session_code_unique;

create unique index if not exists scan_items_session_code_location_unique
  on public.scan_items (
    session_id,
    product_code,
    lower(btrim(coalesce(location_note, '')))
  );

create or replace function public.scan_increment_item(
  p_session_id uuid,
  p_actor_user_id uuid,
  p_product_code text,
  p_location_note text
)
returns table (
  id uuid,
  product_code text,
  product_name text,
  quantity integer,
  note text,
  location_note text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.scan_sessions%rowtype;
  v_product public.product_catalog%rowtype;
  v_item public.scan_items%rowtype;
  v_location_note text := coalesce(btrim(p_location_note), '');
begin
  if p_session_id is null or p_actor_user_id is null or
     p_product_code is null or length(btrim(p_product_code)) = 0 then
    raise exception 'INVALID_SCAN_ARGUMENT';
  end if;

  if length(v_location_note) > 500 then
    raise exception 'LOCATION_NOTE_TOO_LONG';
  end if;

  -- Lock the session so concurrent scans remain serialized and cannot write
  -- after the user completes the session.
  select s.* into v_session
    from public.scan_sessions s
   where s.id = p_session_id and s.user_id = p_actor_user_id
   for update;

  if not found or v_session.status <> 'DRAFT' then
    raise exception 'SESSION_NOT_ACTIVE';
  end if;

  if not exists (
    select 1 from public.users u
     where u.id = p_actor_user_id and u.active = true
  ) then
    raise exception 'ACTOR_NOT_ACTIVE';
  end if;

  select pc.* into v_product
    from public.product_catalog pc
   where lower(btrim(pc.product_code)) = lower(btrim(p_product_code))
     and pc.active = true
   order by pc.id
   limit 1;

  if not found then
    raise exception 'PRODUCT_NOT_FOUND';
  end if;

  -- Match by session, product_code, and normalized location_note so different
  -- locations stay separate rows while the same location accumulates quantity.
  select si.* into v_item
    from public.scan_items si
   where si.session_id = p_session_id
     and si.product_code = v_product.product_code
     and lower(btrim(coalesce(si.location_note, ''))) = lower(v_location_note)
   for update;

  if found then
    update public.scan_items as existing_item
       set quantity = existing_item.quantity + 1,
           product_name = v_product.product_name,
           updated_at = now()
     where existing_item.id = v_item.id
     returning existing_item.* into v_item;
  else
    insert into public.scan_items (
      session_id, product_code, product_name, quantity, location_note
    ) values (
      p_session_id, v_product.product_code, v_product.product_name, 1, v_location_note
    ) returning * into v_item;
  end if;

  return query
    select v_item.id, v_item.product_code, v_item.product_name,
           v_item.quantity, v_item.note, v_item.location_note,
           v_item.created_at, v_item.updated_at;
end;
$$;

revoke all on function public.scan_increment_item(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.scan_increment_item(uuid, uuid, text, text)
  to service_role;
