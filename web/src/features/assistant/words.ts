/** Every fixed word of the assistant in Malayalam. The figures and names come from the server; only labels are turned here. */
import type { Lang } from '@/features/guide/steps'

export const hasMalayalam = (t: string) => /[\u0D00-\u0D7F]/.test(t)

const ML: Record<string, string> = {
  // report titles and tabs
  Purchases: 'പർച്ചേസ്', Suppliers: 'സപ്ലയർമാർ', Brokers: 'ബ്രോക്കർമാർ', Items: 'ഐറ്റങ്ങൾ', Bills: 'ബില്ലുകൾ', Chart: 'ചാർട്ട്', 'Low stock': 'കുറവുള്ള സ്റ്റോക്ക്', 'Warehouse stock': 'വെയർഹൗസ് സ്റ്റോക്ക്',
  'Sold or missing': 'വിറ്റതോ കാണാത്തതോ', 'Stock check': 'സ്റ്റോക്ക് എണ്ണൽ', Deliveries: 'ഡെലിവറി', 'Price changes': 'വില മാറ്റം', 'Item not found': 'ഐറ്റം കിട്ടിയില്ല', 'Staff work': 'സ്റ്റാഫിന്റെ പണി', 'Your work': 'നിങ്ങളുടെ പണി', Alerts: 'അറിയിപ്പുകൾ', 'Shop status': 'കടയിലെ കാര്യം', Shop: 'കട',
  'Spend over time': 'വാങ്ങിയ തുക', 'Biggest items': 'കൂടുതൽ വാങ്ങിയവ', 'Work done': 'ചെയ്ത പണി', Work: 'പണി', 'Work each day': 'ഓരോ ദിവസത്തെ പണി', Kinds: 'തരം', 'What they are about': 'എന്തിനെക്കുറിച്ച്',
  'Order first': 'ആദ്യം വാങ്ങേണ്ടത്', 'Oldest first': 'പഴയത് ആദ്യം', 'Usual items': 'സ്ഥിരം ഐറ്റങ്ങൾ', 'Needs attention': 'ശ്രദ്ധിക്കേണ്ടത്', 'Last bought': 'അവസാനം വാങ്ങിയത്', 'Count these': 'ഇവ എണ്ണുക', 'Biggest changes': 'വലിയ മാറ്റങ്ങൾ', 'Went down the most': 'കൂടുതൽ കുറഞ്ഞവ', 'Last active': 'അവസാനം ചെയ്തത്', Latest: 'പുതിയത്',
  'All bills': 'എല്ലാ ബില്ലുകളും', Balance: 'ബാക്കി', Paid: 'കൊടുത്തത്', 'To pay': 'കൊടുക്കാനുള്ളത്', Late: 'വൈകിയത്', 'To come': 'വരാനുള്ളത്', Bought: 'വാങ്ങിയത്', 'Bought this month': 'ഈ മാസം വാങ്ങിയത്', 'Pay first': 'ആദ്യം കൊടുക്കേണ്ടത്', 'Newest first': 'പുതിയത് ആദ്യം',
  'What happened': 'എന്തൊക്കെ നടന്നു', 'Slow and fast stock': 'പതുക്കെയും വേഗത്തിലും പോകുന്നവ', 'Not moving': 'അനങ്ങാത്തത്', Slow: 'പതുക്കെ', Fast: 'വേഗം', 'Bill not found': 'ബിൽ കിട്ടിയില്ല', 'Supplier not found': 'സപ്ലയറെ കിട്ടിയില്ല', 'Broker not found': 'ബ്രോക്കറെ കിട്ടിയില്ല', 'Category not found': 'കാറ്റഗറി കിട്ടിയില്ല',
  Received: 'കിട്ടി', Counted: 'എണ്ണി', 'Goods received': 'സാധനം കിട്ടി', 'Purchase added': 'പർച്ചേസ് ചേർത്തു', 'System stock corrected': 'സിസ്റ്റം സ്റ്റോക്ക് തിരുത്തി', Sale: 'വിറ്റു', 'Used in the last 7 days': 'കഴിഞ്ഞ 7 ദിവസത്തിൽ എടുത്തു', 'No purchase or change is written': 'പർച്ചേസോ മാറ്റമോ എഴുതിയിട്ടില്ല', 'No due date': 'തീയതി ഇല്ല',
  Open: 'തുറക്കുക', 'Open Purchases': 'പർച്ചേസ് തുറക്കുക', 'Open bill': 'ബിൽ തുറക്കുക', 'Open the first bill': 'ആദ്യ ബിൽ തുറക്കുക', 'Open the guide': 'ഗൈഡ് തുറക്കുക', 'Receive goods': 'സാധനം സ്വീകരിക്കുക', 'Order it': 'ഓർഡർ ചെയ്യാം', 'Order now': 'ഓർഡർ ചെയ്യാം', 'Show them': 'കാണിക്കുക', Call: 'വിളിക്കുക',
  // figures
  Total: 'ആകെ', 'Average bill': 'ശരാശരി ബിൽ', Low: 'കുറവ്', Out: 'തീർന്നു', OK: 'ആവശ്യത്തിനുണ്ട്', 'Went down': 'കുറഞ്ഞു', 'Extra found': 'കൂടുതൽ കണ്ടു', 'Not checked': 'എണ്ണാത്തത്', Checked: 'എണ്ണിയത്', Waiting: 'വരാനുള്ളത്', 'Over 7 days': '7 ദിവസം കഴിഞ്ഞു', Value: 'തുക',
  'In warehouse': 'വെയർഹൗസിൽ', System: 'സിസ്റ്റം', 'Reorder level': 'കുറഞ്ഞ അളവ്', 'Purchase rate': 'വാങ്ങിയ റേറ്റ്', 'Selling rate': 'വിൽക്കുന്ന റേറ്റ്', 'Went up': 'കൂടിയത്', 'Came down': 'കുറഞ്ഞത്', Worked: 'പണി ചെയ്തവർ', Counts: 'എണ്ണൽ', 'Did not count': 'എണ്ണാത്തവർ', 'Not read': 'വായിക്കാത്തത്',
  'Stock changes': 'സ്റ്റോക്ക് മാറ്റം', Checklists: 'ചെക്ക്‌ലിസ്റ്റ്', 'New items': 'പുതിയ ഐറ്റങ്ങൾ', 'Items sold or missing': 'വിറ്റതോ കാണാത്തതോ ആയ ഐറ്റം', 'Low items': 'കുറവുള്ള ഐറ്റം', 'Deliveries received': 'കിട്ടിയ ഡെലിവറി', 'Not counted': 'എണ്ണാത്തത്', 'People who worked': 'പണി ചെയ്തവർ',
  'Same as before': 'മുമ്പത്തെപ്പോലെ', more: 'കൂടുതൽ', less: 'കുറവ്', 'No work recorded': 'പണി രേഖപ്പെടുത്തിയിട്ടില്ല', 'Waiting long': 'വൈകി', today: 'ഇന്ന്', never: 'ഇതുവരെ ഇല്ല',
  'System stock changed': 'സിസ്റ്റം സ്റ്റോക്ക് മാറ്റി', Damage: 'കേട്', Payments: 'പേയ്മെന്റ്', 'Stock without a bill': 'ബില്ലില്ലാത്ത സ്റ്റോക്ക്',
  Ordered: 'ഓർഡർ ചെയ്തു', Sent: 'അയച്ചു', 'On the way': 'വഴിയിലാണ്', 'Arrived, not counted': 'വന്നു, എണ്ണിയിട്ടില്ല', 'Being counted': 'എണ്ണുന്നു', 'Part received': 'കുറച്ച് കിട്ടി',
  'Changed System stock': 'സിസ്റ്റം സ്റ്റോക്ക് മാറ്റി', 'Goods arrived': 'സാധനം വന്നു', 'Checked a delivery': 'ഡെലിവറി പരിശോധിച്ചു', 'Added a delivery to stock': 'ഡെലിവറി സ്റ്റോക്കിൽ ചേർത്തു', 'Finished a checklist': 'ചെക്ക്‌ലിസ്റ്റ് തീർത്തു', 'Recorded use': 'ഉപയോഗം ചേർത്തു',
  Now: 'ഇപ്പോൾ', 'Last two purchases': 'അവസാനത്തെ രണ്ട് പർച്ചേസ്',
  // units
  bag: 'ബാഗ്', bags: 'ബാഗ്', box: 'ബോക്സ്', boxes: 'ബോക്സ്', tin: 'ടിൻ', tins: 'ടിൻ', piece: 'എണ്ണം', pieces: 'എണ്ണം', pcs: 'എണ്ണം', kg: 'കിലോ', day: 'ദിവസം', days: 'ദിവസം', unit: 'യൂണിറ്റ്', units: 'യൂണിറ്റ്',
  // buttons
  Today: 'ഇന്ന്', Yesterday: 'ഇന്നലെ', Week: 'ആഴ്ച', Month: 'മാസം', 'Choose days': 'ദിവസം', From: 'മുതൽ', To: 'വരെ', Show: 'കാണിക്കുക', Bars: 'ബാർ', Line: 'വര', Pie: 'വട്ടം', Supplier: 'സപ്ലയർ', Broker: 'ബ്രോക്കർ',
  'Order these items': 'ഇവ ഓർഡർ ചെയ്യാം', 'Order this item': 'ഓർഡർ ചെയ്യാം', 'Open Stock': 'സ്റ്റോക്ക് തുറക്കുക', 'Open full report': 'മുഴുവൻ റിപ്പോർട്ട്', 'Open reports': 'റിപ്പോർട്ട് തുറക്കുക', 'Open stock report': 'സ്റ്റോക്ക് റിപ്പോർട്ട്', 'Open the oldest': 'പഴയത് തുറക്കുക', 'Open item': 'ഐറ്റം തുറക്കുക', 'Open Contacts': 'കോൺടാക്ട്', 'Open activity': 'പണികൾ കാണുക', 'Open alerts': 'അറിയിപ്പുകൾ', 'Open the full list': 'മുഴുവൻ ലിസ്റ്റ് തുറക്കുക', 'Could not load these days. Try again.': 'ഈ ദിവസങ്ങൾ കിട്ടിയില്ല. ഒന്നുകൂടി നോക്കൂ.',
  // while it works
  Thinking: 'നോക്കുന്നു', Working: 'നോക്കുന്നു', 'Understanding your request': 'മനസ്സിലാക്കുന്നു', 'Understanding what you said': 'പറഞ്ഞത് മനസ്സിലാക്കുന്നു', 'Preparing the report': 'റിപ്പോർട്ട് തയ്യാറാക്കുന്നു', 'Searching items': 'ഐറ്റം തിരയുന്നു', 'Checking stock': 'സ്റ്റോക്ക് നോക്കുന്നു', 'Checking deliveries': 'ഡെലിവറി നോക്കുന്നു', 'Totalling purchases': 'പർച്ചേസ് കൂട്ടുന്നു', 'Checking low stock': 'കുറവുള്ളത് നോക്കുന്നു', 'Looking up purchases': 'പർച്ചേസ് നോക്കുന്നു', 'Preparing the purchase': 'പർച്ചേസ് തയ്യാറാക്കുന്നു', 'Preparing the item': 'ഐറ്റം തയ്യാറാക്കുന്നു', 'Preparing the count': 'എണ്ണം തയ്യാറാക്കുന്നു', 'Preparing the stock change': 'സ്റ്റോക്ക് മാറ്റം തയ്യാറാക്കുന്നു', 'Finding the last purchase': 'കഴിഞ്ഞ പർച്ചേസ് നോക്കുന്നു', 'Preparing the voice': 'ശബ്ദം തയ്യാറാക്കുന്നു',
  'Connecting…': 'കണക്ട് ചെയ്യുന്നു…', Listening: 'കേൾക്കുന്നു, പറയൂ', 'Thinking…': 'നോക്കുന്നു…', Speaking: 'സംസാരിക്കുന്നു', 'Paused. Tap the circle to talk': 'നിർത്തി. സംസാരിക്കാൻ വട്ടത്തിൽ തൊടുക',
  // the page
  'Ask or tell me anything': 'എന്തും ചോദിക്കാം, പറയാം', 'How can I help?': 'എന്താണ് വേണ്ടത്?', 'New chat': 'പുതിയ ചാറ്റ്', 'Earlier chats': 'പഴയ ചാറ്റുകൾ', 'How to use this': 'എങ്ങനെ ഉപയോഗിക്കാം', Retry: 'വീണ്ടും നോക്കുക', 'Something went wrong.': 'എന്തോ ശരിയായില്ല.', 'I could not read that recording.': 'ആ റെക്കോർഡിങ് കിട്ടിയില്ല.',
  'Photo of notebook or bill': 'നോട്ട്ബുക്കിന്റെയോ ബില്ലിന്റെയോ ഫോട്ടോ', 'Fills in the purchase and new items': 'പർച്ചേസും പുതിയ ഐറ്റവും പൂരിപ്പിക്കും', 'Start a purchase': 'പർച്ചേസ് തുടങ്ങുക', 'Say or type what you bought': 'വാങ്ങിയത് പറയുക, അല്ലെങ്കിൽ ടൈപ്പ് ചെയ്യുക', 'Repeat last purchase': 'കഴിഞ്ഞ പർച്ചേസ് വീണ്ടും', "Copy a supplier's last order": 'സപ്ലയറുടെ കഴിഞ്ഞ ഓർഡർ പകർത്തും',
  'Cancelled. Nothing was saved.': 'വേണ്ടെന്ന് വെച്ചു. ഒന്നും സേവ് ചെയ്തില്ല.', 'Nothing changes until you confirm.': 'നിങ്ങൾ ഉറപ്പിക്കുന്നതു വരെ ഒന്നും മാറില്ല.', Confirmed: 'ഉറപ്പിച്ചു', 'Cancelled. Nothing was changed.': 'വേണ്ടെന്ന് വെച്ചു. ഒന്നും മാറിയില്ല.', Cancel: 'വേണ്ട', 'Save anyway': 'എന്നാലും സേവ് ചെയ്യുക', 'Saving…': 'സേവ് ചെയ്യുന്നു…', 'Try again': 'വീണ്ടും നോക്കുക', Confirm: 'ഉറപ്പിക്കുക', 'Done. Saved.': 'ശരി, സേവ് ചെയ്തു.',
}

type Turn = (...x: string[]) => string
const one = (v: string) => ML[v] ?? v
/** Labels with a name or a figure inside. */
const SHAPES: [RegExp, Turn][] = [
  [/^Bill (\S+)$/, (n) => `ബിൽ ${n}`],
  [/^To pay (.+)$/, (n) => `${n}: കൊടുക്കാനുള്ളത്`],
  [/^History of (.+)$/, (n) => `${n}: നടന്നത്`],
  [/^(\d+) days? late$/, (n) => `${n} ദിവസം വൈകി`],
  [/^No movement for (\d+) days$/, (n) => `${n} ദിവസമായി അനക്കമില്ല`],
  [/^Due (\d.+)$/, (d) => `${d}-ന് കൊടുക്കണം`],
  [/^(\S+) · Due (.+)$/, (b, d) => `${b} · ${d}-ന് കൊടുക്കണം`],
  [/^Spend by (supplier|broker)$/, (w) => `${w === 'broker' ? 'ബ്രോക്കർ' : 'സപ്ലയർ'} തിരിച്ച് തുക`],
  [/^Purchases from (.+)$/, (n) => `${n}: പർച്ചേസ്`],
  [/^Price per (\w+)$/, (u) => `ഒരു ${one(u)} വില`],
  [/^a (\w+)$/, (u) => `/ ${one(u)}`],
  [/^of (\d+)$/, (n) => `${n} പേരിൽ`],
  [/^System ([\d.,-]+)$/, (n) => `സിസ്റ്റം ${n}`],
  [/^Reorder level ([\d.,]+) (\w+)$/, (n, u) => `കുറഞ്ഞ അളവ് ${n} ${one(u)}`],
  [/^Order ([\d.,]+) (\w+) or more$/, (n, u) => `${n} ${one(u)} എങ്കിലും വാങ്ങുക`],
  [/^Last (\d.+)$/, (d) => `അവസാനം ${d}`],
  [/^(\d+) purchases?$/, (n) => `${n} പർച്ചേസ്`],
  [/^Had (.+), now (.+)$/, (a, b) => `ഉണ്ടായിരുന്നത് ${a}, ഇപ്പോൾ ${b}`],
  [/^Was (.+) a (\w+)\. (Up|Down) (.+)$/, (p, u, w, n) => `മുമ്പ് ${p} / ${one(u)}. ${n} ${w === 'Up' ? 'കൂടി' : 'കുറഞ്ഞു'}`],
  [/^(Up|Down) (.+%)$/, (w, n) => `${n} ${w === 'Up' ? 'കൂടി' : 'കുറഞ്ഞു'}`],
  [/^yesterday (.+)$/, (t) => `ഇന്നലെ ${t}`],
  [/^Counted: (.+)$/, (n) => `എണ്ണിയത്: ${n}`],
  [/^(\d\d \w{3}) to (\d\d \w{3} \d{4})$/, (a, b) => `${a} മുതൽ ${b} വരെ`],
  [/^(Today|Yesterday|\d\d \w{3}) · (.+?)(?: (items))? · (.+)$/, (d, x, many, b) => `${one(d)} · ${x}${many ? ' ഐറ്റം' : ''} · ${b}`],
  [/^(\S+) · (Ordered|Sent|On the way|Arrived, not counted|Being counted|Counted|Part received)$/, (b, st) => `${b} · ${one(st)}`],
]

/** A label in the chosen language. A name, or anything not known, stays as it is. */
export function word(s: string, lang: Lang): string {
  if (lang !== 'ml' || !s) return s
  if (ML[s]) return ML[s]
  for (const [re, turn] of SHAPES) { const m = re.exec(s); if (m) return turn(...m.slice(1).map((x) => x ?? '')) }
  return s
}
