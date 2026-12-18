/** Helpers over the generated OpenAPI types (src/api/schema.ts — run `npm run gen:api`). */
import type { components, paths } from './schema'

export type Schemas = components['schemas']
export type Schema<K extends keyof Schemas> = Schemas[K]
export type ApiPaths = paths

export type TokenPair = Schema<'TokenPair'>
export type BusinessBrief = Schema<'BusinessBrief'>
