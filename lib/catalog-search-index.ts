import { supabaseServer } from "@/lib/supabase-server";

export type CatalogSearchItem = {
  id: string;
  productCode: string;
  productName: string;
  salePrice: number | null;
};

type IndexedCatalogEntry = {
  item: CatalogSearchItem;
  codeLower: string;
};

type CatalogIndexState = {
  entries: IndexedCatalogEntry[];
  exactMap: Map<string, CatalogSearchItem>;
  loadedAt: number;
  loadingPromise: Promise<void> | null;
  lastErrorAt: number;
  generation: number;
};

const INDEX_TTL_MS = 5 * 60 * 1000;
const ERROR_BACKOFF_MS = 15 * 1000;
const PAGE_SIZE = 1000;
const LOAD_CONCURRENCY = 12;

const globalState = globalThis as typeof globalThis & {
  __hsdCatalogIndexState?: CatalogIndexState;
};

function getState(): CatalogIndexState {
  if (!globalState.__hsdCatalogIndexState) {
    globalState.__hsdCatalogIndexState = {
      entries: [],
      exactMap: new Map(),
      loadedAt: 0,
      loadingPromise: null,
      lastErrorAt: 0,
      generation: 0,
    };
  }
  return globalState.__hsdCatalogIndexState;
}

function findPrefixStart(entries: IndexedCatalogEntry[], prefix: string): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (entries[mid].codeLower < prefix) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

async function loadCatalogIndexFromDb(): Promise<void> {
  const state = getState();
  const startGeneration = state.generation;

  try {
    const { count, error: countError } = await supabaseServer
      .from("product_catalog")
      .select("id", { count: "exact", head: true })
      .eq("active", true);

    if (countError) {
      throw countError;
    }

    const totalRows = count ?? 0;
    if (totalRows === 0) {
      state.entries = [];
      state.exactMap = new Map();
      state.loadedAt = Date.now();
      state.lastErrorAt = 0;
      return;
    }

    const totalPages = Math.ceil(totalRows / PAGE_SIZE);
    const pageResults: IndexedCatalogEntry[][] = new Array(totalPages);
    let nextPage = 0;

    async function worker() {
      while (nextPage < totalPages) {
        const pageIndex = nextPage++;
        const from = pageIndex * PAGE_SIZE;
        const to = from + PAGE_SIZE - 1;

        const { data, error } = await supabaseServer
          .from("product_catalog")
          .select("id, product_code, product_name, sale_price")
          .eq("active", true)
          .order("id", { ascending: true })
          .range(from, to);

        if (error) {
          throw error;
        }

        const chunk: IndexedCatalogEntry[] = [];
        for (const row of data ?? []) {
          const code = typeof row.product_code === "string" ? row.product_code : "";
          const codeLower = code.trim().toLowerCase();
          if (!codeLower) continue;

          chunk.push({
            codeLower,
            item: {
              id: row.id,
              productCode: code,
              productName: row.product_name ?? "",
              salePrice: row.sale_price ?? null,
            },
          });
        }
        pageResults[pageIndex] = chunk;
      }
    }

    const workerCount = Math.min(LOAD_CONCURRENCY, totalPages);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const entries: IndexedCatalogEntry[] = [];
    for (const chunk of pageResults) {
      if (!chunk) continue;
      for (let i = 0; i < chunk.length; i += 1) {
        entries.push(chunk[i]);
      }
    }

    entries.sort((a, b) =>
      a.codeLower < b.codeLower ? -1 : a.codeLower > b.codeLower ? 1 : 0
    );

    const exactMap = new Map<string, CatalogSearchItem>();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!exactMap.has(entry.codeLower)) {
        exactMap.set(entry.codeLower, entry.item);
      }
    }

    if (state.generation !== startGeneration) {
      return;
    }

    state.entries = entries;
    state.exactMap = exactMap;
    state.loadedAt = Date.now();
    state.lastErrorAt = 0;
  } catch (error) {
    state.lastErrorAt = Date.now();
    console.error("CATALOG_INDEX_WARMUP_ERROR:", error);
  }
}

export function isCatalogIndexReady(): boolean {
  return getState().loadedAt > 0;
}

export function getCatalogIndexCount(): number | null {
  const state = getState();
  return state.loadedAt > 0 ? state.entries.length : null;
}

/**
 * Triggers a non-blocking background load/refresh of the active product catalog
 * when the in-memory index is missing or past its TTL.
 */
export function warmCatalogSearchIndex(): Promise<void> {
  const state = getState();
  const now = Date.now();

  if (state.loadingPromise) {
    return state.loadingPromise;
  }

  if (state.loadedAt > 0 && now - state.loadedAt < INDEX_TTL_MS) {
    return Promise.resolve();
  }

  if (state.lastErrorAt > 0 && now - state.lastErrorAt < ERROR_BACKOFF_MS) {
    return Promise.resolve();
  }

  const promise = loadCatalogIndexFromDb().finally(() => {
    if (state.loadingPromise === promise) {
      state.loadingPromise = null;
    }
  });
  state.loadingPromise = promise;
  return promise;
}

/**
 * Clears the in-memory index after catalog mutations so removed or renamed items
 * are never served from stale memory.
 */
export function invalidateCatalogSearchIndex(): void {
  const state = getState();
  state.generation += 1;
  state.entries = [];
  state.exactMap = new Map();
  state.loadedAt = 0;
  state.lastErrorAt = 0;
  state.loadingPromise = null;
}

/**
 * Searches the in-memory catalog index prioritizing exact match, then sorted
 * prefix matches (O(log N)), then substring matches. Returns null when cold.
 */
export function searchCatalogIndex(
  normalizedQuery: string,
  limit = 30
): { items: CatalogSearchItem[]; hasMore: boolean } | null {
  const state = getState();
  const now = Date.now();

  if (state.loadedAt === 0 || now - state.loadedAt >= INDEX_TTL_MS) {
    void warmCatalogSearchIndex();
  }

  if (state.loadedAt === 0) {
    return null;
  }

  const { entries, exactMap } = state;
  const results: CatalogSearchItem[] = [];
  const seenIds = new Set<string>();

  const exact = exactMap.get(normalizedQuery);
  if (exact) {
    results.push(exact);
    seenIds.add(exact.id);
  }

  const prefixStart = findPrefixStart(entries, normalizedQuery);
  for (let i = prefixStart; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry.codeLower.startsWith(normalizedQuery)) {
      break;
    }
    if (!seenIds.has(entry.item.id)) {
      results.push(entry.item);
      seenIds.add(entry.item.id);
      if (results.length > limit) {
        return { items: results.slice(0, limit), hasMore: true };
      }
    }
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (seenIds.has(entry.item.id)) {
      continue;
    }
    if (entry.codeLower.includes(normalizedQuery)) {
      results.push(entry.item);
      seenIds.add(entry.item.id);
      if (results.length > limit) {
        return { items: results.slice(0, limit), hasMore: true };
      }
    }
  }

  return {
    items: results,
    hasMore: false,
  };
}
