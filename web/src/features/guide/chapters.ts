/** The user guide as one page, in the order of the work: start, buy, receive, count, ask. The page topics come from steps.ts; the parts that have no page of their own are written here. */
import { TOPICS, type Topic } from './steps'

type Role = 'owner' | 'admin' | 'manager' | 'staff'
export interface Part { topic: Topic; to?: string }
export interface Chapter { key: string; title: { en: string; ml: string }; parts: Part[] }

const T = (key: string, en: string, ml: string, steps: [string, string][]): Topic => ({ key, title: { en, ml }, steps: steps.map(([a, b]) => ({ en: a, ml: b })) })

/** The whole job in five lines, shown first. */
export const FLOW: { en: string; ml: string }[] = [
  { en: 'Buy: enter the purchase.', ml: 'വാങ്ങുക: പർച്ചേസ് ചേർക്കുക.' },
  { en: 'Receive: the vehicle comes, count the goods, press Receive. Now System goes up.', ml: 'റിസീവ്: വണ്ടി വരുമ്പോൾ എണ്ണി റിസീവ് അമർത്തുക. അപ്പോൾ സിസ്റ്റം കൂടും.' },
  { en: 'Count: staff count the shelf each day. That is Physical.', ml: 'എണ്ണുക: സ്റ്റാഫ് ദിവസവും ഷെൽഫ് എണ്ണുക. അതാണ് ഫിസിക്കൽ.' },
  { en: 'Compare: System minus Physical is what was sold, or is missing.', ml: 'ഒത്തുനോക്കുക: സിസ്റ്റവും ഫിസിക്കലും തമ്മിലുള്ള വ്യത്യാസം വിറ്റതോ കാണാതായതോ ആണ്.' },
  { en: 'Order again: low items come to the top.', ml: 'വീണ്ടും വാങ്ങുക: കുറവുള്ളവ മുകളിൽ വരും.' },
]

const OWN: Record<string, Topic> = {
  begin: T('begin', 'Open the app and sign in', 'ആപ്പ് തുറന്ന് സൈൻ ഇൻ ചെയ്യുക', [
    ['Open the address of the shop in Chrome and sign in with the email and password the owner gave you.', 'കടയുടെ അഡ്രസ് ക്രോമിൽ തുറന്ന്, ഓണർ തന്ന ഇമെയിലും പാസ്‌വേഡും വെച്ച് സൈൻ ഇൻ ചെയ്യുക.'],
    ['In the Chrome menu press “Add to Home screen”. Now it opens like any other app.', 'ക്രോം മെനുവിൽ “Add to Home screen” അമർത്തുക. ഇനി മറ്റ് ആപ്പ് പോലെ തുറക്കാം.'],
    ['Allow notifications, camera and microphone when it asks.', 'നോട്ടിഫിക്കേഷൻ, ക്യാമറ, മൈക്ക് എന്നിവ ചോദിക്കുമ്പോൾ അനുവദിക്കുക.'],
    ['New versions come by themselves. If the old look stays, close the app and open it again.', 'പുതിയ പതിപ്പ് തനിയെ വരും. പഴയതാണ് കാണുന്നതെങ്കിൽ ആപ്പ് അടച്ച് വീണ്ടും തുറക്കുക.'],
  ]),
  roles: T('roles', 'Who can do what', 'ആർക്ക് എന്തൊക്കെ ചെയ്യാം', [
    ['Owner: everything, with money, users, AI keys and limits.', 'ഓണർ: എല്ലാം ചെയ്യാം. പണം, യൂസർമാർ, എ ഐ കീ, പരിധി, എല്ലാം.'],
    ['Admin and manager: the daily work, as far as the owner allows it.', 'അഡ്മിനും മാനേജരും: ദിവസവുമുള്ള ജോലികൾ, ഓണർ അനുവദിച്ചത്ര.'],
    ['Staff: count, receive, scan, search and call. Staff never see prices.', 'സ്റ്റാഫ്: എണ്ണൽ, റിസീവ്, സ്കാൻ, തിരയൽ, വിളി. സ്റ്റാഫിന് വില കാണില്ല.'],
    ['The owner adds people in Settings, Business, Users and roles.', 'പുതിയ ആളുകളെ ഓണർ സെറ്റിങ്സിൽ ബിസിനസ്, യൂസേഴ്സ് എന്നതിൽ ചേർക്കും.'],
  ]),
  people: T('people', 'Add, block or delete a person', 'ആളെ ചേർക്കാൻ, ബ്ലോക്ക് ചെയ്യാൻ, ഒഴിവാക്കാൻ', [
    ['Open Settings, Business, Users and roles. Press the blue + to add a person and choose the role.', 'സെറ്റിങ്സിൽ Business, Users & roles തുറക്കുക. നീല + അമർത്തി ആളെ ചേർത്ത് റോൾ തിരഞ്ഞെടുക്കുക.'],
    ['Tap a person. The pencil changes the name, phone and role.', 'ആളുടെ പേരിൽ അമർത്തുക. പെൻസിൽ അമർത്തിയാൽ പേരും ഫോണും റോളും മാറ്റാം.'],
    ['Under Account: Block stops the login at once. Unblock opens it again.', 'Account എന്ന ഭാഗത്ത് Block അമർത്തിയാൽ ലോഗിൻ ഉടനെ നിൽക്കും. Unblock അമർത്തിയാൽ വീണ്ടും കിട്ടും.'],
    ['Delete is the red line below. The person cannot sign in, but the old work stays in the history.', 'താഴെയുള്ള ചുവന്ന Delete അമർത്തിയാൽ ആൾക്ക് കയറാൻ പറ്റില്ല. പഴയ ജോലികൾ ഹിസ്റ്ററിയിൽ ഉണ്ടാകും.'],
    ['Activity shows what that person did in 30 days. Permissions shows what they may do.', 'Activity-യിൽ ആ ആൾ 30 ദിവസം ചെയ്തത് കാണാം. Permissions-ൽ എന്തൊക്കെ ചെയ്യാം എന്ന് കാണാം.'],
  ]),
  ask: T('ask', 'What you can ask', 'എന്തൊക്കെ ചോദിക്കാം', [
    ['Choose മലയാളം or English at the top of the Assistant. With മലയാളം every answer is in Malayalam.', 'അസിസ്റ്റന്റിന്റെ മുകളിൽ മലയാളം തിരഞ്ഞെടുക്കുക. പിന്നെ എല്ലാ ഉത്തരവും മലയാളത്തിൽ വരും.'],
    ['These work even without an AI key: What is low? Purchases today. Deliveries pending. Who sells sugar?', 'ഇവ എ ഐ കീ ഇല്ലാതെയും കിട്ടും: എന്താണ് കുറവ്? ഇന്നത്തെ പർച്ചേസ്. വരാനുള്ള സാധനം. പഞ്ചസാര ആരാണ് തരുന്നത്?'],
    ['Other questions, live talk and photos need the AI key that the owner adds once.', 'മറ്റു ചോദ്യങ്ങൾക്കും ലൈവ് സംസാരത്തിനും ഫോട്ടോയ്ക്കും ഓണർ ഒരിക്കൽ എ ഐ കീ ചേർക്കണം.'],
  ]),
  key: T('key', 'Set up the AI key (once)', 'എ ഐ കീ ചേർക്കാൻ (ഒരിക്കൽ മാത്രം)', [
    ['Open aistudio.google.com/apikey, sign in with Google and create a key. Turn on billing there, or the free limit ends quickly.', 'aistudio.google.com/apikey തുറന്ന് ഗൂഗിൾ അക്കൗണ്ടിൽ കീ ഉണ്ടാക്കുക. അവിടെ ബില്ലിങ് ഓൺ ചെയ്യുക. ഇല്ലെങ്കിൽ സൗജന്യ പരിധി വേഗം തീരും.'],
    ['In Harisree open Settings, AI and guide, AI usage and keys. Paste the key and press Save key.', 'ഹരിശ്രീയിൽ സെറ്റിങ്സ്, AI and guide, AI usage and keys തുറക്കുക. കീ പേസ്റ്റ് ചെയ്ത് Save key അമർത്തുക.'],
    ['Press Test all. Every line must say “works”. If not, the line says why.', 'Test all അമർത്തുക. എല്ലാ വരിയിലും “works” എന്ന് വരണം. ഇല്ലെങ്കിൽ കാരണം അവിടെ കാണാം.'],
  ]),
  chatgpt: T('chatgpt', 'Connect ChatGPT or Claude', 'ചാറ്റ് ജി പി ടി, ക്ലോഡ് എന്നിവ ചേർക്കാൻ', [
    ['Use a computer. In Harisree open Settings, Connected AI, turn the switch on and copy the address.', 'കമ്പ്യൂട്ടറിൽ ചെയ്യുക. ഹരിശ്രീയിൽ സെറ്റിങ്സ്, Connected AI തുറന്ന്, സ്വിച്ച് ഓൺ ചെയ്ത് അഡ്രസ് കോപ്പി ചെയ്യുക.'],
    ['In the same browser open chatgpt.com or claude.ai and add the address there. The pictures are in “Show steps”.', 'അതേ ബ്രൗസറിൽ chatgpt.com അല്ലെങ്കിൽ claude.ai തുറന്ന് അഡ്രസ് അവിടെ ചേർക്കുക. ചിത്രങ്ങൾ “Show steps” എന്നതിലുണ്ട്.'],
    ['A Harisree window opens. Stay in that window, sign in there if it asks, and press Allow.', 'ഹരിശ്രീയുടെ ഒരു വിൻഡോ തുറക്കും. ആ വിൻഡോയിൽത്തന്നെ നിൽക്കുക. ചോദിച്ചാൽ അവിടെത്തന്നെ സൈൻ ഇൻ ചെയ്ത് Allow അമർത്തുക.'],
    ['“Missing OAuth callback data” means the sign-in ended in another window. Close it and press Connect again on chatgpt.com.', '“Missing OAuth callback data” എന്ന് കണ്ടാൽ സൈൻ ഇൻ വേറെ വിൻഡോയിലാണ് തീർന്നത്. അത് അടച്ച് chatgpt.com-ൽ വീണ്ടും Connect അമർത്തുക.'],
  ]),
  whatsapp: T('whatsapp', 'Send a bill on WhatsApp', 'ബില്ല് വാട്സാപ്പിൽ അയക്കാൻ', [
    ['Open the bill. Press “To the supplier” for the PDF with prices, or “To staff, no prices”. Then choose the person in WhatsApp.', 'ബില്ല് തുറക്കുക. വിലയുള്ള PDF അയക്കാൻ “To the supplier”, വിലയില്ലാത്തത് അയക്കാൻ “To staff, no prices” അമർത്തുക. പിന്നെ വാട്സാപ്പിൽ ആളെ തിരഞ്ഞെടുക്കുക.'],
    ['With the Meta keys in Settings, Connections, new orders go to your chosen staff by themselves, one minute after you save.', 'സെറ്റിങ്സിൽ Connections എന്നതിൽ മെറ്റയുടെ കീ ചേർത്താൽ, സേവ് ചെയ്ത് ഒരു മിനിറ്റ് കഴിഞ്ഞ് പുതിയ ഓർഡർ സ്റ്റാഫിന് തനിയെ പോകും.'],
    ['The bill shows for each person: waiting, sent, delivered, or why it failed. “Send again” is next to it.', 'ഓരോ ആൾക്കും പോയോ, കിട്ടിയോ, അല്ലെങ്കിൽ എന്തുകൊണ്ട് പോയില്ല, എന്ന് ബില്ലിൽ കാണാം. “Send again” അടുത്തുതന്നെയുണ്ട്.'],
  ]),
  anyai: T('anyai', 'A bill photo with ChatGPT, Claude or Gemini', 'ചാറ്റ് ജി പി ടി, ക്ലോഡ്, ജെമിനി എന്നിവയിലെ ബില്ല് ഫോട്ടോ', [
    ['ChatGPT uses Harisree only when you call it: type @, choose Harisree, attach the photo and write “Prepare this bill”. Do this in every message.', 'ചാറ്റ് ജി പി ടി തനിയെ ഹരിശ്രീ ഉപയോഗിക്കില്ല. @ ടൈപ്പ് ചെയ്ത് Harisree തിരഞ്ഞെടുത്ത്, ഫോട്ടോ ചേർത്ത്, “Prepare this bill” എന്ന് എഴുതുക. ഓരോ മെസേജിലും ഇത് വേണം.'],
    ['If @ does not show Harisree, your plan does not have it. Use the next way, it works with every AI.', '@ അടിച്ചിട്ട് Harisree കാണുന്നില്ലെങ്കിൽ നിങ്ങളുടെ പ്ലാനിൽ അത് ഇല്ല. അടുത്ത വഴി ഏത് എ ഐയിലും നടക്കും.'],
    ['In Settings, Connected AI press “Copy request”. Paste it in any AI together with the photo. Copy its answer, come back and press “Paste text”.', 'സെറ്റിങ്സിൽ Connected AI തുറന്ന് “Copy request” അമർത്തുക. ഫോട്ടോയോടൊപ്പം ഏത് എ ഐയിലും പേസ്റ്റ് ചെയ്യുക. ഉത്തരം കോപ്പി ചെയ്ത് തിരികെ വന്ന് “Paste text” അമർത്തുക.'],
    ['On Android, share a photo or text from any app and choose Harisree.', 'ആൻഡ്രോയ്ഡിൽ ഏത് ആപ്പിൽ നിന്നും ഫോട്ടോയോ എഴുത്തോ ഷെയർ ചെയ്ത് Harisree തിരഞ്ഞെടുക്കാം.'],
    ['Nothing is saved until you check the form and tap Save.', 'ഫോം നോക്കി സേവ് അമർത്തുന്നതുവരെ ഒന്നും സേവ് ആവില്ല.'],
  ]),
  fix: T('fix', 'Something not working?', 'എന്തെങ്കിലും പ്രശ്നമുണ്ടോ?', [
    ['Numbers look old: open Settings, Troubleshooting, and press Refresh all stats.', 'കണക്ക് പഴയതാണെന്ന് തോന്നിയാൽ സെറ്റിങ്സിൽ ട്രബിൾഷൂട്ടിങ് എടുത്ത് റിഫ്രഷ് അമർത്തുക.'],
    ['No internet: a stock count is kept on the phone and sent when the internet is back.', 'ഇന്റർനെറ്റ് ഇല്ലെങ്കിൽ എണ്ണിയത് ഫോണിൽ സൂക്ഷിക്കും. ഇന്റർനെറ്റ് വരുമ്പോൾ തനിയെ അയക്കും.'],
    ['The app does not open: the shop’s server PC must be on and have internet.', 'ആപ്പ് തുറക്കുന്നില്ലെങ്കിൽ കടയിലെ സെർവർ കമ്പ്യൂട്ടർ ഓണാണോ, ഇന്റർനെറ്റ് ഉണ്ടോ എന്ന് നോക്കുക.'],
    ['Microphone or camera is off: allow it for this app in the phone settings, and open the app with its https address.', 'മൈക്കോ ക്യാമറയോ കിട്ടുന്നില്ലെങ്കിൽ ഫോൺ സെറ്റിങ്സിൽ ഈ ആപ്പിന് അനുമതി കൊടുക്കുക.'],
    ['“Not set up yet” in the Assistant: the owner must add the AI key.', 'അസിസ്റ്റന്റിൽ “സെറ്റ് ചെയ്തിട്ടില്ല” എന്ന് കണ്ടാൽ ഓണർ എ ഐ കീ ചേർക്കണം.'],
    ['A button is missing: some actions need permission. Ask the owner.', 'ഒരു ബട്ടൺ കാണുന്നില്ലെങ്കിൽ അതിന് അനുമതി വേണം. ഓണറോട് ചോദിക്കുക.'],
  ]),
}

const PLAN: [string, string, string, string[]][] = [
  ['start', 'Start', 'തുടക്കം', ['begin', 'roles', 'home', 'staff-home']],
  ['buy', 'Buy', 'വാങ്ങുക', ['contacts', 'purchases', 'purchase-new', 'item-entry', 'photo', 'whatsapp']],
  ['receive', 'Receive', 'റിസീവ്', ['deliveries', 'receive']],
  ['stock', 'Stock and count', 'സ്റ്റോക്കും എണ്ണലും', ['stock', 'item', 'scan', 'search']],
  ['reports', 'Reports and alerts', 'റിപ്പോർട്ടും അറിയിപ്പും', ['reports', 'ai-report', 'alerts']],
  ['talk', 'Assistant', 'അസിസ്റ്റന്റ്', ['ask', 'assistant', 'learning']],
  ['setup', 'Settings and AI', 'സെറ്റിങ്സും എ ഐയും', ['people', 'settings', 'key', 'ai-usage', 'connected-ai', 'chatgpt', 'anyai', 'waiting', 'connections']],
  ['help', 'Help', 'സഹായം', ['fix']],
]
const NOT_STAFF = new Set(['whatsapp', 'home', 'contacts', 'purchases', 'purchase-new', 'item-entry', 'reports', 'ai-report', 'people', 'settings', 'ai-usage'])
const OWNER = new Set(['key', 'connected-ai', 'chatgpt', 'anyai', 'waiting', 'connections'])
const STAFF = new Set(['staff-home', 'deliveries'])

/** The guide for one role: nobody reads about a page they cannot open. */
export function chaptersFor(role: Role): Chapter[] {
  const may = (k: string) => (role === 'staff' ? !NOT_STAFF.has(k) && !OWNER.has(k) : !STAFF.has(k) && (role === 'owner' || !OWNER.has(k)))
  return PLAN.map(([key, en, ml, keys]) => ({
    key, title: { en, ml },
    parts: keys.filter(may).map((k) => { const topic = OWN[k] ?? TOPICS.find((t) => t.key === k)!; return { topic, to: role === 'staff' ? topic.go?.staff : topic.go?.owner } }),
  })).filter((c) => c.parts.length > 0)
}
