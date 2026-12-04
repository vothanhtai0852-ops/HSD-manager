-- Disable the legacy seven-day deletion job for products whose alerts were sent.
-- Keep the alert reset trigger: it only resets notification state on date edits.
drop function if exists public.cleanup_reported_products(integer);
drop index if exists public.idx_products_auto_cleanup;

comment on function public.reset_product_alert_on_key_date_change() is
'Reset alert state when manufacture_date, expiry_date, or reminder_date changes. Products are never auto-deleted.';
