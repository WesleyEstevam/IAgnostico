import assert from "node:assert/strict";
export const now = Date.parse("2026-11-28T12:00:00Z");
export class Timestamp {
  constructor(ms) {
    this.ms = ms;
  }
  static fromDate(date) {
    return new Timestamp(date.getTime());
  }
  toDate() {
    return new Date(this.ms);
  }
  static now() {
    return new Timestamp(now);
  }
  static fromMillis(ms) {
    return new Timestamp(ms);
  }
  toMillis() {
    return this.ms;
  }
}
const copy = (value) =>
  value instanceof Timestamp
    ? value
    : Array.isArray(value)
      ? value.map(copy)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]))
        : value;
export function database() {
  const docs = new Map();
  let queue = Promise.resolve();
  let failure = false;
  let retry = false;
  const snapshot = (path) => ({
    exists: docs.has(path),
    id: path.split("/").at(-1),
    ref: ref(path),
    data: () => copy(docs.get(path)),
  });
  const ref = (path) => ({
    path,
    id: path.split("/").at(-1),
    get: async () => snapshot(path),
    collection: (name) => collection(`${path}/${name}`),
    set: async (data) => db.runTransaction((tx) => tx.set(ref(path), data)),
    create: async (data) => db.runTransaction((tx) => tx.create(ref(path), data)),
    update: async (data) => db.runTransaction((tx) => tx.update(ref(path), data)),
  });
  function collection(path) {
    const build = (filters = [], sort = null, cap = Infinity) => ({
      _query: true,
      doc: (id) => ref(`${path}/${id}`),
      where: (field, op, value) => build([...filters, { field, op, value }], sort, cap),
      orderBy: (field, direction = "asc") => build(filters, { field, direction }, cap),
      limit: (value) => build(filters, sort, value),
      get: async () => {
        const comparable = (value) => (value instanceof Timestamp ? value.toMillis() : value);
        let values = [...docs].filter(
          ([key, data]) =>
            key.startsWith(`${path}/`) &&
            key.split("/").length === path.split("/").length + 1 &&
            filters.every(({ field, op, value }) => {
              const left = comparable(data[field]);
              const right = comparable(value);
              if (left === undefined) return false;
              return op === "=="
                ? left === right
                : op === "<="
                  ? left <= right
                  : op === "<"
                    ? left < right
                    : op === ">="
                      ? left >= right
                      : op === ">"
                        ? left > right
                        : false;
            }),
        );
        if (sort)
          values = values.sort((a, b) => {
            const left = comparable(a[1][sort.field]);
            const right = comparable(b[1][sort.field]);
            return (
              (left < right ? -1 : left > right ? 1 : 0) * (sort.direction === "desc" ? -1 : 1)
            );
          });
        const result = values.slice(0, cap).map(([key]) => snapshot(key));
        return { docs: result, size: result.length, empty: result.length === 0 };
      },
    });
    return build();
  }
  const db = {
    collection,
    getAll: async (...refs) => refs.map((r) => snapshot(r.path)),
    runTransaction(fn) {
      const run = queue.then(async () => {
        db.inTransaction = true;
        try {
          const writes = [];
          let writing = false;
          const transaction = {
            get: async (r) => {
              assert.equal(writing, false, "Firestore requires all reads before writes");
              return r._query ? r.get() : snapshot(r.path);
            },
            delete: (r) => {
              writing = true;
              writes.push(["delete", r, {}]);
            },
            create: (r, data) => {
              writing = true;
              writes.push(["create", r, data]);
            },
            update: (r, data) => {
              writing = true;
              writes.push(["update", r, data]);
            },
            set: (r, data) => {
              writing = true;
              writes.push(["set", r, data]);
            },
          };
          let result = await fn(transaction);
          if (retry) {
            retry = false;
            writes.length = 0;
            writing = false;
            result = await fn(transaction);
          }
          if (failure) {
            failure = false;
            throw new Error("Injected commit failure");
          }
          for (const [kind, r, update] of writes) {
            if (kind === "delete") {
              docs.delete(r.path);
              continue;
            }
            assert.ok(kind !== "create" || !docs.has(r.path));
            assert.ok(kind !== "update" || docs.has(r.path));
            const data = copy(docs.get(r.path) || {});
            for (const [key, value] of Object.entries(update)) {
              if (value?.op === "delete") delete data[key];
              else if (value?.op === "increment") data[key] = (data[key] || 0) + value.value;
              else if (value?.op === "union")
                data[key] = [...(data[key] || []), ...copy(value.values)];
              else data[key] = copy(value);
            }
            docs.set(r.path, data);
          }
          return result;
        } finally {
          db.inTransaction = false;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
    docs,
    retryNextTransaction() {
      retry = true;
    },
    failNextCommit() {
      failure = true;
    },
  };
  return db;
}
