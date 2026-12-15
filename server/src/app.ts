import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import serveStatic from '@fastify/static'
import Fastify from 'fastify'
import type { User } from '@myrecipes/shared'
import { accountRoutes, COOKIE, publicAccountRoutes, userForToken } from './accounts.ts'
import { pool } from './db.ts'
import { HttpError } from './http.ts'
import { imageRoutes } from './images.ts'
import { importKeyRoutes, importRoutes } from './importApi.ts'
import { webImportRoutes } from './webImport.ts'
import { pantryScanRoutes } from './pantryScan.ts'
import { planningRoutes } from './planning.ts'
import { recipeRoutes } from './recipes.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

/** Blocks other websites from making changes with a signed-in person's cookie. */
function isForeignOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin || origin === process.env.APP_ORIGIN) return false
  try {
    return new URL(origin).host !== host
  } catch {
    return true
  }
}

export async function buildApp(options: { logger?: boolean } = {}) {
  // Trust only the direct connection: take the visitor's address from the one proxy (Caddy or Tailscale) in front.
  const app = Fastify({ logger: options.logger ?? false, trustProxy: (_address, hop) => hop === 0, bodyLimit: 1024 * 1024 })
  await app.register(helmet, {
    contentSecurityPolicy: {
      // blob: is for previewing a photo before it's uploaded.
      directives: { 'img-src': ["'self'", 'data:', 'blob:'], 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'upgrade-insecure-requests': null },
    },
  })
  await app.register(cookie)
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => new HttpError(429, 'tooMany'),
  })

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code })
    const status = (err as { statusCode?: number }).statusCode ?? 500
    const path = req.url.split('?')[0]!
    if (path.endsWith('/image') && status === 413) return reply.code(413).send({ error: 'imageTooLarge' })
    if (path.endsWith('/image') && status === 415) return reply.code(415).send({ error: 'imageInvalid' })
    if (status < 500) return reply.code(status).send({ error: 'invalid' })
    req.log.error(err)
    return reply.code(500).send({ error: 'server' })
  })

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return
    reply.header('Cache-Control', 'no-store')
    if (req.method !== 'GET' && isForeignOrigin(req.headers.origin, req.headers.host)) throw new HttpError(403, 'forbidden')
  })

  app.get('/api/health', async () => {
    await pool.query('select 1')
    return { ok: true }
  })
  publicAccountRoutes(app)
  importRoutes(app)

  // Everything registered in here requires a signed-in user.
  await app.register(async (secure) => {
    secure.addHook('onRequest', async (req) => {
      const user = await userForToken(req.cookies[COOKIE])
      if (!user) throw new HttpError(401, 'signedOut')
      req.user = user
    })
    accountRoutes(secure)
    recipeRoutes(secure)
    imageRoutes(secure)
    planningRoutes(secure)
    importKeyRoutes(secure)
    webImportRoutes(secure)
    pantryScanRoutes(secure)
  })

  const web = fileURLToPath(new URL('../../web/dist', import.meta.url))
  const hasWeb = existsSync(web)
  if (hasWeb) await app.register(serveStatic, { root: web })
  app.setNotFoundHandler((req, reply) => {
    // Page addresses such as /plan are handled by the web app itself.
    const isPage = req.method === 'GET' && !req.url.startsWith('/api/') && req.headers.accept?.includes('text/html')
    return hasWeb && isPage ? reply.sendFile('index.html') : reply.code(404).send({ error: 'notFound' })
  })
  return app
}
