/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- deliberately loose `Doc` type: this fake stands in for schemaless Mongo documents */
import { Types } from 'mongoose';

/**
 * Minimal in-memory stand-in for a Mongoose model, used by integration tests
 * that exercise real controllers, guards, pipes and filters without a database
 * server.
 *
 * It implements only what the mentorship services use: equality and the
 * operators `$in $nin $ne $eq $lt $lte $gt $gte $exists $or $and`, the update
 * operators `$set $unset $inc $setOnInsert $push`, upserts, sorting, and
 * unique indexes (optionally partial) that raise Mongo's `E11000` error.
 * Each operation runs synchronously inside one promise tick, which mirrors
 * MongoDB's per-document atomicity, so `Promise.all` retry tests are honest
 * about interleaving at the await points only.
 *
 * This is NOT a MongoDB replacement: query planners, transactions, TTL and
 * index builds are not modelled. Anything those would prove must be run
 * against a real server.
 */

export type Doc = Record<string, any>;

export interface UniqueIndexSpec {
  fields: string[];
  /** Only documents for which this returns true take part in the index. */
  partial?: (doc: Doc) => boolean;
}

export interface InMemoryModelOptions {
  unique?: UniqueIndexSpec[];
  /** Applied to every inserted document for fields it does not set. */
  defaults?: () => Doc;
  clock?: () => Date;
}

const OPERATOR_KEYS = new Set([
  '$in',
  '$nin',
  '$ne',
  '$eq',
  '$lt',
  '$lte',
  '$gt',
  '$gte',
  '$exists',
]);

function isObjectId(value: unknown): value is Types.ObjectId {
  return value instanceof Types.ObjectId;
}

function clone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (isObjectId(value)) return value;
  if (Array.isArray(value)) return value.map((v) => clone(v)) as T;
  const out: Doc = {};
  for (const [k, v] of Object.entries(value as Doc)) out[k] = clone(v);
  return out as T;
}

function getPath(obj: Doc, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setPath(obj: Doc, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = cur[parts[i]];
    if (next === null || typeof next !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function unsetPath(obj: Doc, path: string): void {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cur[parts[i]] === null || typeof cur[parts[i]] !== 'object') return;
    cur = cur[parts[i]];
  }
  delete cur[parts[parts.length - 1]];
}

/** Overwrites `target` in place so keys removed by `$unset` really disappear. */
function replaceContents(target: Doc, source: Doc): void {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
}

function scalar(value: unknown): unknown {
  if (value instanceof Date) return value.getTime();
  if (isObjectId(value)) return value.toHexString();
  return value;
}

function equal(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && !Array.isArray(b)) return a.some((x) => equal(x, b));
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return scalar(a) === scalar(b);
}

function compare(a: unknown, b: unknown): number {
  const x = scalar(a) as number | string;
  const y = scalar(b) as number | string;
  if (x === y) return 0;
  if (x === undefined || x === null) return -1;
  if (y === undefined || y === null) return 1;
  return x < y ? -1 : 1;
}

function matchesCondition(actual: unknown, cond: unknown): boolean {
  const isOperatorObject =
    cond !== null &&
    typeof cond === 'object' &&
    !(cond instanceof Date) &&
    !isObjectId(cond) &&
    !Array.isArray(cond) &&
    Object.keys(cond).some((k) => k.startsWith('$'));

  if (!isOperatorObject) return equal(actual, cond);

  for (const [op, operand] of Object.entries(cond as Doc)) {
    if (!OPERATOR_KEYS.has(op)) {
      throw new Error(`InMemoryModel does not support operator ${op}`);
    }
    switch (op) {
      case '$in':
        if (!(operand as unknown[]).some((v) => equal(actual, v))) return false;
        break;
      case '$nin':
        if ((operand as unknown[]).some((v) => equal(actual, v))) return false;
        break;
      case '$ne':
        if (equal(actual, operand)) return false;
        break;
      case '$eq':
        if (!equal(actual, operand)) return false;
        break;
      case '$lt':
        if (
          actual === undefined ||
          actual === null ||
          !(compare(actual, operand) < 0)
        )
          return false;
        break;
      case '$lte':
        if (
          actual === undefined ||
          actual === null ||
          !(compare(actual, operand) <= 0)
        )
          return false;
        break;
      case '$gt':
        if (
          actual === undefined ||
          actual === null ||
          !(compare(actual, operand) > 0)
        )
          return false;
        break;
      case '$gte':
        if (
          actual === undefined ||
          actual === null ||
          !(compare(actual, operand) >= 0)
        )
          return false;
        break;
      case '$exists':
        if ((actual !== undefined) !== Boolean(operand)) return false;
        break;
    }
  }
  return true;
}

export function matches(doc: Doc, filter: Doc): boolean {
  for (const [key, cond] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(cond as Doc[]).some((f) => matches(doc, f))) return false;
    } else if (key === '$and') {
      if (!(cond as Doc[]).every((f) => matches(doc, f))) return false;
    } else if (key.startsWith('$')) {
      throw new Error(`InMemoryModel does not support top-level ${key}`);
    } else if (!matchesCondition(getPath(doc, key), cond)) {
      return false;
    }
  }
  return true;
}

function duplicateKeyError(spec: UniqueIndexSpec): Error {
  const err = new Error(
    `E11000 duplicate key error (${spec.fields.join(',')})`,
  ) as Error & {
    code: number;
    keyPattern: Record<string, number>;
  };
  err.code = 11000;
  err.keyPattern = Object.fromEntries(spec.fields.map((f) => [f, 1]));
  return err;
}

/** Awaitable query that also supports the chained helpers services call. */
export class InMemoryQuery<T> implements PromiseLike<T> {
  private sortSpec: Record<string, 1 | -1> | null = null;
  private limitN: number | null = null;
  private skipN = 0;

  constructor(private readonly run: (q: InMemoryQuery<T>) => T) {}

  sort(spec: Record<string, 1 | -1>): this {
    this.sortSpec = spec;
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }
  skip(n: number): this {
    this.skipN = n;
    return this;
  }
  select(): this {
    return this;
  }
  lean(): this {
    return this;
  }
  /** Applies sort/skip/limit to a result list. */
  shape(rows: Doc[]): Doc[] {
    let out = rows;
    if (this.sortSpec) {
      const spec = Object.entries(this.sortSpec);
      out = [...out].sort((a, b) => {
        for (const [field, dir] of spec) {
          const c = compare(getPath(a, field), getPath(b, field));
          if (c !== 0) return c * dir;
        }
        return 0;
      });
    }
    out = out.slice(this.skipN);
    if (this.limitN !== null) out = out.slice(0, this.limitN);
    return out;
  }
  exec(): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        resolve(this.run(this));
      } catch (err) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- mirror driver errors verbatim
        reject(err);
      }
    });
  }
  then<R1 = T, R2 = never>(
    onfulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.exec().then(onfulfilled, onrejected);
  }
}

export class InMemoryModel {
  readonly docs: Doc[] = [];

  constructor(private readonly options: InMemoryModelOptions = {}) {}

  private now(): Date {
    return this.options.clock ? this.options.clock() : new Date();
  }

  private assertUnique(candidate: Doc, ignore?: Doc): void {
    for (const spec of this.options.unique ?? []) {
      if (spec.partial && !spec.partial(candidate)) continue;
      const values = spec.fields.map((f) => getPath(candidate, f));
      if (values.some((v) => v === undefined || v === null)) {
        // Mongo indexes null/missing too, but every unique index used by the
        // mentorship schemas is partial or over required fields.
        if (!spec.partial) continue;
      }
      for (const other of this.docs) {
        if (other === ignore) continue;
        if (spec.partial && !spec.partial(other)) continue;
        if (spec.fields.every((f, i) => equal(getPath(other, f), values[i]))) {
          throw duplicateKeyError(spec);
        }
      }
    }
  }

  private insert(input: Doc): Doc {
    const doc: Doc = {
      ...(this.options.defaults ? clone(this.options.defaults()) : {}),
      ...clone(input),
    };
    if (!doc._id) doc._id = new Types.ObjectId();
    const stamp = this.now();
    if (!doc.createdAt) doc.createdAt = stamp;
    doc.updatedAt = stamp;
    this.assertUnique(doc);
    this.docs.push(doc);
    return doc;
  }

  private applyUpdate(doc: Doc, update: Doc, inserting: boolean): void {
    for (const [op, body] of Object.entries(update)) {
      switch (op) {
        case '$set':
          for (const [k, v] of Object.entries(body as Doc))
            setPath(doc, k, clone(v));
          break;
        case '$unset':
          for (const k of Object.keys(body as Doc)) unsetPath(doc, k);
          break;
        case '$inc':
          for (const [k, v] of Object.entries(body as Doc)) {
            setPath(doc, k, ((getPath(doc, k) as number) ?? 0) + (v as number));
          }
          break;
        case '$setOnInsert':
          if (inserting)
            for (const [k, v] of Object.entries(body as Doc))
              setPath(doc, k, clone(v));
          break;
        case '$push':
          for (const [k, v] of Object.entries(body as Doc)) {
            const arr = (getPath(doc, k) as unknown[]) ?? [];
            const spec = v as
              | { $each?: unknown[]; $slice?: number }
              | undefined;
            const each = spec?.$each;
            let next = each ? [...arr, ...clone(each)] : [...arr, clone(v)];
            const slice = spec?.$slice;
            if (each && typeof slice === 'number')
              next = slice < 0 ? next.slice(slice) : next.slice(0, slice);
            setPath(doc, k, next);
          }
          break;
        default:
          throw new Error(
            `InMemoryModel does not support update operator ${op}`,
          );
      }
    }
    doc.updatedAt = this.now();
  }

  private find1(filter: Doc, q?: InMemoryQuery<unknown>): Doc | undefined {
    const rows = this.docs.filter((d) => matches(d, filter));
    return q ? q.shape(rows)[0] : rows[0];
  }

  // ── Mongoose-shaped API ────────────────────────────────────────────────

  create(input: Doc | Doc[]): Promise<Doc | Doc[]> {
    return this.attempt(() =>
      Array.isArray(input)
        ? input.map((i) => clone(this.insert(i)))
        : clone(this.insert(input)),
    );
  }

  private attempt<T>(fn: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        resolve(fn());
      } catch (err) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- mirror driver errors verbatim
        reject(err);
      }
    });
  }

  /** Unordered inserts skip duplicates and resolve with the rows that landed, like `ordered: false`. */
  insertMany(input: Doc[], opts: { ordered?: boolean } = {}): Promise<Doc[]> {
    return this.attempt(() => {
      const out: Doc[] = [];
      for (const item of input) {
        try {
          out.push(clone(this.insert(item)));
        } catch (err) {
          if (opts.ordered !== false) throw err;
        }
      }
      return out;
    });
  }

  findOne(filter: Doc = {}) {
    return new InMemoryQuery<Doc | null>((q) => {
      const found = this.find1(filter, q);
      return found ? clone(found) : null;
    });
  }

  findById(id: unknown) {
    return this.findOne({ _id: id });
  }

  find(filter: Doc = {}) {
    return new InMemoryQuery<Doc[]>((q) =>
      q.shape(this.docs.filter((d) => matches(d, filter))).map((d) => clone(d)),
    );
  }

  exists(filter: Doc) {
    return new InMemoryQuery<{ _id: unknown } | null>(() => {
      const found = this.find1(filter);
      return found ? { _id: found._id } : null;
    });
  }

  countDocuments(filter: Doc = {}) {
    return new InMemoryQuery<number>(
      () => this.docs.filter((d) => matches(d, filter)).length,
    );
  }

  findOneAndUpdate(
    filter: Doc,
    update: Doc,
    opts: {
      new?: boolean;
      returnDocument?: 'before' | 'after';
      upsert?: boolean;
      sort?: Record<string, 1 | -1>;
    } = {},
  ) {
    return new InMemoryQuery<Doc | null>((q) => {
      const returnAfter = opts.new === true || opts.returnDocument === 'after';
      if (opts.sort) q.sort(opts.sort);
      const found = this.find1(filter, q);
      if (found) {
        const before = clone(found);
        const working = clone(found);
        this.applyUpdate(working, update, false);
        this.assertUnique(working, found);
        replaceContents(found, working);
        return returnAfter ? clone(found) : before;
      }
      if (!opts.upsert) return null;
      const base: Doc = {};
      for (const [k, v] of Object.entries(filter)) {
        if (
          !k.startsWith('$') &&
          !(
            v &&
            typeof v === 'object' &&
            !(v instanceof Date) &&
            !isObjectId(v)
          )
        ) {
          setPath(base, k, clone(v));
        }
      }
      this.applyUpdate(base, update, true);
      const inserted = this.insert(base);
      return returnAfter ? clone(inserted) : null;
    });
  }

  updateOne(filter: Doc, update: Doc, opts: { upsert?: boolean } = {}) {
    return new InMemoryQuery<{
      matchedCount: number;
      modifiedCount: number;
      upsertedCount: number;
    }>((q) => {
      const found = this.find1(filter, q);
      if (found) {
        const working = clone(found);
        this.applyUpdate(working, update, false);
        this.assertUnique(working, found);
        replaceContents(found, working);
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }
      if (!opts.upsert)
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
      const base: Doc = {};
      for (const [k, v] of Object.entries(filter)) {
        if (
          !k.startsWith('$') &&
          !(
            v &&
            typeof v === 'object' &&
            !(v instanceof Date) &&
            !isObjectId(v)
          )
        ) {
          setPath(base, k, clone(v));
        }
      }
      this.applyUpdate(base, update, true);
      this.insert(base);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    });
  }

  updateMany(filter: Doc, update: Doc) {
    return new InMemoryQuery<{ matchedCount: number; modifiedCount: number }>(
      () => {
        const rows = this.docs.filter((d) => matches(d, filter));
        for (const row of rows) {
          const working = clone(row);
          this.applyUpdate(working, update, false);
          this.assertUnique(working, row);
          replaceContents(row, working);
        }
        return { matchedCount: rows.length, modifiedCount: rows.length };
      },
    );
  }

  deleteMany(filter: Doc = {}) {
    return new InMemoryQuery<{ deletedCount: number }>(() => {
      const keep = this.docs.filter((d) => !matches(d, filter));
      const deletedCount = this.docs.length - keep.length;
      this.docs.splice(0, this.docs.length, ...keep);
      return { deletedCount };
    });
  }

  deleteOne(filter: Doc) {
    return new InMemoryQuery<{ deletedCount: number }>(() => {
      const idx = this.docs.findIndex((d) => matches(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      this.docs.splice(idx, 1);
      return { deletedCount: 1 };
    });
  }

  /** Test helper: seed a document without unique-index side effects on the caller. */
  seed(doc: Doc): Doc {
    return clone(this.insert(doc));
  }
}
