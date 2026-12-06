import { ctx } from './ctx.js';
import { bad } from './errors.js';

/**
 * Append a ledger entry and update the cached balance. Must be called inside tx().
 * amount > 0 credits, amount < 0 debits.
 */
export function postTx(userId, type, amount, description, ref = null, { allowNegative = false } = {}) {
  const db = ctx.db;
  const user = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
  if (!user) throw bad('Pengguna tidak ditemukan');
  const after = user.balance + amount;
  if (after < 0 && amount < 0 && !allowNegative) throw bad('Saldo ProjekPay tidak cukup');
  db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(after, userId);
  db.prepare('INSERT INTO transactions (user_id, type, amount, balance_after, description, ref) VALUES (?,?,?,?,?,?)')
    .run(userId, type, amount, after, description, ref);
  return after;
}

export function listTx(userId, limit = 50) {
  return ctx.db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit)
    .map((t) => ({ id: t.id, type: t.type, amount: t.amount, balanceAfter: t.balance_after, description: t.description, ref: t.ref, createdAt: t.created_at }));
}
