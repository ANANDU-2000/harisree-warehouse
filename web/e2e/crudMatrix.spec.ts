import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

/** Create / edit / delete for every entity, as owner and as staff, straight against the API. Staff may only touch items. */
let s: Seeded
let b: string
test.beforeAll(async () => { s = await seed(); b = `/v1/businesses/${s.businessId}` })

const API = `http://127.0.0.1:${8010 + Number(process.env.E2E_SLOT ?? 0)}`
async function raw(method: string, path: string, token: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Forwarded-For': `10.254.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, json: text ? (() => { try { return JSON.parse(text) } catch { return text } })() : null }
}
const tag = () => Math.random().toString(36).slice(2, 7).toUpperCase()

test('owner: category, subcategory, item, supplier, broker, purchase all create → edit → delete', async () => {
  const o = s.owner.access
  const cat = await raw('POST', `${b}/item-categories`, o, { name: `CM Cat ${tag()}` }); expect(cat.status).toBe(201)
  expect((await raw('PATCH', `${b}/item-categories/${cat.json.id}`, o, { name: `CM Cat ${tag()} X` })).status).toBe(200)
  const sub = await raw('POST', `${b}/item-categories/${cat.json.id}/category-types`, o, { name: `CM Sub ${tag()}` }); expect(sub.status).toBe(201)
  const item = await raw('POST', `${b}/catalog-items`, o, { category_id: cat.json.id, type_id: sub.json.id, name: `CM ITEM ${tag()} 10KG`, default_unit: 'bag', default_kg_per_bag: 10 }); expect(item.status).toBe(201)
  expect((await raw('PATCH', `${b}/catalog-items/${item.json.id}`, o, { name: `CM ITEM ${tag()} 10KG` })).status).toBe(200)
  const sup = await raw('POST', `${b}/suppliers`, o, { name: `CM Sup ${tag()}`, phone: '9876500011' }); expect(sup.status).toBe(201)
  expect((await raw('PATCH', `${b}/suppliers/${sup.json.id}`, o, { name: `CM Sup ${tag()} X`, phone: '9876500012' })).status).toBe(200)
  const br = await raw('POST', `${b}/brokers`, o, { name: `CM Broker ${tag()}`, commission_type: 'percent', commission_value: 1 }); expect(br.status).toBe(201)
  expect((await raw('PATCH', `${b}/brokers/${br.json.id}`, o, { commission_value: 2 })).status).toBe(200)
  const ref = await createSupplierAndItem(s, `CM PSup ${tag()}`, `CM PITEM ${tag()} 50KG`)
  const p = await createPurchase(s, ref, { qty: 3 })
  expect((await raw('PATCH', `${b}/trade-purchases/${p.id}/payment`, o, { paid_amount: '100' })).status).toBe(200)
  expect((await raw('DELETE', `${b}/trade-purchases/${p.id}`, o)).status).toBe(204)
  expect((await raw('GET', `${b}/trade-purchases/${p.id}`, o)).json.status).toBe('deleted') // soft delete keeps history
  expect((await raw('DELETE', `${b}/brokers/${br.json.id}`, o)).status).toBe(204)
  expect((await raw('DELETE', `${b}/suppliers/${sup.json.id}`, o)).status).toBe(204)
  expect((await raw('DELETE', `${b}/catalog-items/${item.json.id}`, o)).status).toBe(204)
  expect((await raw('DELETE', `${b}/item-categories/${cat.json.id}`, o)).status).toBe(204)
})

test('staff: can create and edit items, cannot touch suppliers, brokers, categories or purchases', async () => {
  const st = s.staff.access
  const ref = await createSupplierAndItem(s, `CM SSup ${tag()}`, `CM SITEM ${tag()} 50KG`)
  const cat = (await raw('GET', `${b}/item-categories`, st)).json[0]
  const sub = (await raw('GET', `${b}/item-categories/${cat.id}/category-types`, st)).json[0]
  const made = await raw('POST', `${b}/catalog-items`, st, { category_id: cat.id, type_id: sub.id, name: `CM STAFF ${tag()} 5KG`, default_unit: 'bag', default_kg_per_bag: 5 })
  expect(made.status).toBe(201)
  expect((await raw('PATCH', `${b}/catalog-items/${made.json.id}`, st, { name: `CM STAFF ${tag()} 5KG` })).status).toBe(200)
  // writes the owner keeps
  expect((await raw('POST', `${b}/suppliers`, st, { name: 'x', phone: '9876500013' })).status).toBe(403)
  expect((await raw('PATCH', `${b}/suppliers/${ref.supplierId}`, st, { name: 'y' })).status).toBe(403)
  expect((await raw('DELETE', `${b}/suppliers/${ref.supplierId}`, st)).status).toBe(403)
  expect((await raw('POST', `${b}/brokers`, st, { name: 'x' })).status).toBe(403)
  expect((await raw('POST', `${b}/item-categories`, st, { name: 'x' })).status).toBe(403)
  expect((await raw('DELETE', `${b}/catalog-items/${made.json.id}`, st)).status).toBe(403)
  const p = await createPurchase(s, ref, { qty: 2 })
  expect((await raw('DELETE', `${b}/trade-purchases/${p.id}`, st)).status).toBe(403)
  expect((await raw('PATCH', `${b}/trade-purchases/${p.id}/payment`, st, { paid_amount: '10' })).status).toBe(403)
})

test('stock update (system) and physical count both reflect on the list, staff included', async () => {
  const ref = await createSupplierAndItem(s, `CM StSup ${tag()}`, `CM STOCK ${tag()} 50KG`)
  const o = s.owner.access
  const patch = await raw('PATCH', `${b}/stock/${ref.itemId}`, o, { new_qty: 12, adjustment_type: 'correction', reason: 'matrix' })
  expect([200, 201]).toContain(patch.status)
  const row = (await raw('GET', `${b}/stock/list?per_page=10&q=${encodeURIComponent(ref.itemName)}`, s.staff.access)).json.items.find((x: { name: string }) => x.name === ref.itemName.toUpperCase() || x.name === ref.itemName)
  expect(Number(row.current_stock)).toBe(12)
})
