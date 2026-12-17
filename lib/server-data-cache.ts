import { supabaseServer } from "@/lib/supabase-server";
import { getCatalogIndexCount } from "@/lib/catalog-search-index";

export type CachedUser = {
  id: string;
  username: string;
  display_name: string | null;
  role: "ADMIN" | "MANAGER" | "USER" | "WAREHOUSE";
  active: boolean;
};

export type CachedAlertConfig = {
  user_id: string | null;
  threshold_percent: number;
};

type CacheEntry<T> = {
  value: T;
  savedAt: number;
};

type ServerCacheState = {
  usersById: Map<string, CacheEntry<CachedUser | null>>;
  userPromises: Map<string, Promise<CachedUser | null>>;
  userGeneration: number;

  alertConfigs: CacheEntry<CachedAlertConfig[]> | null;
  alertConfigsPromise: Promise<CachedAlertConfig[]> | null;

  catalogCount: CacheEntry<number> | null;
  catalogCountPromise: Promise<number> | null;
  catalogCountGeneration: number;

  productsDatasets: Map<string, CacheEntry<unknown>>;
  productsDatasetPromises: Map<string, Promise<unknown>>;
  productsGeneration: number;

  usersLists: Map<string, CacheEntry<unknown>>;
  usersListPromises: Map<string, Promise<unknown>>;
  usersListGeneration: number;
};

const USER_TTL_MS = 30_000;
const ALERT_CONFIG_TTL_MS = 60_000;
const CATALOG_COUNT_TTL_MS = 60_000;
const DATASET_TTL_MS = 30_000;

const globalCache = globalThis as typeof globalThis & {
  __hsdServerDataCache?: ServerCacheState;
};

function getCacheState(): ServerCacheState {
  if (!globalCache.__hsdServerDataCache) {
    globalCache.__hsdServerDataCache = {
      usersById: new Map(),
      userPromises: new Map(),
      userGeneration: 0,
      alertConfigs: null,
      alertConfigsPromise: null,
      catalogCount: null,
      catalogCountPromise: null,
      catalogCountGeneration: 0,
      productsDatasets: new Map(),
      productsDatasetPromises: new Map(),
      productsGeneration: 0,
      usersLists: new Map(),
      usersListPromises: new Map(),
      usersListGeneration: 0,
    };
  }
  return globalCache.__hsdServerDataCache;
}

export async function getCachedUserById(
  userId: string
): Promise<CachedUser | null> {
  const state = getCacheState();
  const now = Date.now();
  const cached = state.usersById.get(userId);

  if (cached && now - cached.savedAt < USER_TTL_MS) {
    return cached.value;
  }

  const inflight = state.userPromises.get(userId);
  if (inflight) {
    return inflight;
  }

  const startGen = state.userGeneration;
  const promise = (async () => {
    const { data, error } = await supabaseServer
      .from("users")
      .select("id, username, display_name, role, active")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    const user = (data as CachedUser | null) ?? null;
    if (state.userGeneration === startGen) {
      state.usersById.set(userId, { value: user, savedAt: Date.now() });
    }
    return user;
  })().finally(() => {
    if (state.userPromises.get(userId) === promise) {
      state.userPromises.delete(userId);
    }
  });

  state.userPromises.set(userId, promise);
  return promise;
}

export async function getCachedAlertConfigs(): Promise<CachedAlertConfig[]> {
  const state = getCacheState();
  const now = Date.now();

  if (
    state.alertConfigs &&
    now - state.alertConfigs.savedAt < ALERT_CONFIG_TTL_MS
  ) {
    return state.alertConfigs.value;
  }

  if (state.alertConfigsPromise) {
    return state.alertConfigsPromise;
  }

  const promise = (async () => {
    const { data, error } = await supabaseServer
      .from("alert_configs")
      .select("user_id, threshold_percent")
      .eq("active", true);

    if (error) {
      throw error;
    }

    const configs = (data ?? []) as CachedAlertConfig[];
    state.alertConfigs = { value: configs, savedAt: Date.now() };
    return configs;
  })().finally(() => {
    if (state.alertConfigsPromise === promise) {
      state.alertConfigsPromise = null;
    }
  });

  state.alertConfigsPromise = promise;
  return promise;
}

export async function getCachedCatalogActiveCount(): Promise<number> {
  const indexCount = getCatalogIndexCount();
  if (indexCount !== null) {
    return indexCount;
  }

  const state = getCacheState();
  const now = Date.now();
  if (
    state.catalogCount &&
    now - state.catalogCount.savedAt < CATALOG_COUNT_TTL_MS
  ) {
    return state.catalogCount.value;
  }

  if (state.catalogCountPromise) {
    return state.catalogCountPromise;
  }

  const startGen = state.catalogCountGeneration;
  const promise = (async () => {
    const { count, error } = await supabaseServer
      .from("product_catalog")
      .select("id", { count: "exact", head: true });

    if (error) {
      throw error;
    }

    const value = count ?? 0;
    if (state.catalogCountGeneration === startGen) {
      state.catalogCount = { value, savedAt: Date.now() };
    }
    return value;
  })().finally(() => {
    if (state.catalogCountPromise === promise) {
      state.catalogCountPromise = null;
    }
  });

  state.catalogCountPromise = promise;
  return promise;
}

export function invalidateCatalogCountCache(): void {
  const state = getCacheState();
  state.catalogCountGeneration += 1;
  state.catalogCount = null;
  state.catalogCountPromise = null;
}

export async function getCachedProductsDataset<T>(
  scopeKey: string,
  loader: () => Promise<T>
): Promise<{ data: T; cacheHit: boolean }> {
  const state = getCacheState();
  const now = Date.now();
  const cached = state.productsDatasets.get(scopeKey) as
    | CacheEntry<T>
    | undefined;

  if (cached && now - cached.savedAt < DATASET_TTL_MS) {
    return { data: cached.value, cacheHit: true };
  }

  const inflight = state.productsDatasetPromises.get(scopeKey) as
    | Promise<T>
    | undefined;
  if (inflight) {
    return { data: await inflight, cacheHit: false };
  }

  const startGen = state.productsGeneration;
  const promise = loader()
    .then((result) => {
      if (state.productsGeneration === startGen) {
        state.productsDatasets.set(scopeKey, {
          value: result,
          savedAt: Date.now(),
        });
      }
      return result;
    })
    .finally(() => {
      if (state.productsDatasetPromises.get(scopeKey) === promise) {
        state.productsDatasetPromises.delete(scopeKey);
      }
    });

  state.productsDatasetPromises.set(scopeKey, promise);
  return { data: await promise, cacheHit: false };
}

export function invalidateProductsDatasetCache(): void {
  const state = getCacheState();
  state.productsGeneration += 1;
  state.productsDatasets.clear();
  state.productsDatasetPromises.clear();
}

export async function getCachedUsersList<T>(
  scopeKey: string,
  loader: () => Promise<T>
): Promise<{ data: T; cacheHit: boolean }> {
  const state = getCacheState();
  const now = Date.now();
  const cached = state.usersLists.get(scopeKey) as CacheEntry<T> | undefined;

  if (cached && now - cached.savedAt < DATASET_TTL_MS) {
    return { data: cached.value, cacheHit: true };
  }

  const inflight = state.usersListPromises.get(scopeKey) as
    | Promise<T>
    | undefined;
  if (inflight) {
    return { data: await inflight, cacheHit: false };
  }

  const startGen = state.usersListGeneration;
  const promise = loader()
    .then((result) => {
      if (state.usersListGeneration === startGen) {
        state.usersLists.set(scopeKey, {
          value: result,
          savedAt: Date.now(),
        });
      }
      return result;
    })
    .finally(() => {
      if (state.usersListPromises.get(scopeKey) === promise) {
        state.usersListPromises.delete(scopeKey);
      }
    });

  state.usersListPromises.set(scopeKey, promise);
  return { data: await promise, cacheHit: false };
}

export function invalidateUserCaches(userId?: string): void {
  const state = getCacheState();
  state.userGeneration += 1;
  if (userId) {
    state.usersById.delete(userId);
    state.userPromises.delete(userId);
  } else {
    state.usersById.clear();
    state.userPromises.clear();
  }
  state.usersListGeneration += 1;
  state.usersLists.clear();
  state.usersListPromises.clear();
  invalidateProductsDatasetCache();
}
