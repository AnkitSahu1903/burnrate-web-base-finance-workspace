import mongoose from 'mongoose';

export const financeQuery = (sql, parameters) => mongoose.connection.pool.query(sql, parameters);

export async function financeTransaction(action) {
  const client = await mongoose.connection.pool.connect();
  try {
    await client.query('begin');
    const result = await action(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
