-- =========================================================
-- HSD Manager
-- 018_search_engine_pg_trgm_rpc.sql
--
-- Shared Search Engine database layer:
-- - pg_trgm extension & GIN trigram indexes for 200k+ records
-- - Fast RPC for Server Fallback fuzzy/prefix/exact catalog search
-- - Fast keyset-paginated RPC for background progressive indexing (500-1000 rows/batch)
-- - Does NOT modify any existing RLS policies or user permissions.
-- - All SECURITY DEFINER RPCs are restricted to service_role only.
-- =========================================================

-- 1. Ensure pg_trgm extension is available
create extension if not exists pg_trgm;

-- 2. Trigram indexes for fast fuzzy & substring search on product_catalog
create index if not exists idx_product_catalog_active_code_trgm
  on public.product_catalog using gin (product_code gin_trgm_ops)
  where active = true;

create index if not exists idx_product_catalog_active_name_trgm
  on public.product_catalog using gin (product_name gin_trgm_ops)
  where active = true;

-- Prefix btree index for exact & prefix lookups (case-insensitive)
create index if not exists idx_product_catalog_active_code_lower_pattern
  on public.product_catalog (lower(product_code) text_pattern_ops)
  where active = true;

-- Trigram indexes on products table for fast dashboard fallback search at 200k scale
create index if not exists idx_products_code_trgm
  on public.products using gin (product_code gin_trgm_ops);

create index if not exists idx_products_name_trgm
  on public.products using gin (product_name gin_trgm_ops);

-- 3. Server Fallback RPC: exact -> prefix -> trigram fuzzy/contains search
create or replace function public.search_catalog_rpc(
  p_query text,
  p_limit integer default 30
)
returns table (
  id uuid,
  product_code text,
  product_name text,
  sale_price numeric,
  match_rank integer,
  similarity_score real
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_like_pattern text;
begin
  if length(v_query) < 2 then
    return;
  end if;

  -- Escape LIKE special characters
  v_like_pattern := replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_');

  return query
  with ranked as (
    select
      pc.id,
      pc.product_code,
      pc.product_name,
      pc.sale_price,
      case
        when lower(pc.product_code) = v_query then 0
        when lower(pc.product_code) like v_like_pattern || '%' escape '\' then 1
        when lower(pc.product_code) like '%' || v_like_pattern || '%' escape '\' then 2
        when lower(pc.product_name) like '%' || v_like_pattern || '%' escape '\' then 3
        else 4
      end as match_rank,
      greatest(
        similarity(lower(pc.product_code), v_query),
        similarity(lower(pc.product_name), v_query)
      )::real as similarity_score
    from public.product_catalog pc
    where pc.active = true
      and (
        lower(pc.product_code) like v_like_pattern || '%' escape '\'
        or lower(pc.product_code) like '%' || v_like_pattern || '%' escape '\'
        or lower(pc.product_name) like '%' || v_like_pattern || '%' escape '\'
        or lower(pc.product_code) % v_query
        or lower(pc.product_name) % v_query
      )
  )
  select
    r.id,
    r.product_code,
    r.product_name,
    r.sale_price,
    r.match_rank,
    r.similarity_score
  from ranked r
  order by
    r.match_rank asc,
    r.similarity_score desc,
    r.product_code asc
  limit v_limit;
end;
$$;

revoke all on function public.search_catalog_rpc(text, integer)
  from public, anon, authenticated;
grant execute on function public.search_catalog_rpc(text, integer)
  to service_role;

-- 4. Keyset-paginated batch RPC for progressive client IndexedDB/MiniSearch indexing
-- Avoids slow OFFSET scans on 200k records.
create or replace function public.get_catalog_index_batch(
  p_after_id uuid default null,
  p_limit integer default 1000
)
returns table (
  id uuid,
  product_code text,
  product_name text,
  sale_price numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 1000), 100), 1000);
begin
  return query
  select
    pc.id,
    pc.product_code,
    pc.product_name,
    pc.sale_price
  from public.product_catalog pc
  where pc.active = true
    and (p_after_id is null or pc.id > p_after_id)
  order by pc.id asc
  limit v_limit;
end;
$$;

revoke all on function public.get_catalog_index_batch(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.get_catalog_index_batch(uuid, integer)
  to service_role;

-- 5. Metadata RPC for cache version/freshness checks (TTL sync)
create or replace function public.get_catalog_index_meta()
returns table (
  total_count bigint,
  last_completed_import_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query
  select
    (select count(*) from public.product_catalog where active = true)::bigint as total_count,
    (select max(completed_at) from public.catalog_import_jobs where status = 'COMPLETED') as last_completed_import_at;
end;
$$;

revoke all on function public.get_catalog_index_meta()
  from public, anon, authenticated;
grant execute on function public.get_catalog_index_meta()
  to service_role;

notify pgrst, 'reload schema';
