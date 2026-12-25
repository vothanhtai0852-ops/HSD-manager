export type SearchCatalogItem = {
  id: string;
  productCode: string;
  productName: string;
  salePrice: number | null;
};

export type SearchResultSource = "local" | "server" | "cache";

export type SearchResponse = {
  items: SearchCatalogItem[];
  hasMore: boolean;
  source: SearchResultSource;
  durationMs: number;
  indexReady: boolean;
  indexProgress: {
    loaded: number;
    total: number | null;
    complete: boolean;
  };
};

export type SearchEngineState = {
  status: "idle" | "loading" | "ready" | "error";
  loadedCount: number;
  totalCount: number | null;
  lastSyncedAt: number | null;
  version: string | null;
  error: string | null;
};

export type CatalogIndexMeta = {
  totalCount: number;
  version: string | null;
};

export const SEARCH_CONFIG = {
  /** Debounce delay in ms for search inputs (spec: 120ms) */
  DEBOUNCE_MS: 120,
  /** Persistent IndexedDB cache TTL in ms (spec: 5 minutes) */
  CACHE_TTL_MS: 5 * 60 * 1000,
  /** Batch size for progressive background indexing (spec: 500–1000) */
  INDEX_BATCH_SIZE: 1000,
  /** Default number of search results returned (spec: 20–30) */
  DEFAULT_RESULT_LIMIT: 30,
  /** Minimum query length to trigger search */
  MIN_QUERY_LENGTH: 2,
  /** IndexedDB database name & version */
  IDB_NAME: "hsd_shared_search_db",
  IDB_VERSION: 1,
  IDB_STORE_ITEMS: "catalog_items",
  IDB_STORE_META: "engine_meta",
  /** Cross-tab / same-tab cache invalidation event */
  CACHE_INVALIDATE_EVENT: "hsd:search-cache-invalidated",
} as const;
