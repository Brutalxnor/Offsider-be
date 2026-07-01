/**
 * CacheService — TTL-aware in-memory cache with optional disk persistence.
 *
 * Persistence strategy:
 *  - On a real server (VPS, local): reads/writes a JSON file on disk so the
 *    cache survives process restarts.
 *  - On Vercel / read-only serverless: disk I/O is silently skipped. The cache
 *    still works in-memory for the lifetime of the function instance.
 *
 * All public methods are async so callers never need to change when the
 * persistence strategy changes.
 */

import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CacheEntry<T = unknown> {
  data: T;
  createdAt: number; // Unix ms
  expiresAt: number; // Unix ms  (0 = never expires)
}

type CacheStore = Record<string, CacheEntry>;

// ── Constants ─────────────────────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Default TTL: 5 minutes */
const DEFAULT_TTL_MS = 5 * 60 * 1_000;

/** How often the background sweep runs (10 minutes). */
const SWEEP_INTERVAL_MS = 10 * 60 * 1_000;

/**
 * Detect serverless / read-only filesystem environments (Vercel, AWS Lambda …).
 * On these platforms we skip all disk I/O — the cache is in-memory only.
 */
const IS_SERVERLESS =
  process.env.VERCEL === "1" ||
  process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined ||
  process.env.LAMBDA_TASK_ROOT !== undefined;

// ── CacheService ──────────────────────────────────────────────────────────────

class CacheService {
  private static _instance: CacheService | null = null;

  private readonly filePath: string;
  private readonly tmpPath: string;
  private store: CacheStore = {};

  /** True once load() has completed — prevents double-load. */
  private loaded = false;

  /** Serialised async flush queue — at most one pending write at a time. */
  private flushPromise: Promise<void> = Promise.resolve();

  private constructor(filePath: string) {
    this.filePath = filePath;
    this.tmpPath = filePath + ".tmp";
  }

  static getInstance(filePath?: string): CacheService {
    if (!CacheService._instance) {
      const resolved = filePath ?? join(__dirname, "cache.json");
      CacheService._instance = new CacheService(resolved);
    }
    return CacheService._instance;
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  /**
   * load() must be called once at server startup BEFORE handling requests.
   * On serverless environments it is a no-op (cache starts empty each cold start).
   */
  async load(): Promise<void> {
    if (this.loaded) return;

    if (IS_SERVERLESS) {
      console.log("[cache] Serverless environment detected — in-memory only.");
      this.loaded = true;
      this.startSweep();
      return;
    }

    await this.ensureDir();

    if (!existsSync(this.filePath)) {
      console.log("[cache] File not found — starting with empty cache.");
      this.loaded = true;
      this.startSweep();
      return;
    }

    try {
      const raw = await readFile(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as CacheStore;

      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.store = parsed;
        console.log(
          `[cache] Loaded ${Object.keys(this.store).length} entries from disk.`
        );
      } else {
        console.warn("[cache] Cache file has unexpected format — resetting.");
        this.store = {};
      }
    } catch {
      console.warn("[cache] Corrupted cache file — resetting.");
      this.store = {};
    }

    this.loaded = true;
    this.startSweep();
  }

  // ── Core API ────────────────────────────────────────────────────────────────

  /** Retrieve a value. Returns `undefined` if missing or expired. */
  get<T = unknown>(key: string): T | undefined {
    const entry = this.store[key] as CacheEntry<T> | undefined;
    if (!entry) return undefined;

    if (this.isExpired(entry)) {
      console.log(`[cache] EXPIRED  key="${key}"`);
      delete this.store[key];
      void this.scheduleSave();
      return undefined;
    }

    console.log(`[cache] HIT      key="${key}"`);
    return entry.data;
  }

  /**
   * Store a value with an optional TTL (milliseconds).
   * Pass `ttl = 0` for entries that never expire.
   */
  async set<T = unknown>(
    key: string,
    value: T,
    ttl: number = DEFAULT_TTL_MS
  ): Promise<void> {
    const now = Date.now();
    this.store[key] = {
      data: value,
      createdAt: now,
      expiresAt: ttl > 0 ? now + ttl : 0,
    };
    await this.scheduleSave();
  }

  /** Returns `true` if a non-expired entry exists for `key`. */
  has(key: string): boolean {
    const entry = this.store[key];
    if (!entry) return false;
    if (this.isExpired(entry)) {
      delete this.store[key];
      void this.scheduleSave();
      return false;
    }
    return true;
  }

  /** Remove a single entry. */
  async remove(key: string): Promise<void> {
    if (key in this.store) {
      delete this.store[key];
      await this.scheduleSave();
    }
  }

  /**
   * Remove all entries whose key starts with `prefix`.
   * Used to bust a group of parameterised cache keys after a mutation:
   *   await cache.removePrefix("projects:")
   */
  async removePrefix(prefix: string): Promise<void> {
    let removed = 0;
    for (const key of Object.keys(this.store)) {
      if (key.startsWith(prefix)) {
        delete this.store[key];
        removed++;
      }
    }
    if (removed > 0) await this.scheduleSave();
  }

  /** Remove ALL entries. */
  async clear(): Promise<void> {
    this.store = {};
    await this.scheduleSave();
  }

  /**
   * wrap() — the primary integration point for routes.
   *
   *   const data = await cache.wrap("projects:all", 5 * 60 * 1000, () => fetchFromDB());
   *
   * Returns the cached value when fresh; otherwise calls `fetcher`, stores the
   * result, and returns it.
   */
  async wrap<T>(
    key: string,
    ttl: number,
    fetcher: () => Promise<T>
  ): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;

    console.log(`[cache] MISS     key="${key}"`);
    const fresh = await fetcher();
    await this.set(key, fresh, ttl);
    return fresh;
  }

  // ── Persistence ─────────────────────────────────────────────────────────────

  /**
   * Explicitly flush the store to disk.
   * No-op on serverless — called automatically after every mutation anyway.
   */
  async save(): Promise<void> {
    if (IS_SERVERLESS) return;

    try {
      await this.ensureDir();
      const payload = JSON.stringify(this.store, null, 2);
      // Atomic write: tmp → rename prevents torn JSON reads.
      await writeFile(this.tmpPath, payload, "utf-8");
      await rename(this.tmpPath, this.filePath);
      console.log(
        `[cache] SAVED    ${Object.keys(this.store).length} entries → ${this.filePath}`
      );
    } catch (err) {
      // Swallow write errors (e.g. read-only FS) so the app never crashes.
      console.warn("[cache] Could not save to disk:", (err as Error).message);
    }
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  /**
   * Enqueue a save so concurrent mutations collapse into a single write.
   * Each call chains onto the previous promise, serialising all disk writes.
   */
  private scheduleSave(): Promise<void> {
    this.flushPromise = this.flushPromise.then(() => this.save());
    return this.flushPromise;
  }

  private isExpired(entry: CacheEntry): boolean {
    return entry.expiresAt > 0 && Date.now() > entry.expiresAt;
  }

  private async ensureDir(): Promise<void> {
    const dir = dirname(this.filePath);
    await mkdir(dir, { recursive: true });
  }

  /** Periodically remove expired entries to keep memory lean. */
  private startSweep(): void {
    setInterval(() => {
      let removed = 0;
      for (const [key, entry] of Object.entries(this.store)) {
        if (this.isExpired(entry)) {
          delete this.store[key];
          removed++;
        }
      }
      if (removed > 0) {
        console.log(`[cache] SWEEP    removed ${removed} expired entries.`);
        void this.scheduleSave();
      }
    }, SWEEP_INTERVAL_MS).unref(); // .unref() so the timer never blocks process exit
  }
}

// ── Singleton export ──────────────────────────────────────────────────────────

export const cache = CacheService.getInstance();
export default CacheService;
