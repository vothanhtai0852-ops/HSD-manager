-- Qualify the stock column so it cannot conflict with the RPC's output variable.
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
