import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

/** Connection settings come from the standard PGHOST, PGUSER, PGPASSWORD and PGDATABASE variables. */
export const pool = new pg.Pool({ max: 10 })
pool.on('error', (err) => console.error('Idle database connection failed:', err.message))

export type Db = Pick<pg.PoolClient, 'query'>

export async function transaction<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await work(client)
    await client.query('commit')
    return result
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

/** Applies any new files in migrations/, in name order. Never edit one that has already run. */
export async function migrate(): Promise<void> {
  const dir = new URL('../migrations/', import.meta.url)
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  await transaction(async (db) => {
    await db.query('select pg_advisory_xact_lock(7001)')
    await db.query('create table if not exists migrations (name text primary key)')
    const done = new Set((await db.query('select name from migrations')).rows.map((r) => r.name))
    for (const file of files.filter((f) => !done.has(f))) {
      await db.query(await readFile(new URL(file, dir), 'utf8'))
      await db.query('insert into migrations values ($1)', [file])
    }
  })
}
