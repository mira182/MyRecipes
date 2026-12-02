// Usage: node server/src/resetPassword.ts someone@example.com
// Sets a temporary password, prints it, and signs the person out on every device.
import { randomBytes } from 'node:crypto'
import { pool } from './db.ts'
import { hashPassword } from './security.ts'

const email = process.argv[2]?.trim().toLowerCase()
const password = randomBytes(12).toString('base64url')
const { rows } = await pool.query(
  'update users set password_hash = $2 where email = $1 returning id', [email, await hashPassword(password)])
if (rows[0]) {
  await pool.query('delete from sessions where user_id = $1', [rows[0].id])
  console.log(`Temporary password: ${password}\nChange it in Settings after signing in.`)
} else {
  console.error('No account uses that email address.')
  process.exitCode = 1
}
await pool.end()
