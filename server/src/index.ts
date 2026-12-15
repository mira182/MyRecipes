import { buildApp } from './app.ts'
import { migrate, pool } from './db.ts'
import { prepareScanModel } from './pantryScan.ts'

await migrate()
const app = await buildApp({ logger: true })
await app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '127.0.0.1' })
void prepareScanModel(app.log)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    await pool.end()
  })
}
