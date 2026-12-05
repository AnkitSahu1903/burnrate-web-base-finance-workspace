import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { openTestDatabase } from '../testing/database.js';
import { Company, Session, User } from '../src/models.js';
import { transformDocument } from '../src/postgres-records.js';

const { Binary, Decimal128, Double, Int32, ObjectId } = mongoose.mongo.BSON;
const id = new ObjectId('6751aee0f023456789123456');
const date = new Date('2026-11-29T18:30:00.000Z');

test('the PostgreSQL importer keeps ledger IDs, integer minor units and timestamps', () => {
  const columns = new Map([
    ['id', 'text'], ['company_id', 'text'], ['cents', 'bigint'],
    ['date', 'timestamp with time zone'], ['activity', 'jsonb'],
  ]);
  const result = transformDocument('entries', {
    _id: id, company: id, cents: new Int32(123456), date,
    activity: [{ by: { id }, at: date, revision: new Int32(2) }],
  }, columns);
  assert.deepEqual(result.row, {
    id: id.toHexString(), company_id: id.toHexString(), cents: 123456,
    date: date.toISOString(), activity: [{ by: { id: id.toHexString() }, at: date.toISOString(), revision: 2 }],
  });
  assert.equal(result.archived, undefined);
});

test('the PostgreSQL importer retains legacy BSON types and identifies archived documents by collection', () => {
  const record = {
    _id: id, amount: new Double(12), exact: Decimal128.fromString('123.456'),
    receipt: new Binary(Buffer.from([0, 1, 255])),
  };
  const { archived } = transformDocument('expenses', record);
  assert.equal(archived.kind, 'legacy_collection');
  assert.deepEqual(archived.payload, {
    _id: { $oid: id.toHexString() }, amount: { $numberDouble: '12.0' }, exact: { $numberDecimal: '123.456' },
    receipt: { $binary: { base64: 'AAH/', subType: '00' } },
  });
  assert.equal(transformDocument('expenses', record).archived.id, archived.id);
  assert.notEqual(transformDocument('revenues', record).archived.id, archived.id);
});

test('the PostgreSQL expiry job deletes expired sessions while retaining active sessions', {
  skip: !process.env.TEST_DATABASE_URL,
}, async (context) => {
  const close = await openTestDatabase(`burnrate_expiry_test_${randomUUID().replaceAll('-', '')}`);
  context.after(close);
  const company = await Company.create({ name: 'Expiry fixture' });
  const user = await User.create({ company: company._id, role: 'admin', email: 'expiry@example.test' });
  await Session.create({ user: user._id, digest: 'expired', expiresAt: new Date(Date.now() - 60_000) });
  await Session.create({ user: user._id, digest: 'active', expiresAt: new Date(Date.now() + 60_000) });
  assert.equal(await Session.countDocuments(), 1);
  assert.equal((await mongoose.connection.pool.query('select id from burnrate.sessions')).rowCount, 2);
  await mongoose.connection.expireRecords();
  assert.deepEqual((await mongoose.connection.pool.query('select digest from burnrate.sessions')).rows, [{ digest: 'active' }]);
});
