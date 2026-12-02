import { z } from 'zod'

/** `code` is translated in the web app (errors.<code>), so users never see server text. */
export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new HttpError(400, 'invalid')
  return result.data
}

const idParams = z.object({ id: z.uuid() })
export function idFrom(params: unknown): string {
  const result = idParams.safeParse(params)
  if (!result.success) throw new HttpError(404, 'notFound')
  return result.data.id
}

/** Throws 404 unless the statement affected a row. It's also the answer for other people's data. */
export function mustAffect(result: { rowCount: number | null }): void {
  if (!result.rowCount) throw new HttpError(404, 'notFound')
}
