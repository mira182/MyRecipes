// Saves a recipe from a JSON file into someone's account, run on the server itself.
// Usage: node server/src/importRecipe.ts [--email someone@example.com] [--replace] [--dry-run] < recipe.json
//        node server/src/importRecipe.ts [--email someone@example.com] --account
//
// From another computer, use scripts/import.ts with an import key instead. See recipeImport.ts for
// the file's format. --email can be left out when there is only one account. A recipe from the same
// link is only overwritten with --replace. --dry-run shows the result without saving anything.
// --account prints the account's email and the language chosen in its Settings (null if never
// chosen), as JSON.
import { z } from 'zod'
import { pool } from './db.ts'
import { AlreadyImported, importRecipe, invalidMessage, type ImportUser } from './recipeImport.ts'

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i < 0 ? undefined : process.argv[i + 1]
}

async function owner(email: string | undefined): Promise<ImportUser> {
  const { rows } = await pool.query('select id, email, language, calorie_free as "calorieFree" from users where $1::text is null or email = $1',
    [email?.trim().toLowerCase() ?? null])
  if (rows.length === 1) return rows[0]
  throw new Error(email ? 'No account uses that email address.' : 'There are several accounts, so add --email.')
}

async function main() {
  const user = await owner(option('--email'))
  if (process.argv.includes('--account')) {
    console.log(JSON.stringify({ email: user.email, language: user.language }))
    return
  }
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  const result = await importRecipe(user, JSON.parse(Buffer.concat(chunks).toString('utf8')), {
    dryRun: process.argv.includes('--dry-run'), replace: process.argv.includes('--replace'),
  })
  console.log(result.lines.join('\n'))
  if (result.warning) console.warn(result.warning)
  if (result.saved) console.log(`${result.saved.updated ? 'Updated' : 'Saved'}: ${result.saved.path}`)
}

try {
  await main()
} catch (err) {
  console.error(err instanceof z.ZodError ? invalidMessage(err)
    : err instanceof AlreadyImported ? `${err.message}\nRun again with --replace to overwrite it.`
    : (err as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}
