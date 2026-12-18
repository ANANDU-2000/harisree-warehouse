/** Access token lives in memory only; refresh token in localStorage (rotated on every refresh). */
const REFRESH_KEY = 'hx.refresh'
let accessToken: string | null = null

export const tokenStore = {
  access: () => accessToken,
  refresh: () => localStorage.getItem(REFRESH_KEY),
  set(access: string, refresh: string) {
    accessToken = access
    localStorage.setItem(REFRESH_KEY, refresh)
  },
  clear() {
    accessToken = null
    localStorage.removeItem(REFRESH_KEY)
  },
}
