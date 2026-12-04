-- Before running this migration against a user_role enum, run this separately
-- in the SQL editor and let it commit:
--   alter type public.user_role add value if not exists 'WAREHOUSE';
-- Warehouse accounts use the existing products table as their stock catalog.
-- This audit table records every shared stock quantity adjustment.
do $$
declare role_type text;
begin
  select data_type into role_type
    from information_schema.columns
   where table_schema = 'public' and table_name = 'users' and column_name = 'role';

  -- Text-backed role columns need an explicit constraint. Enum-backed columns
  -- validate their values in the enum and must not have unrelated checks dropped.
  if role_type <> 'USER-DEFINED' then
    if not exists (
      select 1 from pg_constraint
       where conrelid = 'public.users'::regclass and conname = 'users_role_check'
    ) then
      alter table public.users add constraint users_role_check
        check (role in ('ADMIN', 'MANAGER', 'USER', 'WAREHOUSE'));
    end if;
  end if;
end;
$$;

create table if not exists public.warehouse_stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products(id) on delete set null,
  product_code text not null,
  product_name text not null,
  actor_user_id uuid references public.users(id) on delete set null,
  actor_name text not null,
  quantity_delta integer not null check (quantity_delta <> 0),
  quantity_after integer not null check (quantity_after >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_warehouse_stock_movements_created
  on public.warehouse_stock_movements(created_at desc);

create or replace function public.adjust_warehouse_stock(
  p_product_id uuid,
  p_actor_user_id uuid,
  p_delta integer
)
returns table(product_id uuid, quantity integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product public.products%rowtype;
  v_actor_name text;
begin
  if p_delta = 0 then raise exception 'INVALID_DELTA'; end if;

  select p.* into v_product
    from public.products p
    join public.users owner on owner.id = p.user_id
   where p.id = p_product_id and owner.role = 'WAREHOUSE' and owner.active = true
   for update of p;
  if not found then raise exception 'WAREHOUSE_PRODUCT_NOT_FOUND'; end if;

  if v_product.quantity + p_delta < 0 then raise exception 'INSUFFICIENT_STOCK'; end if;

  select coalesce(display_name, username) into v_actor_name
    from public.users where id = p_actor_user_id and active = true;
  if not found then raise exception 'ACTOR_NOT_FOUND'; end if;

  update public.products as stock
     set quantity = stock.quantity + p_delta, updated_at = now()
   where stock.id = p_product_id
   returning stock.quantity into quantity;
  product_id := p_product_id;

  insert into public.warehouse_stock_movements(
    product_id, product_code, product_name, actor_user_id, actor_name,
    quantity_delta, quantity_after
  ) values (
    p_product_id, v_product.product_code, v_product.product_name, p_actor_user_id,
    v_actor_name, p_delta, quantity
  );
  return next;
end;
$$;

revoke all on function public.adjust_warehouse_stock(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.adjust_warehouse_stock(uuid, uuid, integer) to service_role;
grant select, insert on public.warehouse_stock_movements to service_role;
