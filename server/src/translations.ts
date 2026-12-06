// Recipe translations, made with /translate-recipes: Claude Code reads the recipes that need one
// through the import API (or translateRecipes.ts on the server) and saves what it wrote. No
// translation service is called. The web app shows a recipe in the user's language when it has an
// up-to-date translation, and in its own language otherwise.
import { createHash } from 'node:crypto'
import { LANGUAGE_CODES, recipeText, type LanguageCode, type RecipeText, type RecipeTranslation } from '@myrecipes/shared'
import { z } from 'zod'
import { pool, transaction } from './db.ts'
import { HttpError } from './http.ts'
import { visibleRecipes } from './recipes.ts'

/** Identifies a recipe's texts, so a translation made from older texts is known to be out of date. */
export const textHash = (text: RecipeText) => createHash('sha256').update(JSON.stringify(text)).digest('base64url').slice(0, 22)

export interface StoredTranslation extends RecipeTranslation { hash: string }

/** The translations still matching the recipe's texts, without the recipe's own language. */
export function currentTranslations(text: RecipeText, language: LanguageCode | null, stored: StoredTranslation[]): RecipeTranslation[] {
  const hash = textHash(text)
  return stored.filter((t) => t.hash === hash && t.language !== language).map(({ hash: _, ...t }) => t)
}

export interface Untranslated {
  id: string
  /** The language the recipe is written in, or null if it isn't known yet. */
  language: LanguageCode | null
  /** The languages it still needs a translation into. When `language` is null, one of them is its own. */
  missing: LanguageCode[]
  /** Send it back with the translation, so one made from texts changed in the meantime is refused. */
  hash: string
  text: RecipeText
}

/** The recipes the user can see that lack an up-to-date translation into one of the app's languages. */
export async function untranslated(userId: string): Promise<Untranslated[]> {
  const recipes = await visibleRecipes(pool, userId)
  return recipes.flatMap((r) => {
    const missing = LANGUAGE_CODES.filter((l) => l !== r.language && !r.translations.some((t) => t.language === l))
    const text = recipeText(r)
    return missing.length ? [{ id: r.id, language: r.language, missing, hash: textHash(text), text }] : []
  })
}

const line = (max: number) => z.string().trim().max(max)
const translationInput = z.object({
  language: z.enum(LANGUAGE_CODES),
  title: line(200).min(1),
  ingredients: z.array(z.object({ name: line(200).min(1), note: line(500).default(''), section: line(100).default('') })),
  steps: z.array(line(5000).min(1)),
  tags: z.array(line(40).min(1)),
})
export const translationsInput = z.object({
  /** The `hash` from `untranslated`. */
  hash: z.string(),
  /** The language the recipe is written in. */
  language: z.enum(LANGUAGE_CODES),
  translations: z.array(translationInput).max(LANGUAGE_CODES.length),
})
export type TranslationsInput = z.infer<typeof translationsInput>

/**
 * Saves a recipe's language and its translations. Throws HttpError 404 if the user can't see the
 * recipe, 409 'changed' if its texts changed since `hash` was read, and 400 if a translation
 * doesn't have one text for each ingredient, step and tag, or is into the recipe's own language.
 */
export async function saveTranslations(userId: string, recipeId: string, input: TranslationsInput): Promise<{ saved: LanguageCode[] }> {
  return transaction(async (db) => {
    // Locks the recipe, so it can't change between the check and the save.
    const { rowCount } = await db.query('select 1 from recipes where id = $1 for update', [recipeId])
    const recipe = rowCount ? (await visibleRecipes(db, userId, recipeId))[0] : undefined
    if (!recipe) throw new HttpError(404, 'notFound')
    const text = recipeText(recipe)
    if (textHash(text) !== input.hash) throw new HttpError(409, 'changed')
    const languages = input.translations.map((t) => t.language)
    const fits = (t: RecipeTranslation) => t.ingredients.length === text.ingredients.length && t.steps.length === text.steps.length &&
      t.tags.length === text.tags.length
    if (languages.includes(input.language) || new Set(languages).size !== languages.length || !input.translations.every(fits)) {
      throw new HttpError(400, 'invalid')
    }
    // Setting the language doesn't change updated_at: the recipe itself wasn't edited.
    await db.query('update recipes set language = $2 where id = $1', [recipeId, input.language])
    await db.query('delete from recipe_translations where recipe_id = $1 and language = $2', [recipeId, input.language])
    for (const t of input.translations) {
      await db.query(
        `insert into recipe_translations (recipe_id, language, title, ingredients, steps, tags, text_hash) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (recipe_id, language) do update set title = $3, ingredients = $4, steps = $5, tags = $6, text_hash = $7`,
        [recipeId, t.language, t.title, JSON.stringify(t.ingredients), t.steps, t.tags, input.hash])
    }
    return { saved: languages }
  })
}
