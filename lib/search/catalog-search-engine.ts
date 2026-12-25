"use client";

import MiniSearch from "minisearch";
import {
  clearCatalogCache,
  putCatalogBatch,
  readAllCatalogItemsInBatches,
  readIndexMeta,
  writeIndexMeta,
} from "./indexeddb-cache";
import {
  SEARCH_CONFIG,
  type CatalogIndexMeta,
  type SearchCatalogItem,
  type SearchEngineState,
  type SearchResponse,
} from "./types";

type IndexedDoc = {
  id: string;
  productCode: string;
  productName: string;
  salePrice: number | null;
};

type StateListener = (state: SearchEngineState) => void;

type ServerQueryCacheEntry = {
  items: SearchCatalogItem[];
  hasMore: boolean;
  savedAt: number;
};

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 50 });
      return;
    }
    setTimeout(resolve, 0);
  });
}

function createMiniSearch(): MiniSearch<IndexedDoc> {
  return new MiniSearch<IndexedDoc>({
    fields: ["productCode", "productName"],
    storeFields: ["id", "productCode", "productName", "salePrice"],
    idField: "id",
    searchOptions: {
      boost: { productCode: 3, productName: 1 },
      prefix: true,
      fuzzy: 0.2,
      combineWith: "AND",
    },
    tokenize: (text) =>
      text
        .toLowerCase()
        .split(/[\s._/-]+/)
        .filter(Boolean),
    processTerm: (term) => term.toLowerCase(),
  });
}

function rankExactAndPrefix(
  items: SearchCatalogItem[],
  normalizedQuery: string,
  limit: number
): { items: SearchCatalogItem[]; hasMore: boolean } {
  const exact: SearchCatalogItem[] = [];
  const prefix: SearchCatalogItem[] = [];
  const rest: SearchCatalogItem[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const codeLower = item.productCode.trim().toLowerCase();
    if (codeLower === normalizedQuery) {
      exact.push(item);
    } else if (codeLower.startsWith(normalizedQuery)) {
      prefix.push(item);
    } else {
      rest.push(item);
    }
  }

  const combined = [...exact, ...prefix, ...rest];
  return {
    items: combined.slice(0, limit),
    hasMore: combined.length > limit,
  };
}

class SharedCatalogSearchEngine {
  private miniSearch: MiniSearch<IndexedDoc> = createMiniSearch();
  private exactCodeMap = new Map<string, SearchCatalogItem>();
  private state: SearchEngineState = {
    status: "idle",
    loadedCount: 0,
    totalCount: null,
    lastSyncedAt: null,
    version: null,
    error: null,
  };
  private listeners = new Set<StateListener>();
  private indexingPromise: Promise<void> | null = null;
  private generation = 0;
  private serverQueryCache = new Map<string, ServerQueryCacheEntry>();
  private broadcastBound = false;

  private bindInvalidationEvents() {
    if (this.broadcastBound || typeof window === "undefined") return;
    this.broadcastBound = true;

    window.addEventListener(SEARCH_CONFIG.CACHE_INVALIDATE_EVENT, () => {
      void this.invalidateAndRefresh(true);
    });
  }

  private emitState(patch: Partial<SearchEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  public getState(): SearchEngineState {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public isLocalReady(): boolean {
    return this.state.status === "ready" && this.state.loadedCount > 0;
  }

  /**
   * Starts non-blocking background progressive indexing:
   * 1. Checks IndexedDB metadata & TTL (5 min).
   * 2. Hydrates MiniSearch from IndexedDB in batches of 500–1000 if fresh.
   * 3. Otherwise fetches keyset-paginated batches from server RPC endpoint
   *    and persists incrementally to IndexedDB without blocking the UI.
   */
  public startBackgroundIndexing(): void {
    if (typeof window === "undefined") return;
    this.bindInvalidationEvents();

    if (this.indexingPromise) return;

    const now = Date.now();
    if (
      this.state.status === "ready" &&
      this.state.lastSyncedAt !== null &&
      now - this.state.lastSyncedAt < SEARCH_CONFIG.CACHE_TTL_MS
    ) {
      return;
    }

    const run = this.runProgressiveIndexing().finally(() => {
      this.indexingPromise = null;
    });
    this.indexingPromise = run;
  }

  private async fetchRemoteMeta(): Promise<CatalogIndexMeta | null> {
    try {
      const res = await fetch("/api/catalog/search?meta=1", {
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      return {
        totalCount: Number(data.totalCount ?? 0),
        version: typeof data.version === "string" ? data.version : null,
      };
    } catch {
      return null;
    }
  }

  private addBatchToMemory(items: SearchCatalogItem[]) {
    const newDocs: IndexedDoc[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const codeKey = item.productCode.trim().toLowerCase();
      if (codeKey) {
        this.exactCodeMap.set(codeKey, item);
      }
      if (!this.miniSearch.has(item.id)) {
        newDocs.push(item);
      }
    }
    if (newDocs.length > 0) {
      this.miniSearch.addAll(newDocs);
    }
  }

  private async runProgressiveIndexing(): Promise<void> {
    const startGen = this.generation;
    const isStale = () => this.generation !== startGen;

    this.emitState({ status: "loading", error: null });

    try {
      const [localMeta, remoteMeta] = await Promise.all([
        readIndexMeta(),
        this.fetchRemoteMeta(),
      ]);

      if (isStale()) return;

      const now = Date.now();
      const cacheIsFresh =
        localMeta !== null &&
        localMeta.complete &&
        now - localMeta.savedAt < SEARCH_CONFIG.CACHE_TTL_MS &&
        (!remoteMeta ||
          (remoteMeta.totalCount === localMeta.totalCount &&
            remoteMeta.version === localMeta.version));

      // Fast path: hydrate MiniSearch progressively from IndexedDB
      if (cacheIsFresh && localMeta) {
        this.miniSearch = createMiniSearch();
        this.exactCodeMap.clear();
        let loaded = 0;

        await readAllCatalogItemsInBatches(
          SEARCH_CONFIG.INDEX_BATCH_SIZE,
          async (chunk) => {
            if (isStale()) return;
            this.addBatchToMemory(chunk);
            loaded += chunk.length;
            this.emitState({
              loadedCount: loaded,
              totalCount: localMeta.totalCount,
            });
            await yieldToBrowser();
          },
          isStale
        );

        if (isStale()) return;

        this.emitState({
          status: "ready",
          loadedCount: loaded,
          totalCount: localMeta.totalCount,
          lastSyncedAt: localMeta.savedAt,
          version: localMeta.version,
          error: null,
        });
        return;
      }

      // Fresh build from keyset-paginated server batches (500–1000 rows/batch)
      await clearCatalogCache();
      if (isStale()) return;

      this.miniSearch = createMiniSearch();
      this.exactCodeMap.clear();

      let afterId: string | null = null;
      let loaded = 0;
      const totalCount = remoteMeta?.totalCount ?? null;
      const version = remoteMeta?.version ?? null;

      while (!isStale()) {
        const params = new URLSearchParams({
          batch: "1",
          limit: String(SEARCH_CONFIG.INDEX_BATCH_SIZE),
        });
        if (afterId) {
          params.set("afterId", afterId);
        }

        const res = await fetch(`/api/catalog/search?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Không thể tải batch dữ liệu chỉ mục.");
        }

        const payload = await res.json();
        if (isStale()) return;

        const items: SearchCatalogItem[] = Array.isArray(payload.items)
          ? payload.items
          : [];

        if (items.length === 0) {
          break;
        }

        this.addBatchToMemory(items);
        await putCatalogBatch(items);

        loaded += items.length;
        afterId =
          typeof payload.nextCursor === "string"
            ? payload.nextCursor
            : items[items.length - 1].id;

        this.emitState({
          loadedCount: loaded,
          totalCount,
        });

        await writeIndexMeta({
          key: "catalog",
          savedAt: Date.now(),
          totalCount: totalCount ?? loaded,
          version,
          lastCursorId: afterId,
          complete: false,
          loadedCount: loaded,
        });

        if (!payload.hasMore || items.length < SEARCH_CONFIG.INDEX_BATCH_SIZE) {
          break;
        }

        await yieldToBrowser();
      }

      if (isStale()) return;

      const syncedAt = Date.now();
      await writeIndexMeta({
        key: "catalog",
        savedAt: syncedAt,
        totalCount: loaded,
        version,
        lastCursorId: afterId,
        complete: true,
        loadedCount: loaded,
      });

      this.emitState({
        status: "ready",
        loadedCount: loaded,
        totalCount: loaded,
        lastSyncedAt: syncedAt,
        version,
        error: null,
      });
    } catch (err) {
      if (isStale()) return;
      this.emitState({
        status: "error",
        error: err instanceof Error ? err.message : "Lỗi xây dựng chỉ mục.",
      });
    }
  }

  /**
   * Synchronizes cache after catalog/data mutations.
   * Clears IndexedDB & in-memory state and optionally restarts background sync.
   */
  public async invalidateAndRefresh(restart = true): Promise<void> {
    this.generation += 1;
    this.indexingPromise = null;
    this.miniSearch = createMiniSearch();
    this.exactCodeMap.clear();
    this.serverQueryCache.clear();
    this.emitState({
      status: "idle",
      loadedCount: 0,
      totalCount: null,
      lastSyncedAt: null,
      version: null,
      error: null,
    });
    await clearCatalogCache();
    if (restart) {
      this.startBackgroundIndexing();
    }
  }

  /**
   * Executes a local MiniSearch query (p95 target ≤ 30ms).
   * Returns null if local index is not yet ready.
   */
  public searchLocal(
    rawQuery: string,
    limit: number = SEARCH_CONFIG.DEFAULT_RESULT_LIMIT
  ): SearchResponse | null {
    if (!this.isLocalReady()) {
      return null;
    }

    const query = rawQuery.trim().toLowerCase();
    if (query.length < SEARCH_CONFIG.MIN_QUERY_LENGTH) {
      return {
        items: [],
        hasMore: false,
        source: "local",
        durationMs: 0,
        indexReady: true,
        indexProgress: {
          loaded: this.state.loadedCount,
          total: this.state.totalCount,
          complete: this.state.status === "ready",
        },
      };
    }

    const startedAt = performance.now();
    const candidates: SearchCatalogItem[] = [];

    const exact = this.exactCodeMap.get(query);
    if (exact) {
      candidates.push(exact);
    }

    const miniResults = this.miniSearch.search(query, {
      boost: { productCode: 3, productName: 1 },
      prefix: true,
      fuzzy: query.length >= 3 ? 0.2 : false,
      combineWith: "AND",
    });

    for (let i = 0; i < miniResults.length && candidates.length < limit * 2; i += 1) {
      const hit = miniResults[i];
      candidates.push({
        id: String(hit.id),
        productCode: String(hit.productCode ?? ""),
        productName: String(hit.productName ?? ""),
        salePrice: typeof hit.salePrice === "number" ? hit.salePrice : null,
      });
    }

    const ranked = rankExactAndPrefix(candidates, query, limit);
    const durationMs = performance.now() - startedAt;

    return {
      items: ranked.items,
      hasMore: ranked.hasMore,
      source: "local",
      durationMs,
      indexReady: true,
      indexProgress: {
        loaded: this.state.loadedCount,
        total: this.state.totalCount,
        complete: this.state.status === "ready",
      },
    };
  }

  /**
   * Unified search entry point:
   * 1. Prioritizes Local Search (MiniSearch) when index is ready.
   * 2. Falls back immediately to Server Search (Supabase pg_trgm RPC) when cold.
   * 3. Checks short-TTL query cache for repeated fallback queries.
   * 4. Uses AbortSignal so stale requests never overwrite newer results.
   */
  public async search(
    rawQuery: string,
    options?: {
      limit?: number;
      signal?: AbortSignal;
      forceServer?: boolean;
    }
  ): Promise<SearchResponse> {
    const query = rawQuery.trim().toLowerCase();
    const limit = options?.limit ?? SEARCH_CONFIG.DEFAULT_RESULT_LIMIT;

    if (query.length < SEARCH_CONFIG.MIN_QUERY_LENGTH) {
      return {
        items: [],
        hasMore: false,
        source: this.isLocalReady() ? "local" : "server",
        durationMs: 0,
        indexReady: this.isLocalReady(),
        indexProgress: {
          loaded: this.state.loadedCount,
          total: this.state.totalCount,
          complete: this.state.status === "ready",
        },
      };
    }

    // 1. Prioritize Local Search when index is ready
    if (!options?.forceServer) {
      const localResult = this.searchLocal(query, limit);
      if (localResult !== null) {
        return localResult;
      }
    }

    // 2. Check in-memory server query cache (TTL 5 min)
    const cached = this.serverQueryCache.get(query);
    if (cached && Date.now() - cached.savedAt < SEARCH_CONFIG.CACHE_TTL_MS) {
      const ranked = rankExactAndPrefix(cached.items, query, limit);
      return {
        items: ranked.items,
        hasMore: cached.hasMore || ranked.hasMore,
        source: "cache",
        durationMs: 0,
        indexReady: this.isLocalReady(),
        indexProgress: {
          loaded: this.state.loadedCount,
          total: this.state.totalCount,
          complete: this.state.status === "ready",
        },
      };
    }

    // 3. Server Fallback (Supabase RPC pg_trgm)
    const startedAt = performance.now();
    const response = await fetch(
      `/api/catalog/search?q=${encodeURIComponent(query)}&limit=${limit}`,
      {
        signal: options?.signal,
        cache: "no-store",
      }
    );

    if (!response.ok) {
      throw new Error("Không thể tra cứu mã sản phẩm.");
    }

    const data = await response.json();
    const items: SearchCatalogItem[] = Array.isArray(data.items) ? data.items : [];
    const hasMore = Boolean(data.hasMore);

    if (this.serverQueryCache.size >= 200) {
      const oldestKey = this.serverQueryCache.keys().next().value;
      if (oldestKey !== undefined) this.serverQueryCache.delete(oldestKey);
    }
    this.serverQueryCache.set(query, {
      items,
      hasMore,
      savedAt: Date.now(),
    });

    const ranked = rankExactAndPrefix(items, query, limit);
    return {
      items: ranked.items,
      hasMore: hasMore || ranked.hasMore,
      source: "server",
      durationMs: performance.now() - startedAt,
      indexReady: this.isLocalReady(),
      indexProgress: {
        loaded: this.state.loadedCount,
        total: this.state.totalCount,
        complete: this.state.status === "ready",
      },
    };
  }
}

let singletonEngine: SharedCatalogSearchEngine | null = null;

/**
 * Returns the single shared Search Engine instance across all modules.
 */
export function getSharedSearchEngine(): SharedCatalogSearchEngine {
  if (!singletonEngine) {
    singletonEngine = new SharedCatalogSearchEngine();
  }
  return singletonEngine;
}

export function notifySearchCacheInvalidated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SEARCH_CONFIG.CACHE_INVALIDATE_EVENT));
}
