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

const SEARCH_RESULT_LIMIT = 30;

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

function mapDbRows(
  rows: Array<{
    id: string;
    product_code: string;
    product_name: string;
    sale_price: number | null;
  }>
): { items: CatalogSearchItem[]; hasMore: boolean } {
  const hasMore = rows.length > SEARCH_RESULT_LIMIT;
  const items = rows.slice(0, SEARCH_RESULT_LIMIT).map((item) => ({
    id: item.id,
    productCode: item.product_code,
    productName: item.product_name,
    salePrice: item.sale_price,
  }));
  return { items, hasMore };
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
      return jsonResponse(
        { error: "Phiên đăng nhập không hợp lệ." },
        401
      );
    }

    const authMs = performance.now() - authStartedAt;

    if (request.nextUrl.searchParams.get("warmup") === "1") {
      void warmCatalogSearchIndex();
      return jsonResponse(
        { ok: true, warm: isCatalogIndexReady() },
        200,
        `auth;dur=${authMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`
      );
    }

    // 2. VALIDATE QUERY
    const query = (request.nextUrl.searchParams.get("q") || "")
      .trim()
      .toLowerCase();

    if (
      !query ||
      query.length < 2 ||
      query.length > 64 ||
      !/^[a-zA-Z0-9._/-]+$/.test(query)
    ) {
      return jsonResponse({ items: [], hasMore: false });
    }

    // 3. IN-MEMORY INDEX FAST PATH (< 5 ms)
    const memStartedAt = performance.now();
    const memResult = searchCatalogIndex(query, SEARCH_RESULT_LIMIT);

    if (memResult !== null) {
      const memMs = performance.now() - memStartedAt;
      const totalMs = performance.now() - startedAt;
      const serverTiming =
        `auth;dur=${authMs.toFixed(1)}, ` +
        `mem;dur=${memMs.toFixed(2)}, ` +
        `total;dur=${totalMs.toFixed(1)}`;

      return jsonResponse(
        {
          items: memResult.items,
          hasMore: memResult.hasMore,
          source: "memory",
        },
        200,
        serverTiming,
        { "X-Catalog-Search-Mode": "memory" }
      );
    }

    // 4. COLD-START DB FALLBACK (while background warmup runs)
    const isNumeric = /^\d+$/.test(query);
    const minFallbackLength = isNumeric ? 4 : 3;

    if (query.length < minFallbackLength) {
      return jsonResponse(
        {
          items: [],
          hasMore: true,
          warming: true,
          source: "warming",
        },
        200,
        `auth;dur=${authMs.toFixed(1)}, total;dur=${(performance.now() - startedAt).toFixed(1)}`,
        { "X-Catalog-Search-Mode": "warming" }
      );
    }

    const safeQuery = query.replace(/[\\%_]/g, "\\$&");
    const dbStartedAt = performance.now();

    // Try fast B-tree/prefix query first before falling back to contains.
    const { data: prefixData, error: prefixError } = await supabaseServer
      .from("product_catalog")
      .select("id, product_code, product_name, sale_price")
      .eq("active", true)
      .ilike("product_code", `${safeQuery}%`)
      .order("product_code", { ascending: true })
      .limit(SEARCH_RESULT_LIMIT + 1)
      .abortSignal(request.signal);

    if (prefixError) {
      throw prefixError;
    }

    let matchedRows = prefixData ?? [];

    if (matchedRows.length === 0 && query.length >= (isNumeric ? 5 : 3)) {
      const { data: containsData, error: containsError } = await supabaseServer
        .from("product_catalog")
        .select("id, product_code, product_name, sale_price")
        .eq("active", true)
        .ilike("product_code", `%${safeQuery}%`)
        .order("product_code", { ascending: true })
        .limit(SEARCH_RESULT_LIMIT + 1)
        .abortSignal(request.signal);

      if (containsError) {
        throw containsError;
      }

      matchedRows = containsData ?? [];
    }

    const dbMs = performance.now() - dbStartedAt;
    const mapped = mapDbRows(matchedRows);

    const serverTiming =
      `auth;dur=${authMs.toFixed(1)}, ` +
      `db;dur=${dbMs.toFixed(1)}, ` +
      `total;dur=${(performance.now() - startedAt).toFixed(1)}`;

    return jsonResponse(
      {
        items: mapped.items,
        hasMore: mapped.hasMore,
        warming: true,
        source: "db-fallback",
      },
      200,
      serverTiming,
      { "X-Catalog-Search-Mode": "db-fallback" }
    );
  } catch (error) {
    // Client đã hủy request thì không ghi nhận như lỗi hệ thống.
    if (request.signal.aborted) {
      return new Response(null, { status: 499 });
    }

    console.error("CATALOG_SEARCH_UNEXPECTED_ERROR:", error);

    return jsonResponse(
      { error: "Không thể tìm sản phẩm." },
      500
    );
  }
}