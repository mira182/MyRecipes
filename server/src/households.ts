import type { Household } from '@myrecipes/shared'
import type { Db } from './db.ts'
import { HttpError, mustAffect } from './http.ts'
import { hashToken } from './security.ts'

export async function householdId(db: Db, userId: string): Promise<string | null> {
  const { rows } = await db.query('select household_id from household_members where user_id = $1', [userId])
  return rows[0]?.household_id ?? null
}

export async function getHousehold(db: Db, userId: string): Promise<Household | null> {
  const id = await householdId(db, userId)
  if (!id) return null
  const { rows } = await db.query('select id, name from households where id = $1', [id])
  const members = await db.query(
    `select u.id, u.name, m.role from household_members m join users u on u.id = m.user_id
     where m.household_id = $1 order by m.joined_at, u.id`, [id])
  return rows[0] ? { ...rows[0], members: members.rows } : null
}

/** Adds someone to a household. Their personal shopping list moves into the shared one. */
export async function addMember(db: Db, userId: string, household: string, role: 'owner' | 'member') {
  const added = await db.query(
    `insert into household_members (user_id, household_id, role) values ($1, $2, $3)
     on conflict do nothing`, [userId, household, role])
  if (!added.rowCount) throw new HttpError(409, 'alreadyInHousehold')
  await db.query('update shopping_items set household_id = $2, user_id = null where user_id = $1', [userId, household])
}

/** Invite codes work once. If anything later in the transaction fails, the code stays valid. */
export async function joinWithCode(db: Db, userId: string, code: string) {
  const { rows } = await db.query(
    'delete from household_invites where code_hash = $1 and expires_at > now() returning household_id',
    [hashToken(code.trim().toUpperCase())])
  if (!rows[0]) throw new HttpError(400, 'badInvite')
  await addMember(db, userId, rows[0].household_id, 'member')
}

export async function leaveHousehold(db: Db, userId: string) {
  const id = await householdId(db, userId)
  if (!id) throw new HttpError(404, 'notFound')
  // Only one person can leave at a time, so a household always keeps an owner.
  await db.query('select 1 from households where id = $1 for update', [id])
  mustAffect(await db.query('delete from household_members where user_id = $1 and household_id = $2', [userId, id]))
  await db.query('update recipes set household_id = null where owner_id = $1', [userId])
  const { rows } = await db.query(
    'select user_id, role from household_members where household_id = $1 order by joined_at, user_id', [id])
  if (!rows.length) {
    await db.query('update shopping_items set user_id = $1, household_id = null where household_id = $2', [userId, id])
    await db.query('delete from households where id = $1', [id])
  } else if (!rows.some((m) => m.role === 'owner')) {
    await db.query(`update household_members set role = 'owner' where user_id = $1`, [rows[0].user_id])
  }
}
