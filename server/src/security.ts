import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const PARAMS = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, PARAMS, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await derive(password, salt)).toString('base64')}`
}

/** Does the same work when there's no such user, so timing doesn't reveal which emails exist. */
export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, hash] = (stored ?? `${'A'.repeat(24)}.${'A'.repeat(43)}=`).split('.')
  const actual = await derive(password, Buffer.from(salt!, 'base64'))
  return timingSafeEqual(actual, Buffer.from(hash!, 'base64')) && stored !== undefined
}

/** Session tokens and invite codes are stored only as hashes. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')
/** 80 random bits, in upper-case hex so it's easy to read out. */
export const newInviteCode = () => randomBytes(10).toString('hex').toUpperCase()
