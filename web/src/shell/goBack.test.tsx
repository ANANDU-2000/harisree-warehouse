import { act, fireEvent, render, screen } from '@testing-library/react'
import { createBrowserRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { BackBtn } from '@/features/contacts/BackBtn'
import { useGoBack } from './titleHooks'

function Item() {
  const goBack = useGoBack('/stock')
  return <><p data-testid="at">{useLocation().pathname}</p><button type="button" onClick={goBack}>Back</button></>
}
const Where = () => <p data-testid="at">{useLocation().pathname}</p>
const Edit = () => <><Where /><BackBtn history to="/catalog/item/7" /></>

function start(path: string) {
  window.history.replaceState(null, '', path)
  const router = createBrowserRouter([
    { path: '/stock', element: <Where /> },
    { path: '/catalog/item/:id', element: <Item /> },
    { path: '/catalog/item/:id/edit', element: <Edit /> },
  ])
  render(<RouterProvider router={router} />)
  return router
}
const at = () => screen.getByTestId('at').textContent
const back = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); await new Promise((r) => setTimeout(r, 20)) }) }

afterEach(() => { document.body.innerHTML = '' })

test('back on a page that was opened first goes to its parent page instead of doing nothing', async () => {
  start('/catalog/item/7')
  expect(at()).toBe('/catalog/item/7')
  await back()
  expect(at()).toBe('/stock')
})

test('back after opening the item from the stock list returns to the list', async () => {
  const router = start('/stock')
  await act(async () => { await router.navigate('/catalog/item/7') })
  await back()
  expect(at()).toBe('/stock')
})

test('back on the edit page returns to the item without adding a second copy of it', async () => {
  const router = start('/stock')
  await act(async () => { await router.navigate('/catalog/item/7') })
  await act(async () => { await router.navigate('/catalog/item/7/edit') })
  await back()
  expect(at()).toBe('/catalog/item/7')
  await back()
  expect(at()).toBe('/stock')
})
