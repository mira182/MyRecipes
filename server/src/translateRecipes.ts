// /translate-recipes for the development database, run on the server itself (scripts/import.ts
// does the same over HTTPS with an import key).
// Usage: node --env-file=.env.dev server/src/translateRecipes.ts [--email someone@example.com] --untranslated
//        node --env-file=.env.dev server/src/translateRecipes.ts [--email someone@example.com] --save < translation.json
//
// --untranslated prints the recipes the account can see that need a translation, as JSON. --save
// saves one, in the format described in translations.ts: { "id", "hash", "language", "translations" }.
import { z } from 'zod'
import { pool } from './db.ts'
import { HttpError } from './http.ts'
import { saveTranslations, translationsInput, untranslated } from './translations.ts'

async function accountId(email: string | undefined): Promise<string> {
  const { rows } = await pool.query('select id from users where $1::text is null or email = $1', [email?.trim().toLowerCase() ?? null])
  if (rows.length === 1) return rows[0].id
  throw new Error(email ? 'No account uses that email address.' : 'There are several accounts, so add --email.')
}

async function main() {
  const i = process.argv.indexOf('--email')
  const userId = await accountId(i < 0 ? undefined : process.argv[i + 1])
  if (process.argv.includes('--untranslated')) {
    console.log(JSON.stringify(await untranslated(userId), null, 1))
    return
  }
  if (!process.argv.includes('--save')) throw new Error('Use --untranslated or --save.')
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  const { id, ...body } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const result = await saveTranslations(userId, z.uuid().parse(id), translationsInput.parse(body))
  console.log(`Saved ${result.saved.join(', ') || 'the language only'}: /recipes/${id}`)
}

try {
  await main()
} catch (err) {
  console.error(err instanceof z.ZodError ? `The translation is not valid:\n${z.prettifyError(err)}`
    : err instanceof HttpError ? {
      changed: 'The recipe was edited since --untranslated read it. Run --untranslated again and translate its new text.',
      notFound: 'This account can\'t see that recipe.',
      invalid: 'Each translation needs one text for each ingredient and step, and can\'t be into the recipe\'s own language.',
    }[err.code] ?? err.code
    : (err as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}
