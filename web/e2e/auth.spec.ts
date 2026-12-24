import { expect, test } from './fixtures'
import { call, createStaff, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})

test.describe('login page (login_page.dart)', () => {
  test('validation runs only after the first submit', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await expect(page.getByText('Sign in to continue')).toBeVisible()
    await expect(page.getByText('Enter a valid email address')).toHaveCount(0)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByText('Enter a valid email address')).toBeVisible()
    await expect(page.getByText('Password must be at least 6 characters')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('wrong password shows the inline 401 message and clears on typing', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('Email').fill(s.owner.email)
    await page.getByLabel('Password', { exact: true }).fill('wrong-password-1')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByText('Invalid email or password. Try again.')).toBeVisible()
    await page.getByLabel('Password', { exact: true }).fill('wrong-password-12')
    await expect(page.getByText('Invalid email or password. Try again.')).toHaveCount(0)
  })

  test('blocked account shows the 403 message', async ({ page }) => {
    const blocked = await createStaff(s, { blocked: true })
    await page.goto('/login')
    await page.getByLabel('Email').fill(blocked.email)
    await page.getByLabel('Password', { exact: true }).fill(blocked.password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByText('This account is blocked. Contact your owner.')).toBeVisible()
  })

  test('password visibility toggle', async ({ page }) => {
    await page.goto('/login')
    const pw = page.getByLabel('Password', { exact: true })
    await expect(pw).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Show password' }).click()
    await expect(pw).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Hide password' }).click()
    await expect(pw).toHaveAttribute('type', 'password')
  })

  test('owner signs in with Enter and lands on /home', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('Email').fill(s.owner.email)
    await page.getByLabel('Password', { exact: true }).fill(s.owner.password)
    await page.getByLabel('Password', { exact: true }).press('Enter')
    await expect(page).toHaveURL(/\/home$/)
  })

  test('staff signs in, lands on /staff/home and the login is logged', async ({ page }) => {
    const before = Date.now()
    await page.goto('/login')
    await page.getByLabel('Email').fill(s.staff.email)
    await page.getByLabel('Password', { exact: true }).fill(s.staff.password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(/\/staff\/home$/)
    await expect
      .poll(async () => {
        const rows = await call<unknown>(`/v1/businesses/${s.businessId}/activity-log`, { token: s.staff.access })
        const list = (Array.isArray(rows) ? rows : ((rows as { items?: unknown[] }).items ?? [])) as {
          action_type: string
          created_at?: string
        }[]
        return list.some((r) => r.action_type === 'STAFF_LOGIN' && (!r.created_at || Date.parse(r.created_at + (r.created_at.endsWith('Z') ? '' : 'Z')) >= before - 60_000))
      })
      .toBe(true)
  })

  test('deep link is restored after sign-in', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('Email').fill(s.owner.email)
    await page.getByLabel('Password', { exact: true }).fill(s.owner.password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(/\/catalog$/)
  })

  test('notice query shows one toast', async ({ page }) => {
    await page.goto('/login?notice=owner_only')
    await expect(page.getByText('Accounts are created by your owner. Sign in with the credentials they shared.')).toBeVisible()
    await page.goto('/login?msg=exists')
    await expect(page.getByText('This email is already registered. Please sign in below.')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('forgot password link', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page).toHaveURL(/\/forgot-password$/)
  })

  test('API unreachable shows the network banner with Retry', async ({ page }) => {
    await page.route('**/v1/auth/login', (r) => r.abort('connectionrefused'))
    await page.goto('/login')
    await page.getByLabel('Email').fill(s.owner.email)
    await page.getByLabel('Password', { exact: true }).fill(s.owner.password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Connection problem' })).toBeVisible()
    await page.unroute('**/v1/auth/login')
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page).toHaveURL(/\/home$/)
  })
})

test.describe('splash (splash_page.dart)', () => {
  test('no tokens -> login', async ({ page }) => {
    await page.goto('/splash')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('valid session -> role home', async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
    await page.goto('/splash')
    await expect(page).toHaveURL(/\/staff\/home$/)
  })

  test('revoked refresh token -> login with session expired notice', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('hx.refresh', 'not-a-real-token'))
    await page.goto('/splash')
    await expect(page).toHaveURL(/\/login\?notice=session_expired$/)
    await expect(page.getByText('Session expired. Please sign in again.')).toBeVisible()
  })

  for (const code of [502, 503, 429]) {
    test(`server answers ${code} while restarting: stays signed in and opens by itself`, async ({ page }) => {
      test.setTimeout(60_000)
      await page.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t) }, s.staff.refresh)
      await page.route('**/v1/**', (r) => r.fulfill({ status: code, body: '' }))
      await page.goto('/stock')
      await expect(page.getByText('Still connecting. Retrying in 10 seconds…')).toBeVisible()
      expect(await page.evaluate(() => localStorage.getItem('hx.refresh'))).toBeTruthy()
      await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0)
      await page.unroute('**/v1/**')
      await expect(page).toHaveURL(/\/(stock|staff)/, { timeout: 25_000 })
    })
  }

  test('API down: auto retry message, then Retry and Use another account', async ({ page }) => {
    test.setTimeout(60_000)
    await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
    await page.route('**/v1/**', (r) => r.abort('connectionrefused'))
    await page.goto('/splash')
    await expect(page.getByText('Still connecting. Retrying in 10 seconds…')).toBeVisible()
    await expect(page.getByText("We couldn't refresh your session. Check your connection and tap Retry.")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Use another account' })).toBeVisible()
    await page.unroute('**/v1/**')
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page).toHaveURL(/\/home$/)
  })
})
