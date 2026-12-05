import pg from 'pg';
import mongoose from 'mongoose';
import { find, aggregate, update as applyUpdate } from 'mingo';
import { collectionTables, transformDocument } from './postgres-records.js';

const schemaName = 'burnrate';
const plain = (value) => value?.constructor === Object;
const ident = (name) => '"' + name.replaceAll('"', '""') + '"';
const tableName = (table) => `${schemaName}.${ident(table)}`;
const snake = (field) => field === '_id' ? 'id' : field.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
const columnFor = (columns, field) => columns.has(snake(field)) ? snake(field) : `${snake(field)}_id`;
const driverOptions = { scriptEnabled: false };
const ObjectId = mongoose.Types.ObjectId;

function revive(value, schemaPath) {
  if (value == null || !schemaPath) return value;
  if (schemaPath.instance === 'ObjectId') return typeof value === 'string' ? new ObjectId(value) : value;
  if (schemaPath.instance === 'Date') return value instanceof Date ? value : new Date(value);
  if (schemaPath.schema) {
    if (Array.isArray(value)) return value.map((item) => reviveEmbedded(item, schemaPath.schema));
    return reviveEmbedded(value, schemaPath.schema);
  }
  return value;
}

function reviveEmbedded(value, schema, prefix = '') {
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([field, item]) => {
    const path = prefix + field;
    return [field, schema.path(path) ? revive(item, schema.path(path)) : reviveEmbedded(item, schema, path + '.')];
  }));
}

function decodeRow(row, model, names, columns) {
  const result = {};
  for (const [column, field] of names) {
    const value = row[column];
    if (value == null) {
      if (model.schema.path(field)?.defaultValue === null) result[field] = null;
      continue;
    }
    const type = columns.get(column);
    let decoded = value;
    if (type === 'bigint') {
      decoded = Number(value);
      if (!Number.isSafeInteger(decoded)) throw new RangeError(`The ${model.modelName} numeric value exceeds JavaScript's safe integer range.`);
    }
    if (type === 'bytea') decoded = Buffer.from(value);
    if (type === 'jsonb') {
      decoded = revive(value, model.schema.path(field));
      if (!model.schema.path(field)) decoded = reviveEmbedded(value, model.schema, field + '.');
      if (model.modelName === 'PlatformWebsite' && field === 'scheduled' && value.at) {
        decoded = { ...value, at: new Date(value.at) };
      }
      if (model.modelName === 'BankReview' && field === 'entry' && value.date) {
        decoded = { ...value, date: new Date(value.date) };
      }
    } else {
      decoded = revive(decoded, model.schema.path(field));
    }
    result[field] = decoded;
  }
  return result;
}

const comparisons = { $eq: '=', $gt: '>', $gte: '>=', $lt: '<', $lte: '<=' };

// PostgreSQL uses indexed constraints to narrow the search. Predicates with embedded
// BSON arrays and the remaining Mongo operators are resolved against those candidates.
function predicate(filter, names, columns, parameters) {
  function fieldCondition(field, criterion) {
    const column = columnFor(columns, field);
    if (!names.has(column) || names.get(column) !== field || !['text', 'boolean', 'integer', 'bigint', 'timestamp with time zone', 'double precision'].includes(columns.get(column))) return 'true';
    const valid = (value) => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' || value instanceof Date || value instanceof ObjectId;
    const expression = ident(column);
    const ops = plain(criterion) ? Object.entries(criterion) : [['$eq', criterion]];
    return ops.map(([op, value]) => {
      if (op === '$eq' && value === null) return `${expression} is null`;
      if (op === '$ne' && value === null) return `${expression} is not null`;
      if ((op === '$in' || op === '$nin') && Array.isArray(value) && value.length && value.every(valid) && op === '$in') {
        const binds = value.map((item) => bind(item));
        return `${expression} in (${binds.join(', ')})`;
      }
      if (!comparisons[op] || !valid(value)) return 'true';
      return `${expression} ${comparisons[op]} ${bind(value)}`;
    }).join(' and ') || 'true';
  }
  function bind(value) {
    parameters.push(value instanceof ObjectId ? value.toHexString() : value);
    return '$' + parameters.length;
  }
  const tests = Object.entries(filter ?? {}).map(([field, criterion]) => {
    if (field === '$and' || field === '$or') {
      if (criterion.length === 0) return field === '$and' ? 'true' : 'false';
      return criterion.map((child) => '(' + predicate(child, names, columns, parameters) + ')').join(field === '$and' ? ' and ' : ' or ');
    }
    return field.startsWith('$') ? 'true' : fieldCondition(field, criterion);
  });
  return tests.length ? tests.map((test) => '(' + test + ')').join(' and ') : 'true';
}

function mongoFilter(value) {
  if (Array.isArray(value)) return value.map(mongoFilter);
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    key === '$type' && item === 'objectId' ? ['$exists', true] : [key, mongoFilter(item)]));
}

function duplicateError() {
  const error = new Error('Duplicate database key.');
  error.code = 11000;
  return error;
}

function cursor(rows) {
  let next = 0;
  return {
    toArray: async () => rows.slice(next),
    next: async () => rows[next++] ?? null,
    close: async () => { next = rows.length; },
  };
}

function equalFields(filter) {
  return Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith('$') &&
    !(plain(value) && Object.keys(value).some((operator) => operator.startsWith('$'))) && !(value instanceof RegExp)));
}

function prepareUpdate(document, changes, inserting, filter = {}, arrayFilters = []) {
  changes = cloneRecord(changes);
  if (Array.isArray(changes)) return aggregate([document], changes, driverOptions)[0];
  const { $setOnInsert, ...operations } = changes;
  if (inserting && $setOnInsert) {
    const { _id, ...fields } = $setOnInsert;
    if (_id != null) document._id ??= _id;
    if (Object.keys(fields).length) applyUpdate(document, { $set: fields });
  }
  applyUpdate(document, operations, arrayFilters, mongoFilter(filter), { queryOptions: driverOptions });
  return document;
}

export class PostgresCollection extends mongoose.Collection {
  onOpen() { this.buffer = false; }

  get table() { return collectionTables.get(this.name); }

  get info() { return this.conn.tables.get(this.table); }

  async selected(filter, options = {}, forUpdate = false) {
    const { columns, names, model, expires } = this.info;
    const values = [];
    const where = predicate(filter, names, columns, values);
    const active = expires ? ' and (expires_at is null or expires_at > statement_timestamp())' : '';
    const sql = options.session?.sql ?? this.conn.pool;
    const { rows } = await sql.query(`select * from ${tableName(this.table)} where (${where})${active}${forUpdate ? ' for update' : ''}`, values);
    const docs = rows.map((row) => decodeRow(row, model, names, columns));
    if (this.table === 'planned_payments' && docs.length) {
      const { rows: cleared } = await sql.query(`select * from burnrate.planned_payment_clearances
        where payment_id = any($1) order by payment_id, position`, [docs.map(({ _id }) => String(_id))]);
      const byPayment = Map.groupBy(cleared, (item) => item.payment_id);
      for (const item of docs) item.cleared = (byPayment.get(String(item._id)) ?? []).map((entry) => ({
        ...(entry.date && { date: entry.date }), ...(entry.transaction_id && { transaction: new ObjectId(entry.transaction_id) }),
      }));
    }
    const results = this.findRows(docs, filter, options);
    return results;
  }

  findRows(rows, filter, { projection, sort, skip, limit } = {}) {
    const view = find(rows, mongoFilter(filter ?? {}), projection, driverOptions);
    if (sort) view.sort(sort);
    if (skip) view.skip(skip);
    if (limit) view.limit(limit);
    return view.all();
  }

  async find(filter, options) { return cursor(await this.selected(filter, options)); }

  async findOne(filter, options) { return (await this.selected(filter, { ...options, limit: 1 }))[0] ?? null; }

  async countDocuments(filter, options) {
    return (await this.selected(filter, { ...options, projection: { _id: 1 } })).length;
  }

  async distinct(field, filter, options) {
    const matches = await this.selected(filter, options);
    return [...new Map(matches.map((row) => field.split('.').reduce((value, key) => value?.[key], row))
      .filter((value) => value !== undefined).map((value) => [String(value), value])).values()];
  }

  async aggregate(pipeline, options) {
    const match = pipeline[0]?.$match;
    const data = await this.selected(match ?? {}, options);
    const related = new Map();
    for (const { $lookup } of pipeline.filter((stage) => stage.$lookup)) {
      const { from, localField, foreignField } = $lookup;
      const keys = data.map((row) => row[localField]).filter((key) => key != null);
      related.set(from, await this.conn.collection(from).selected({ [foreignField]: { $in: keys } }, options));
    }
    return cursor(aggregate(data, match ? pipeline.slice(1) : pipeline, {
      ...driverOptions, collectionResolver: (name) => related.get(name) ?? [],
    }));
  }

  write(options, callback) {
    if (options?.session) return callback(options.session);
    return this.conn.transaction(callback);
  }

  async store(document, session, inserting) {
    const { row, children, archived } = transformDocument(this.name, cloneRecord(document), this.info.columns);
    if (archived) throw new Error(`The SQL schema lacks a persisted field for ${this.name}.`);
    const table = tableName(this.table);
    const payload = JSON.stringify(row);
    if (inserting) {
      const inserted = await session.sql.query(`insert into ${table}
        select * from jsonb_populate_record(null::${table}, $1) on conflict do nothing returning id`, [payload]);
      if (!inserted.rowCount) throw duplicateError();
    } else {
      const cols = [...this.info.columns.keys()].filter((column) => column !== 'id').map(ident);
      await session.sql.query(`update ${table} set (${cols.join(', ')}) = (
        select ${cols.join(', ')} from jsonb_populate_record(null::${table}, $1)
      ) where id = $2`, [payload, row.id]);
    }
    if (this.table === 'planned_payments') {
      const childTable = 'burnrate.planned_payment_clearances';
      await session.sql.query(`delete from ${childTable} where payment_id = $1`, [row.id]);
      if (children.length) await session.sql.query(`insert into ${childTable}
        select * from jsonb_populate_recordset(null::${childTable}, $1)`, [JSON.stringify(children)]);
    }
    return document;
  }

  async insertOne(document, options) {
    return this.write(options, async (session) => {
      await this.store(document, session, true);
      return { acknowledged: true, insertedId: document._id };
    });
  }

  async insertMany(documents, options) {
    return this.write(options, async (session) => {
      const insertedIds = {};
      for (const [index, document] of documents.entries()) {
        await this.store(document, session, true);
        insertedIds[index] = document._id;
      }
      return { acknowledged: true, insertedCount: documents.length, insertedIds };
    });
  }

  async change(filter, changes, options = {}, { multiple = false, remove = false } = {}) {
    return this.write(options, async (session) => {
      const documents = await this.selected(filter, { session, sort: options.sort, limit: multiple ? undefined : 1 }, true);
      let upsertedId = null;
      const modified = [];
      if (remove && documents.length) {
        await session.sql.query(`delete from ${tableName(this.table)} where id = any($1)`,
          [documents.map(({ _id }) => String(_id))]);
      } else if (!remove) {
        for (const doc of documents) {
          const changed = prepareUpdate(cloneRecord(doc), changes, false, filter, options.arrayFilters);
          await this.store(changed, session, false);
          modified.push(changed);
        }
        if (!documents.length && options.upsert) {
          const { _id, ...fields } = equalFields(filter);
          const proposed = prepareUpdate({ ...(_id != null && { _id }) }, { $set: fields }, false);
          const data = prepareUpdate(proposed, changes, true);
          data._id ??= new ObjectId();
          await this.store(data, session, true);
          upsertedId = data._id;
          modified.push(data);
        }
      }
      return { documents, modified, upsertedId };
    });
  }

  async updateOne(filter, changes, options) {
    const { documents, modified, upsertedId } = await this.change(filter, changes, options);
    return { acknowledged: true, matchedCount: documents.length, modifiedCount: documents.length ? modified.length : 0,
      upsertedCount: upsertedId ? 1 : 0, upsertedId };
  }

  async updateMany(filter, changes, options) {
    const { documents, modified, upsertedId } = await this.change(filter, changes, options, { multiple: true });
    return { acknowledged: true, matchedCount: documents.length, modifiedCount: documents.length ? modified.length : 0,
      upsertedCount: upsertedId ? 1 : 0, upsertedId };
  }

  async deleteOne(filter, options) {
    const { documents } = await this.change(filter, null, options, { remove: true });
    return { acknowledged: true, deletedCount: documents.length };
  }

  async deleteMany(filter, options) {
    const { documents } = await this.change(filter, null, options, { multiple: true, remove: true });
    return { acknowledged: true, deletedCount: documents.length };
  }

  async findOneAndUpdate(filter, changes, options = {}) {
    const { documents, modified } = await this.change(filter, changes, options);
    const row = options.returnDocument === 'after' || options.returnOriginal === false ? modified[0] : documents[0];
    const value = row ? this.findRows([row], {}, { projection: options.projection })[0] : null;
    return options.includeResultMetadata ? { value } : value;
  }

  async findOneAndDelete(filter, options = {}) {
    const { documents } = await this.change(filter, null, options, { remove: true });
    const value = documents.length ? this.findRows(documents, {}, { projection: options.projection })[0] : null;
    return options.includeResultMetadata ? { value } : value;
  }

  async bulkWrite(operations, options) {
    return this.write(options, async (session) => {
      const result = { acknowledged: true, insertedCount: 0, matchedCount: 0, modifiedCount: 0, deletedCount: 0, upsertedCount: 0,
        upsertedIds: {}, insertedIds: {} };
      for (const [index, operation] of operations.entries()) {
        const [action, input] = Object.entries(operation)[0];
        if (action === 'insertOne') {
          const { insertedId } = await this.insertOne(input.document, { session });
          result.insertedIds[index] = insertedId;
          result.insertedCount++;
        } else if (action === 'updateOne' || action === 'updateMany') {
          const updated = await this[action](input.filter, input.update, { ...input, session });
          result.matchedCount += updated.matchedCount;
          result.modifiedCount += updated.modifiedCount;
          result.upsertedCount += updated.upsertedCount;
          if (updated.upsertedCount) result.upsertedIds[index] = updated.upsertedId;
        } else if (action === 'deleteOne' || action === 'deleteMany') {
          result.deletedCount += (await this[action](input.filter, { session })).deletedCount;
        } else {
          throw new Error(`Unsupported PostgreSQL bulk action ${action}.`);
        }
      }
      return result;
    });
  }

  async createIndex() { return undefined; }
}

function cloneRecord(value) {
  if (value instanceof mongoose.Document) return cloneRecord(value.toObject({ depopulate: true }));
  if (Array.isArray(value)) return value.map(cloneRecord);
  if (plain(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneRecord(item)]));
  return value;
}

export class PostgresConnection extends mongoose.Connection {
  collection(name, options) {
    return this.collections[name] ??= new PostgresCollection(name, this, options);
  }

  async createClient(uri, options = {}) {
    this.readyState = 2;
    this.config.autoCreate = false;
    this.config.autoIndex = false;
    this.pool = options.postgresPool ?? new pg.Pool({ connectionString: uri, connectionTimeoutMillis: 5500, max: 8 });
    this.pool.on?.('error', (error) => console.error('PostgreSQL idle connection failed.', error.code ?? error.name));
    try {
      const { rows } = await this.pool.query('select current_database() as name');
      this.name = rows[0].name;
      this.tables = new Map();
      const inventory = await this.pool.query(`select table_name, column_name, data_type from information_schema.columns
        where table_schema = $1 order by ordinal_position`, [schemaName]);
      const available = Map.groupBy(inventory.rows, (row) => row.table_name);
      for (const model of Object.values(this.models)) {
        const collection = model.collection.collectionName;
        const table = collectionTables.get(collection);
        if (!available.has(table)) throw new Error(`Apply the BurnRate PostgreSQL schema. Missing table for ${collection}.`);
        const columns = new Map(available.get(table).map(({ column_name, data_type }) => [column_name, data_type]));
        const roots = new Set(Object.keys(model.schema.paths).map((field) => field.split('.')[0]));
        const names = new Map();
        for (const field of roots) {
          if (field === '__v' || (collection === 'plannedpayments' && field === 'cleared')) continue;
          const column = columnFor(columns, field);
          if (!columns.has(column)) throw new Error(`Missing PostgreSQL column for ${collection}.${field}.`);
          names.set(column, field);
        }
        const expires = model.schema.indexes().some(([fields, index]) => fields.expiresAt && index.expireAfterSeconds === 0);
        this.tables.set(table, { columns, names, model, expires });
      }
      this.db = {
        databaseName: this.name,
        command: () => this.pool.query('select 1'),
        createCollection: async (name) => this.collection(name),
      };
      this.onOpen();
      return this;
    } catch (error) {
      this.readyState = 0;
      await this.doClose();
      throw error;
    }
  }

  async expireRecords() {
    const pool = this.pool;
    if (!pool || this.expiring) return;
    this.expiring = true;
    try {
      for (const [table, { expires }] of this.tables) {
        if (!expires) continue;
        const name = tableName(table);
        await pool.query(`delete from ${name} where id in (
          select id from ${name} where expires_at <= statement_timestamp()
          order by expires_at limit 500 for update skip locked
        )`);
      }
    } finally { this.expiring = false; }
  }

  startExpiry() {
    this.expiryTimer ??= setInterval(() => {
      void this.expireRecords().catch((error) => console.error('PostgreSQL expiry cleanup failed.', error.code ?? error.name));
    }, 60_000).unref();
  }

  async doClose() {
    clearInterval(this.expiryTimer);
    this.expiryTimer = null;
    const pool = this.pool;
    this.pool = null;
    await pool?.end();
  }

  async transaction(work) {
    for (let attempt = 0; ; attempt++) {
      const sql = await this.pool.connect();
      try {
        await sql.query('begin isolation level serializable');
        const value = await work({ sql });
        await sql.query('commit');
        return value;
      } catch (error) {
        await sql.query('rollback').catch(() => {});
        if (attempt >= 3 || !['40001', '40P01'].includes(error.code)) throw error;
      } finally {
        sql.release();
      }
    }
  }
}
