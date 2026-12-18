import { test as base } from '@playwright/test'

const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`

/** Every test gets its own client IP (see start-backend.mjs TRUSTED_PROXY_COUNT). */
export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures require an object pattern
  extraHTTPHeaders: async ({}, provide) => {
    await provide({ 'X-Forwarded-For': ip() })
  },
})
export { expect } from '@playwright/test'
export const fakeIp = ip
