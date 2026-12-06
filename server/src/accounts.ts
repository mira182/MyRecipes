import type { FastifyInstance, FastifyReply } from 'fastify'
import { inCalorieFreeList, LANGUAGE_CODES, MIN_PASSWORD_LENGTH, normalize, type RegistrationMode, type User } from '@myrecipes/shared'
import { z } from 'zod'
import { pool, transaction, type Db } from './db.ts'
import { addMember, getHousehold, householdId, joinWithCode, leaveHousehold } from './households.ts'
import { HttpError, idFrom, parse } from './http.ts'
import { hashPassword, hashToken, newInviteCode, newToken, verifyPassword } from './security.ts'

export const COOKIE = 'session'
const DAYS = 30
const registration: RegistrationMode = process.env.REGISTRATION === 'open' ? 'open' : 'invite'
const cookieOptions = {
  path: '/', httpOnly: true, sameSite: 'lax' as const, secure: process.env.COOKIE_SECURE !== 'false',
}

const email = z.string().trim().toLowerCase().pipe(z.email().max(200))
const password = z.string().min(MIN_PASSWORD_LENGTH).max(200)
const name = z.string().trim().min(1).max(80)
const credentials = z.object({ email, password: z.string().min(1).max(200) })
const newAccount = z.object({ email, password, name, inviteCode: z.string().trim().max(50).default('') })
const profile = z.object({ name, calorieGoal: z.number().int().min(500).max(10000) })
const passwordChange = z.object({ current: z.string().max(200), next: password })

const USER = 'u.id, u.email, u.name, u.calorie_goal as "calorieGoal", u.language, u.calorie_free as "calorieFree"'
const calorieFree = z.object({ foods: z.array(z.string().trim().min(1).max(80)).max(300) })

export async function userForToken(token: string | undefined): Promise<User | null> {
  if (!token) return null
  const { rows } = await pool.query(
    `select ${USER} from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)])
  return rows[0] ?? null
}

async function startSession(db: Db, reply: FastifyReply, userId: string) {
  const token = newToken()
  await db.query('delete from sessions where expires_at < now()')
  await db.query(`insert into sessions values ($1, $2, now() + make_interval(days => $3))`, [hashToken(token), userId, DAYS])
  reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: DAYS * 86400 })
}

/** Limits guesses per IP address on anything that checks a password or invite code. */
const limited = { config: { rateLimit: { max: Number(process.env.AUTH_RATE_LIMIT ?? 10), timeWindow: '1 minute' } } }

export function publicAccountRoutes(app: FastifyInstance) {
  app.get('/api/auth/config', async () => {
    const { rows } = await pool.query('select exists (select 1 from users) as any')
    return { inviteRequired: registration === 'invite' && rows[0].any }
  })

  app.post('/api/auth/register', limited, async (req, reply) => {
    const input = parse(newAccount, req.body)
    const hash = await hashPassword(input.password)
    return transaction(async (db) => {
      // One at a time, so two people can't both register as the first user.
      await db.query('select pg_advisory_xact_lock(7002)')
      const { rows: [{ any }] } = await db.query('select exists (select 1 from users) as any')
      if (registration === 'invite' && any && !input.inviteCode) throw new HttpError(403, 'inviteRequired')
      const { rows } = await db.query(
        `insert into users as u (email, name, password_hash) values ($1, $2, $3)
         on conflict (email) do nothing returning ${USER}`, [input.email, input.name, hash])
      // With a bad code, joining fails below and rolls everything back. Checking the code
      // first would be pointless, as it can only be used once.
      if (input.inviteCode && rows[0]) await joinWithCode(db, rows[0].id, input.inviteCode)
      if (!rows[0]) throw new HttpError(409, 'emailTaken')
      await startSession(db, reply, rows[0].id)
      return rows[0]
    })
  })

  app.post('/api/auth/login', limited, async (req, reply) => {
    const input = parse(credentials, req.body)
    const { rows } = await pool.query(`select ${USER}, u.password_hash from users u where email = $1`, [input.email])
    if (!(await verifyPassword(input.password, rows[0]?.password_hash))) throw new HttpError(401, 'badLogin')
    const { password_hash: _, ...user } = rows[0]
    await startSession(pool, reply, user.id)
    return user
  })

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE]
    if (token) await pool.query('delete from sessions where token_hash = $1', [hashToken(token)])
    reply.clearCookie(COOKIE, cookieOptions)
    return { ok: true }
  })
}

export function accountRoutes(app: FastifyInstance) {
  app.get('/api/me', async (req) => req.user)

  app.put('/api/me', async (req) => {
    const p = parse(profile, req.body)
    const { rows } = await pool.query(
      `update users u set name = $2, calorie_goal = $3 where id = $1 returning ${USER}`, [req.user.id, p.name, p.calorieGoal])
    return rows[0]
  })

  app.put('/api/me/language', async (req) => {
    const { language } = parse(z.object({ language: z.enum(LANGUAGE_CODES) }), req.body)
    const { rows } = await pool.query(`update users u set language = $2 where id = $1 returning ${USER}`, [req.user.id, language])
    return rows[0]
  })

  // Also leaves the foods out of the calories in the user's existing recipes, where no food is linked.
  app.put('/api/me/calorie-free', async (req) => {
    const { foods } = parse(calorieFree, req.body)
    const unique = foods.filter((f, i) => foods.findIndex((g) => normalize(g) === normalize(f)) === i)
    return transaction(async (db) => {
      const { rows } = await db.query(`update users u set calorie_free = $2 where id = $1 returning ${USER}`, [req.user.id, unique])
      const { rows: ingredients } = await db.query(
        `select ri.recipe_id, ri.position, ri.name from recipe_ingredients ri join recipes r on r.id = ri.recipe_id
         where r.owner_id = $1 and ri.food_id is null and not ri.ignore_calories`, [req.user.id])
      const changed = ingredients.filter((i) => inCalorieFreeList(i.name, unique))
      for (const i of changed) {
        await db.query('update recipe_ingredients set ignore_calories = true where recipe_id = $1 and position = $2', [i.recipe_id, i.position])
      }
      if (changed.length) await db.query('update recipes set updated_at = now() where id = any($1)', [changed.map((i) => i.recipe_id)])
      return rows[0]
    })
  })

  app.post('/api/me/password', limited, async (req, reply) => {
    const p = parse(passwordChange, req.body)
    const { rows } = await pool.query('select password_hash from users where id = $1', [req.user.id])
    if (!(await verifyPassword(p.current, rows[0]?.password_hash))) throw new HttpError(400, 'badPassword')
    const hash = await hashPassword(p.next)
    await transaction(async (db) => {
      await db.query('update users set password_hash = $2 where id = $1', [req.user.id, hash])
      // Signs out every other device.
      await db.query('delete from sessions where user_id = $1', [req.user.id])
      await startSession(db, reply, req.user.id)
    })
    return { ok: true }
  })

  app.get('/api/household', async (req) => ({ household: await getHousehold(pool, req.user.id) }))

  app.post('/api/household', async (req) => {
    const input = parse(z.object({ name }), req.body)
    return transaction(async (db) => {
      const { rows } = await db.query('insert into households (name) values ($1) returning id', [input.name])
      await addMember(db, req.user.id, rows[0].id, 'owner')
      return { household: await getHousehold(db, req.user.id) }
    })
  })

  app.post('/api/household/invites', async (req) => {
    const household = await getHousehold(pool, req.user.id)
    if (household?.members.find((m) => m.id === req.user.id)?.role !== 'owner') throw new HttpError(403, 'ownerOnly')
    const code = newInviteCode()
    await pool.query('delete from household_invites where expires_at < now()')
    await pool.query(`insert into household_invites values ($1, $2, now() + interval '7 days')`, [hashToken(code), household.id])
    return { code }
  })

  app.post('/api/household/join', limited, async (req) => {
    const { code } = parse(z.object({ code: z.string().min(1).max(50) }), req.body)
    return transaction(async (db) => {
      await joinWithCode(db, req.user.id, code)
      return { household: await getHousehold(db, req.user.id) }
    })
  })

  app.post('/api/household/leave', async (req) => {
    await transaction((db) => leaveHousehold(db, req.user.id))
    return { ok: true }
  })

  app.delete('/api/household/members/:id', async (req) => {
    const memberId = idFrom(req.params)
    await transaction(async (db) => {
      const mine = await getHousehold(db, req.user.id)
      if (mine?.members.find((m) => m.id === req.user.id)?.role !== 'owner') throw new HttpError(403, 'ownerOnly')
      if ((await householdId(db, memberId)) !== mine.id) throw new HttpError(404, 'notFound')
      await leaveHousehold(db, memberId)
    })
    return { ok: true }
  })
}
