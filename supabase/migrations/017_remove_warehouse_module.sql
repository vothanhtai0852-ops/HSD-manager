-- Retire the shared warehouse stock module while preserving product records.
-- Existing warehouse accounts keep their product ownership and now use the
-- regular user role, which has the same per-user product access.
update public.users set role = 'USER' where role::text = 'WAREHOUSE';

drop function if exists public.adjust_warehouse_stock(uuid, uuid, integer);
drop table if exists public.warehouse_stock_movements;
