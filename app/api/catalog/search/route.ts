import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

import { verifySessionToken } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase-server";
import {
  isCatalogIndexReady,
  searchCatalogIndex,
  warmCatalogSearchIndex,
  type CatalogSearchItem,
} from "@/lib/catalog-search-index";

const DEFAULT_SEARCH_LIMIT = 30;
const MAX_SEARCH_LIMIT = 30;
const DEFAULT_BATCH_LIMIT = 1000;
const MIN_BATCH_LIMIT = 500;
const MAX_BATCH_LIMIT = 1000;

function jsonResponse(
  body: unknown,
  status = 200,
  serverTiming?: string,
  extraHeaders?: Record<string, string>
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      ...(serverTiming ? { "Server-Timing": serverTiming } : {}),
      ...extraHeaders,
    },
  });
}

function clampSearchLimit(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_SEARCH_LIMIT);
}

function clampBatchLimit(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_BATCH_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(parsed), MIN_BATCH_LIMIT), MAX_BATCH_LIMIT);
}

function mapDbRows(
  rows: Array<{
    id: string;
    product_code: string;
    product_name: string;
    sale_price: number | null;
  }>,
  limit: number
): { items: CatalogSearchItem[]; hasMore: boolean } {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map((item) => ({
    id: item.id,
    productCode: item.product_code,
    productName: item.product_name,
    salePrice: item.sale_price === null ? null : Number(item.sale_price),
  }));
  return { items, hasMore };
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value
  );
}

export async function GET(request: NextRequest) {
  const startedAt = performance.now();

  try {
    // 1. AUTH
    const authStartedAt = performance.now();
    const cookieStore = await cookies();
    const token = cookieStore.get("hsd_session")?.value;

    if (!token) {
      return jsonResponse({ error: "Chưa đăng nhập." }, 401);
    }

    const session = await verifySessionToken(token);
    if (!session) {
      return jsonResponse({ error: "Phiên đăng nhập không hợp lệ." }, 401);
    }

    const authMs = performance.now() - authStartedAt;
    const params = request.nextUrl.searchParams;

    // 2. NON-BLOCKING WARMUP (backwards-compatible)
    if (params.get("warmup") === "1") {
      void warmCatalogSearchIndex();
      return jsonResponse(
        { ok: true, warm: isCatalogIndexReady() },
        200,
        `auth;dur=${authMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`
      );
    }

    // 3. METADATA ENDPOINT FOR INDEXEDDB TTL SYNC
    if (params.get("meta") === "1") {
      const dbStartedAt = performance.now();
      const { data: rpcData, error: rpcError } = await supabaseServer.rpc(
        "get_catalog_index_meta"
      );

      let totalCount = 0;
      let version: string | null = null;

      if (!rpcError && Array.isArray(rpcData) && rpcData[0]) {
        totalCount = Number(rpcData[0].total_count ?? 0);
        version =
          typeof rpcData[0].last_completed_import_at === "string"
            ? rpcData[0].last_completed_import_at
            : null;
      } else {
        const [{ count }, { data: latestJob }] = await Promise.all([
          supabaseServer
            .from("product_catalog")
            .select("id", { count: "exact", head: true })
            .eq("active", true),
          supabaseServer
            .from("catalog_import_jobs")
            .select("completed_at")
            .eq("status", "COMPLETED")
            .order("completed_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        totalCount = count ?? 0;
        version =
          typeof latestJob?.completed_at === "string"
            ? latestJob.completed_at
            : null;
      }

      const dbMs = performance.now() - dbStartedAt;
      return jsonResponse(
        { totalCount, version },
        200,
        `auth;dur=${authMs.toFixed(1)}, db;dur=${dbMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`
      );
    }

    // 4. KEYSET-PAGINATED BATCH ENDPOINT FOR PROGRESSIVE INDEXING (500–1000 rows)
    if (params.get("batch") === "1") {
      const batchLimit = clampBatchLimit(params.get("limit"));
      const rawAfterId = (params.get("afterId") || "").trim();
      const afterId = rawAfterId && isValidUuid(rawAfterId) ? rawAfterId : null;
      const dbStartedAt = performance.now();

      let rows: Array<{
        id: string;
        product_code: string;
        product_name: string;
        sale_price: number | null;
      }> = [];

      const { data: rpcRows, error: rpcError } = await supabaseServer.rpc(
        "get_catalog_index_batch",
        {
          p_after_id: afterId,
          p_limit: batchLimit,
        }
      );

      if (!rpcError && Array.isArray(rpcRows)) {
        rows = rpcRows;
      } else {
        let query = supabaseServer
          .from("product_catalog")
          .select("id, product_code, product_name, sale_price")
          .eq("active", true)
          .order("id", { ascending: true })
          .limit(batchLimit);

        if (afterId) {
          query = query.gt("id", afterId);
        }

        const { data, error } = await query.abortSignal(request.signal);
        if (error) {
          throw error;
        }
        rows = data ?? [];
      }

      const items: CatalogSearchItem[] = rows.map((row) => ({
        id: row.id,
        productCode: row.product_code,
        productName: row.product_name,
        salePrice: row.sale_price === null ? null : Number(row.sale_price),
      }));
      const hasMore = items.length >= batchLimit;
      const nextCursor = items.length > 0 ? items[items.length - 1].id : null;
      const dbMs = performance.now() - dbStartedAt;

      return jsonResponse(
        { items, hasMore, nextCursor },
        200,
        `auth;dur=${authMs.toFixed(1)}, db;dur=${dbMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`,
        { "X-Catalog-Search-Mode": "batch" }
      );
    }

    // 5. VALIDATE SEARCH QUERY
    const limit = clampSearchLimit(params.get("limit"));
    const query = (params.get("q") || "").trim().toLowerCase();

    if (!query || query.length < 2 || query.length > 64) {
      return jsonResponse({ items: [], hasMore: false });
    }

    // 6. FAST SERVER IN-MEMORY INDEX PATH (when warm)
    const memStartedAt = performance.now();
    const memResult = searchCatalogIndex(query, limit);

    if (memResult !== null) {
      const memMs = performance.now() - memStartedAt;
      const totalMs = performance.now() - startedAt;
      return jsonResponse(
        {
          items: memResult.items,
          hasMore: memResult.hasMore,
          source: "memory",
        },
        200,
        `auth;dur=${authMs.toFixed(1)}, mem;dur=${memMs.toFixed(2)}, total;dur=${totalMs.toFixed(1)}`,
        { "X-Catalog-Search-Mode": "memory" }
      );
    }

    // 7. SUPABASE RPC SEARCH (pg_trgm fuzzy + prefix + exact)
    const dbStartedAt = performance.now();
    const { data: rpcData, error: rpcError } = await supabaseServer.rpc(
      "search_catalog_rpc",
      {
        p_query: query,
        p_limit: limit + 1,
      }
    );

    if (!rpcError && Array.isArray(rpcData)) {
      const mapped = mapDbRows(rpcData, limit);
      const dbMs = performance.now() - dbStartedAt;
      return jsonResponse(
        {
          items: mapped.items,
          hasMore: mapped.hasMore,
          warming: false,
          source: "rpc-pg_trgm",
        },
        200,
        `auth;dur=${authMs.toFixed(1)}, db;dur=${dbMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`,
        { "X-Catalog-Search-Mode": "rpc-pg_trgm" }
      );
    }

    // 8. SAFE FALLBACK (if migration 018 has not been applied yet)
    const safeQuery = query.replace(/[\\%_]/g, "\\$&");
    const { data: prefixData, error: prefixError } = await supabaseServer
      .from("product_catalog")
      .select("id, product_code, product_name, sale_price")
      .eq("active", true)
      .ilike("product_code", `${safeQuery}%`)
      .order("product_code", { ascending: true })
      .limit(limit + 1)
      .abortSignal(request.signal);

    if (prefixError) {
      throw prefixError;
    }

    let matchedRows = prefixData ?? [];
    if (matchedRows.length === 0 && query.length >= 3) {
      const { data: containsData, error: containsError } = await supabaseServer
        .from("product_catalog")
        .select("id, product_code, product_name, sale_price")
        .eq("active", true)
        .ilike("product_code", `%${safeQuery}%`)
        .order("product_code", { ascending: true })
        .limit(limit + 1)
        .abortSignal(request.signal);

      if (containsError) {
        throw containsError;
      }
      matchedRows = containsData ?? [];
    }

    const dbMs = performance.now() - dbStartedAt;
    const mapped = mapDbRows(matchedRows, limit);

    return jsonResponse(
      {
        items: mapped.items,
        hasMore: mapped.hasMore,
        warming: true,
        source: "db-fallback",
      },
      200,
      `auth;dur=${authMs.toFixed(1)}, db;dur=${dbMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`,
      { "X-Catalog-Search-Mode": "db-fallback" }
    );
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    console.error("CATALOG_SEARCH_UNEXPECTED_ERROR:", error);
    return jsonResponse({ error: "Không thể tìm sản phẩm." }, 500);
  }
}
