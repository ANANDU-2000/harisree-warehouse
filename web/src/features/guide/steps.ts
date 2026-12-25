/** Every word of the voice guide and the User guide, in English and spoken Malayalam. One place, so both always say the same.
 * `at` = the real button or part to light up (first one on screen wins); a step whose part is not on screen is left out.
 * Changed a text? Run `node scripts/guide-voices.mjs` to make its voice file again; until then the phone's own voice reads it. */
export type Lang = 'en' | 'ml'
export interface Step { at?: string; en: string; ml: string }
export interface Topic {
  key: string
  title: { en: string; ml: string }
  /** the page it belongs to */
  match?: RegExp
  /** where "Whole app" opens it, for the owner's menu and for staff */
  go?: { owner?: string; staff?: string }
  steps: Step[]
}

export const TOPICS: Topic[] = [
  {
    key: 'home', title: { en: 'Home', ml: 'ഹോം' }, match: /^\/home$/, go: { owner: '/home' }, steps: [
      { at: '[data-testid=home-physical]', en: 'Warehouse is what staff counted on the shelf, plus goods received after that count. This is the real stock.', ml: 'വെയർഹൗസ് എന്നത് സ്റ്റാഫ് എണ്ണിയ സ്റ്റോക്കും അതിനു ശേഷം വന്ന സാധനങ്ങളും ചേർന്നതാണ്. ഇതാണ് ശരിക്കുള്ള സ്റ്റോക്ക്.' },
      { at: '[data-testid=home-system]', en: 'System is what the bills say. It goes up only when goods are received.', ml: 'സിസ്റ്റം എന്നത് ബില്ല് പ്രകാരമുള്ള സ്റ്റോക്കാണ്. സാധനം റിസീവ് ചെയ്യുമ്പോൾ മാത്രമേ ഇത് കൂടൂ.' },
      { at: ':has(> [data-testid=home-total-purchase]), [data-testid=home-total-purchase]', en: 'This is how much you bought. Change today, week or month just above it.', ml: 'എത്ര രൂപയ്ക്ക് വാങ്ങി എന്ന് ഇവിടെ കാണാം. ഇന്ന്, ആഴ്ച, മാസം എന്ന് മുകളിൽ മാറ്റാം.' },
      { at: '[data-testid=home-kpis]', en: 'These need your attention: low stock, goods still to come, items not counted. Tap one to see the list.', ml: 'ശ്രദ്ധിക്കേണ്ട കാര്യങ്ങൾ ഇവിടെയാണ്. കുറവുള്ള സ്റ്റോക്ക്, വരാനുള്ള സാധനം, എണ്ണാത്തവ. തൊട്ടാൽ ലിസ്റ്റ് കാണാം.' },
      { at: 'nav [aria-label="New purchase"], header [aria-label="New purchase"]', en: 'Tap plus for a new purchase, a new item, or to print labels.', ml: 'പുതിയ പർച്ചേസ് ചേർക്കാനും പുതിയ ഐറ്റം ചേർക്കാനും ഈ പ്ലസ് ബട്ടൺ അമർത്തുക.' },
      { at: '[data-testid=advisor-circle]', en: 'Tap the blue circle and just talk. Ask about stock, or say what you bought.', ml: 'ഈ നീല വട്ടത്തിൽ തൊട്ട് സംസാരിച്ചാൽ മതി. സ്റ്റോക്ക് ചോദിക്കാം, വാങ്ങിയ സാധനം പറയുകയും ചെയ്യാം.' },
    ],
  },
  {
    key: 'staff-home', title: { en: 'Home', ml: 'ഹോം' }, match: /^\/staff\/home$/, go: { staff: '/staff/home' }, steps: [
      { at: '[data-testid=staff-scan-cta]', en: 'Start here. Scan the label on a bag to see its stock and count it.', ml: 'ഇവിടെ നിന്ന് തുടങ്ങാം. ബാഗിലെ ലേബൽ സ്കാൻ ചെയ്താൽ സ്റ്റോക്ക് കാണാം, എണ്ണം ചേർക്കാം.' },
      { at: '[data-testid=staff-attention]', en: 'These jobs are waiting: items to count and goods to receive.', ml: 'ചെയ്യാനുള്ള ജോലികൾ ഇവിടെയുണ്ട്. എണ്ണാനുള്ളതും റിസീവ് ചെയ്യാനുള്ളതും.' },
      { at: '[data-testid=staff-home-deliveries]', en: 'Goods on the way are here. Open one when the vehicle comes.', ml: 'വരാനുള്ള സാധനങ്ങൾ ഇവിടെ കാണാം. വണ്ടി വരുമ്പോൾ തുറന്നാൽ മതി.' },
      { at: '[data-testid=advisor-circle]', en: 'Tap the blue circle and just talk. Say: there are twelve bags of rice.', ml: 'ഈ നീല വട്ടത്തിൽ തൊട്ട് സംസാരിക്കാം. അരി പന്ത്രണ്ട് ബാഗ് ഉണ്ട് എന്ന് പറഞ്ഞാൽ മതി.' },
    ],
  },
  {
    key: 'stock', title: { en: 'Stock', ml: 'സ്റ്റോക്ക്' }, match: /^\/(staff\/)?stock$/, go: { owner: '/stock', staff: '/staff/stock' }, steps: [
      { at: '[aria-label="Search stock"]', en: 'Type an item name here to find it.', ml: 'ഐറ്റത്തിന്റെ പേര് ഇവിടെ ടൈപ്പ് ചെയ്താൽ കണ്ടുപിടിക്കാം.' },
      { at: '[data-testid=stock-status-chips]', en: 'See only low items, or items that are finished.', ml: 'കുറവുള്ളതോ തീർന്നതോ മാത്രം കാണാൻ ഇവിടെ തൊടുക.' },
      { at: '[data-testid=stock-cell-hand]', en: 'Tap the number under Physical, type what you counted, and save. That is a stock count.', ml: 'ഫിസിക്കൽ എന്നതിനു താഴെയുള്ള നമ്പറിൽ തൊട്ട്, എണ്ണിയത് ടൈപ്പ് ചെയ്ത് സേവ് ചെയ്യുക. ഇതാണ് സ്റ്റോക്ക് എണ്ണൽ.' },
      { at: '[data-testid=stock-cell-diff]', en: 'The difference is what was sold, or is missing. A minus means less on the shelf than the bills say.', ml: 'ഈ വ്യത്യാസം വിറ്റതോ കാണാതായതോ ആണ്. മൈനസ് ആണെങ്കിൽ ബില്ലിനേക്കാൾ കുറവാണ് ഷെൽഫിൽ.' },
      { at: '[data-testid=stock-row-name]', en: 'Tap the name to see everything about the item.', ml: 'പേരിൽ തൊട്ടാൽ ആ ഐറ്റത്തിന്റെ എല്ലാ വിവരവും കാണാം.' },
    ],
  },
  {
    key: 'item', title: { en: 'Count one item', ml: 'ഒരു ഐറ്റം എണ്ണാൻ' }, match: /^\/catalog\/item\/[0-9a-f-]{36}$/, steps: [
      { at: '[data-testid=card-numbers]', en: 'Physical is the shelf. System is the bills.', ml: 'ഫിസിക്കൽ എന്നത് ഷെൽഫിലുള്ളത്. സിസ്റ്റം എന്നത് ബില്ലിലുള്ളത്.' },
      { at: '[data-testid=card-count]', en: 'Type what you counted, then save. You can undo right after.', ml: 'എണ്ണിയത് ടൈപ്പ് ചെയ്ത് സേവ് ചെയ്യുക. തെറ്റിയാൽ ഉടൻ അൺഡു ചെയ്യാം.' },
      { at: '[data-testid=item-purchase-card]', en: 'Past purchases of this item are lower on this page.', ml: 'ഈ ഐറ്റം മുമ്പ് വാങ്ങിയതെല്ലാം താഴെ കാണാം.' },
      { at: '[data-testid=tell-owner-open]', en: 'Finished, damaged, or a wrong label? Tap Tell the owner. The owner sees who, which item and the count.', ml: 'തീർന്നോ, കേടായോ, ലേബൽ തെറ്റാണോ? ഓണറോട് പറയാൻ ഇവിടെ തൊടുക. ആരാണ്, ഏത് ഐറ്റം, എത്ര, എന്ന് ഓണർ കാണും.' },
    ],
  },
  {
    key: 'purchases', title: { en: 'Purchases', ml: 'പർച്ചേസ്' }, match: /^\/purchase$/, go: { owner: '/purchase' }, steps: [
      { at: '[aria-label="Search purchases"]', en: 'Find a bill by supplier, item or bill number.', ml: 'സപ്ലയർ, ഐറ്റം, ബിൽ നമ്പർ, ഏതു വെച്ചും ബിൽ കണ്ടുപിടിക്കാം.' },
      { at: '[aria-label="Purchase filters"]', en: 'See only bills on the way, or only received ones.', ml: 'വരാനുള്ള ബില്ലുകൾ മാത്രമോ, കിട്ടിയവ മാത്രമോ കാണാം.' },
      { at: '[data-testid=purchase-row]', en: 'Tap a bill to open it. When the goods arrive, press Receive there. Only then the stock goes up.', ml: 'ബില്ലിൽ തൊട്ടാൽ തുറക്കും. സാധനം വരുമ്പോൾ അവിടെ റിസീവ് അമർത്തണം. അപ്പോൾ മാത്രമേ സ്റ്റോക്ക് കൂടൂ.' },
    ],
  },
  {
    key: 'purchase-new', title: { en: 'New purchase', ml: 'പുതിയ പർച്ചേസ്' }, match: /^\/purchase\/(new|edit\/)/, go: { owner: '/purchase/new' }, steps: [
      { at: '[data-testid=wizard-progress]', en: 'A purchase has three short steps: supplier, items, review.', ml: 'പർച്ചേസിന് മൂന്ന് ചെറിയ ഘട്ടങ്ങളാണ്. സപ്ലയർ, ഐറ്റം, അവസാനം ഒന്ന് നോക്കൽ.' },
      { at: '[data-testid=supplier-field]', en: 'Type the first letters of the supplier and pick the name.', ml: 'സപ്ലയറുടെ പേരിന്റെ ആദ്യ അക്ഷരങ്ങൾ ടൈപ്പ് ചെയ്ത് പേര് തിരഞ്ഞെടുക്കുക.' },
      { at: '[data-testid=broker-field]', en: 'The last broker is filled in by itself. Change it if it is different this time.', ml: 'കഴിഞ്ഞ തവണത്തെ ബ്രോക്കർ തനിയെ വരും. ഇത്തവണ വേറെ ആണെങ്കിൽ മാറ്റാം.' },
      { at: 'footer', en: 'Go on to add items. Nothing is saved until you press Save at the end.', ml: 'തുടർന്ന് ഐറ്റം ചേർക്കാം. അവസാനം സേവ് അമർത്തുന്നതു വരെ ഒന്നും സേവ് ആകില്ല.' },
      { at: '[data-testid=wizard-talk]', en: 'Or tap here and say it: supplier, item, bags, rates, broker, payment days. This page fills itself while you talk.', ml: 'അല്ലെങ്കിൽ ഇവിടെ തൊട്ട് പറഞ്ഞാൽ മതി. സപ്ലയർ, ഐറ്റം, എത്ര ബാഗ്, വില, ബ്രോക്കർ, പേയ്മെന്റ് ദിവസം. പറയുന്നതിനൊപ്പം പേജ് തനിയെ നിറയും.' },
    ],
  },
  {
    key: 'item-entry', title: { en: 'Add an item', ml: 'ഐറ്റം ചേർക്കാൻ' }, steps: [
      { at: '[data-testid=item-entry-sheet] [role=combobox]', en: 'Pick the item. The usual items of this supplier come first.', ml: 'ഐറ്റം തിരഞ്ഞെടുക്കുക. ഈ സപ്ലയറുടെ സ്ഥിരം ഐറ്റങ്ങൾ ആദ്യം കാണിക്കും.' },
      { at: '[data-testid=last-time], [data-testid=last-time-open]', en: 'The last purchase is shown here: rate, quantity, date and supplier. Tap the phone to call.', ml: 'കഴിഞ്ഞ തവണ വാങ്ങിയത് ഇവിടെ കാണാം. റേറ്റ്, എണ്ണം, തീയതി, സപ്ലയർ. ഫോണിൽ തൊട്ടാൽ വിളിക്കാം.' },
      { at: '[data-testid=item-entry-sheet] [aria-label="How many"]', en: 'Enter how many bags. The total weight is worked out for you.', ml: 'എത്ര ബാഗ് എന്ന് ചേർക്കുക. ആകെ തൂക്കം തനിയെ കണക്കാക്കും.' },
      { at: '[data-testid=item-entry-sheet] [aria-label="Price"]', en: 'Choose per kilo or per bag first, then type the rate. The app warns you when the rate looks wrong.', ml: 'ആദ്യം കിലോ വിലയാണോ ബാഗ് വിലയാണോ എന്ന് തിരഞ്ഞെടുക്കുക. പിന്നെ റേറ്റ് ചേർക്കുക. റേറ്റ് തെറ്റാണെന്ന് തോന്നിയാൽ ആപ്പ് പറയും.' },
      { at: '[data-testid=line-preview]', en: 'Check the total here, then press Save item.', ml: 'ആകെ തുക ഇവിടെ നോക്കിയിട്ട് സേവ് ഐറ്റം അമർത്തുക.' },
    ],
  },
  {
    key: 'receive', title: { en: 'Receive goods', ml: 'സാധനം റിസീവ് ചെയ്യാൻ' }, match: /^\/(purchase|staff)\/receive\//, steps: [
      { at: '[data-testid=receive-line]', en: 'Count the goods that came. If the number is different from the bill, change it here.', ml: 'വന്ന സാധനം എണ്ണുക. ബില്ലിലുള്ളതിൽ നിന്ന് വ്യത്യാസമുണ്ടെങ്കിൽ ഇവിടെ മാറ്റുക.' },
      { at: '[data-testid=receive-questions]', en: 'Say if anything is damaged or missing.', ml: 'കേടായതോ കുറവുള്ളതോ ഉണ്ടെങ്കിൽ ഇവിടെ പറയുക.' },
      { en: 'Press the blue button at the bottom. The stock goes up now, and the owner is told.', ml: 'താഴെയുള്ള നീല ബട്ടൺ അമർത്തുക. അപ്പോൾ സ്റ്റോക്ക് കൂടും, ഓണർക്ക് വിവരം കിട്ടും.' },
    ],
  },
  {
    key: 'deliveries', title: { en: 'Deliveries', ml: 'വരാനുള്ള സാധനം' }, match: /^\/staff\/deliveries$/, go: { staff: '/staff/deliveries' }, steps: [
      { at: '[data-testid=staff-delivery-section]', en: 'Bills whose goods are still to come. The oldest need a look first.', ml: 'സാധനം വരാനുള്ള ബില്ലുകൾ ഇവിടെയാണ്. പഴയത് ആദ്യം നോക്കുക.' },
      { at: '[data-testid=staff-delivery-tile]', en: 'Open one when the vehicle comes, count the goods, and receive them.', ml: 'വണ്ടി വരുമ്പോൾ തുറന്ന്, എണ്ണി, റിസീവ് ചെയ്യുക.' },
    ],
  },
  {
    key: 'search', title: { en: 'Search and call', ml: 'തിരയാനും വിളിക്കാനും' }, match: /^\/(staff\/)?search$/, go: { owner: '/search', staff: '/staff/search' }, steps: [
      { at: '[data-testid=search-page] input', en: 'Forgot who sells it? Type the item, like sugar, or panchasara.', ml: 'ആരാണ് തരുന്നതെന്ന് മറന്നുപോയോ? പഞ്ചസാര എന്ന് ടൈപ്പ് ചെയ്താൽ മതി.' },
      { at: '[data-testid=call]', en: 'The supplier and the broker are on the result. Tap the phone to call.', ml: 'സപ്ലയറും ബ്രോക്കറും അവിടെത്തന്നെ കാണാം. ഫോണിൽ തൊട്ടാൽ വിളിക്കാം.' },
      { en: 'If a word finds nothing, try another one and open the item. The app remembers your word for next time.', ml: 'ഒരു വാക്ക് കിട്ടിയില്ലെങ്കിൽ വേറെ വാക്ക് നോക്കി ഐറ്റം തുറക്കുക. അടുത്ത തവണത്തേക്ക് ആപ്പ് ആ വാക്ക് ഓർത്തുവെക്കും.' },
    ],
  },
  {
    key: 'reports', title: { en: 'Reports', ml: 'റിപ്പോർട്ട്' }, match: /^\/reports$/, go: { owner: '/reports' }, steps: [
      { at: '[aria-label="Period"]', en: 'Choose the days first: today, week, month, or your own dates.', ml: 'ആദ്യം ദിവസം തിരഞ്ഞെടുക്കുക. ഇന്ന്, ആഴ്ച, മാസം, അല്ലെങ്കിൽ സ്വന്തം തീയതി.' },
      { at: '[aria-label="Report"]', en: 'Then choose what to see: items, suppliers, brokers or stock.', ml: 'പിന്നെ എന്താണ് കാണേണ്ടത് എന്ന് തിരഞ്ഞെടുക്കുക. ഐറ്റം, സപ്ലയർ, ബ്രോക്കർ, സ്റ്റോക്ക്.' },
      { at: '[data-testid=report-kpis]', en: 'The totals: how much you spent, how many bills, how many bags and kilos.', ml: 'ആകെ കണക്ക് ഇവിടെയുണ്ട്. എത്ര രൂപ, എത്ര ബിൽ, എത്ര ബാഗ്, എത്ര കിലോ.' },
      { at: '[data-testid=chart-daily], [data-testid=chart-items], [data-testid=report-rows]', en: 'A tall bar means you bought more that day. Tap a name below to see its bills, then compare rates before the next order.', ml: 'ബാർ ഉയരത്തിലാണെങ്കിൽ അന്ന് കൂടുതൽ വാങ്ങി എന്നർത്ഥം. താഴെ പേരിൽ തൊട്ടാൽ ബില്ലുകൾ കാണാം. അടുത്ത ഓർഡറിനു മുമ്പ് റേറ്റ് ഒത്തുനോക്കാം.' },
    ],
  },
  {
    key: 'ai-report', title: { en: 'AI report', ml: 'എ ഐ റിപ്പോർട്ട്' }, match: /^\/reports\/ai$/, go: { owner: '/reports/ai' }, steps: [
      { at: '[aria-label="Report period"]', en: 'Choose day, week or month.', ml: 'ദിവസം, ആഴ്ച, മാസം, ഏതു വേണമെങ്കിലും തിരഞ്ഞെടുക്കാം.' },
      { at: '[data-testid=ai-report-headline], [data-testid=ai-report-summary]', en: 'The app writes the main points in plain words. The figures come from your own bills and counts.', ml: 'പ്രധാന കാര്യങ്ങൾ ലളിതമായി എഴുതിത്തരും. കണക്കുകൾ നിങ്ങളുടെ ബില്ലിൽ നിന്നും എണ്ണലിൽ നിന്നുമാണ്.' },
      { en: 'Look at what to reorder first, then at prices that went up.', ml: 'ആദ്യം എന്താണ് ഓർഡർ ചെയ്യേണ്ടത് എന്ന് നോക്കുക. പിന്നെ വില കൂടിയവ നോക്കുക.' },
    ],
  },
  {
    key: 'contacts', title: { en: 'Contacts', ml: 'കോൺടാക്ട്' }, match: /^\/contacts$/, go: { owner: '/contacts' }, steps: [
      { at: '[aria-label="Contact type"]', en: 'Suppliers and brokers are here.', ml: 'സപ്ലയർമാരും ബ്രോക്കർമാരും ഇവിടെയുണ്ട്.' },
      { at: '[data-testid=contact-row]', en: 'Tap a name to see bills and items. Tap the phone to call.', ml: 'പേരിൽ തൊട്ടാൽ ബില്ലും ഐറ്റവും കാണാം. ഫോണിൽ തൊട്ടാൽ വിളിക്കാം.' },
      { at: '[aria-label="Add supplier"], [aria-label="Add broker"]', en: 'Add a new one here. Always fill in the phone number, so the call buttons work everywhere.', ml: 'പുതിയ ആളെ ഇവിടെ ചേർക്കാം. ഫോൺ നമ്പർ എപ്പോഴും ചേർക്കണം. എന്നാലേ എല്ലായിടത്തും വിളിക്കാൻ പറ്റൂ.' },
    ],
  },
  {
    key: 'scan', title: { en: 'Scan', ml: 'സ്കാൻ' }, match: /^\/(barcode|staff)\/scan$/, go: { owner: '/barcode/scan', staff: '/staff/scan' }, steps: [
      { at: '[data-testid=scan-page]', en: 'Allow the camera, then hold the label in front of it. The item opens by itself.', ml: 'ക്യാമറ അനുവദിക്കുക. ലേബൽ ക്യാമറയ്ക്കു മുന്നിൽ പിടിച്ചാൽ ഐറ്റം തനിയെ തുറക്കും.' },
      { at: '[data-testid=scan-tools]', en: 'If the label is torn, type the code instead.', ml: 'ലേബൽ കീറിയതാണെങ്കിൽ കോഡ് ടൈപ്പ് ചെയ്താൽ മതി.' },
      { en: 'Anyone who scans a label with a normal phone sees only the name, stock and rack. Never prices.', ml: 'പുറത്തുള്ളവർ ലേബൽ സ്കാൻ ചെയ്താൽ പേരും സ്റ്റോക്കും റാക്കും മാത്രമേ കാണൂ. വില കാണില്ല.' },
    ],
  },
  {
    key: 'assistant', title: { en: 'Assistant', ml: 'അസിസ്റ്റന്റ്' }, match: /^\/assistant$/, go: { owner: '/assistant', staff: '/assistant' }, steps: [
      { at: '[data-testid=chat-composer]', en: 'Type a question here. For example: what is low? Or: who sells sugar?', ml: 'ചോദ്യം ഇവിടെ ടൈപ്പ് ചെയ്യാം. എന്താണ് കുറവ്, പഞ്ചസാര ആരാണ് തരുന്നത്, എന്നൊക്കെ ചോദിക്കാം.' },
      { at: '[data-testid=assistant-live]', en: 'Or tap here and talk, in Malayalam or English. You can stop it any time by speaking.', ml: 'അല്ലെങ്കിൽ ഇവിടെ തൊട്ട് സംസാരിക്കാം. മലയാളമോ ഇംഗ്ലീഷോ ആകാം. ഇടയ്ക്ക് കയറി പറയുകയും ചെയ്യാം.' },
      { at: '[data-testid=attach-button]', en: 'Take a photo of a bill or a notebook page to turn it into a purchase or new items.', ml: 'ബില്ലിന്റെയോ നോട്ട്ബുക്കിന്റെയോ ഫോട്ടോ എടുത്താൽ അത് പർച്ചേസോ പുതിയ ഐറ്റമോ ആക്കാം.' },
      { en: 'It reads a purchase back to you first. It is saved only when you say yes, and you can undo it for ten seconds.', ml: 'പർച്ചേസ് ആദ്യം വായിച്ചു കേൾപ്പിക്കും. നിങ്ങൾ യെസ് പറഞ്ഞാൽ മാത്രമേ സേവ് ആകൂ. പത്ത് സെക്കൻഡിനുള്ളിൽ അൺഡു ചെയ്യാം.' },
      { en: 'It answers only from your own data. If something is not saved, it says so. It never guesses.', ml: 'നിങ്ങളുടെ സ്വന്തം ഡാറ്റയിൽ നിന്ന് മാത്രമേ ഉത്തരം പറയൂ. സേവ് ചെയ്യാത്ത കാര്യമാണെങ്കിൽ അത് തുറന്നു പറയും. ഊഹിച്ച് പറയില്ല.' },
      { en: 'It knows the page you are on. Ask: what is this? Or: why is this red?', ml: 'നിങ്ങൾ ഏത് പേജിലാണെന്ന് അതിന് അറിയാം. ഇത് എന്താണ്, ഇത് എന്താ ചുവപ്പ്, എന്നൊക്കെ ചോദിക്കാം.' },
      { en: 'Say: new item, Kolam rice, 25 kilo bag. It asks only what is missing, then reads it back.', ml: 'പുതിയ ഐറ്റം, കോലം അരി, 25 കിലോ ബാഗ്, എന്ന് പറഞ്ഞാൽ മതി. ബാക്കി വേണ്ടത് മാത്രം ചോദിക്കും. എന്നിട്ട് വായിച്ചു കേൾപ്പിക്കും.' },
      { en: 'To talk without touching, turn on Hey Sri in Settings, AI and guide. Say Hey Sri, wait for the sound, then talk. The app must be open on the screen.', ml: 'തൊടാതെ സംസാരിക്കാൻ സെറ്റിങ്സിൽ AI and guide എടുത്ത് ഹേയ് ശ്രീ ഓൺ ചെയ്യുക. ഹേയ് ശ്രീ എന്ന് പറഞ്ഞ്, ശബ്ദം കേട്ടാൽ സംസാരിക്കാം. ആപ്പ് സ്ക്രീനിൽ തുറന്നിരിക്കണം.' },
      { en: 'If the shop is noisy, press Hold to talk. It hears you only while you press.', ml: 'കടയിൽ ശബ്ദം കൂടുതലാണെങ്കിൽ ഹോൾഡ് ടു ടോക്ക് അമർത്തുക. അമർത്തിപ്പിടിക്കുമ്പോൾ മാത്രമേ കേൾക്കൂ.' },
      { en: 'You can also say: this is the new number of Ravi broker. Or: what happened today?', ml: 'രവി ബ്രോക്കറുടെ പുതിയ നമ്പർ ഇതാണ്, എന്നും പറയാം. ഇന്ന് എന്തൊക്കെ നടന്നു, എന്നും ചോദിക്കാം.' },
    ],
  },
  {
    key: 'photo', title: { en: 'Photo of notebook or bill', ml: 'നോട്ട്ബുക്കിന്റെ ഫോട്ടോ' }, match: /^\/purchase\/scan-draft$/, go: { owner: '/purchase/scan-draft', staff: '/purchase/scan-draft' }, steps: [
      { at: '[data-testid=scan-take]', en: 'Take up to 4 pages. Hold the phone close, flat and in good light.', ml: 'നാല് പേജ് വരെ എടുക്കാം. ഫോൺ അടുത്ത്, നേരെ, നല്ല വെളിച്ചത്തിൽ പിടിക്കുക.' },
      { en: 'Malayalam and English writing are both read. New items come first, then the purchase, one for each supplier.', ml: 'മലയാളവും ഇംഗ്ലീഷും വായിക്കും. ആദ്യം പുതിയ ഐറ്റം, പിന്നെ പർച്ചേസ്. ഓരോ സപ്ലയർക്കും വേറെ വേറെ വരും.' },
      { en: 'A number that is not clear is left empty. Fill it from the page. Nothing is saved until you press Save.', ml: 'വ്യക്തമല്ലാത്ത നമ്പർ ഒഴിച്ചിടും. പേജ് നോക്കി പൂരിപ്പിക്കുക. സേവ് അമർത്തുന്നതു വരെ ഒന്നും സേവ് ആകില്ല.' },
    ],
  },
  {
    key: 'ai-usage', title: { en: 'AI usage', ml: 'എ ഐ ഉപയോഗം' }, match: /^\/settings\/ai-usage$/, go: { owner: '/settings/ai-usage' }, steps: [
      { at: '[data-testid=ai-keys]', en: 'Only the owner sees this. Paste the Google key here and tap Save key. Then tap Test all.', ml: 'ഇത് ഉടമയ്ക്ക് മാത്രമേ കാണൂ. ഗൂഗിൾ കീ ഇവിടെ പേസ്റ്റ് ചെയ്ത്, സേവ് അമർത്തുക. പിന്നെ ടെസ്റ്റ് അമർത്തി നോക്കാം.' },
      { at: '[data-testid=ai-mine]', en: 'This is how long you have talked today, and how much is left.', ml: 'ഇന്ന് എത്ര നേരം സംസാരിച്ചു, എത്ര ബാക്കിയുണ്ട്, എന്ന് ഇവിടെ കാണാം.' },
      { at: '[data-testid=ai-days]', en: 'The cost of each day: voice, questions and photos. Use the arrows to see another day and who used it.', ml: 'ഓരോ ദിവസത്തെയും ചെലവ്. വോയ്സ്, ചോദ്യം, ഫോട്ടോ, എന്നിങ്ങനെ. അമ്പടയാളം തൊട്ടാൽ വേറെ ദിവസവും ആരാണ് ഉപയോഗിച്ചത് എന്നും കാണാം.' },
      { at: '[data-testid=ai-limits]', en: 'Set the minutes for each person and the most rupees for a month. At the limit only live talk stops.', ml: 'ഒരാൾക്ക് എത്ര മിനിറ്റ്, മാസം പരമാവധി എത്ര രൂപ, എന്ന് ഇവിടെ വെക്കാം. പരിധി എത്തിയാൽ ലൈവ് സംസാരം മാത്രം നിൽക്കും.' },
    ],
  },
  {
    key: 'waiting', title: { en: 'Waiting for you', ml: 'നിങ്ങളെ കാത്തിരിക്കുന്നവ' }, match: /^\/waiting$/, go: { owner: '/waiting' }, steps: [
      { en: 'What Claude or ChatGPT prepared comes here. Nothing is saved yet.', ml: 'ക്ലോഡ്, അല്ലെങ്കിൽ ചാറ്റ് ജി പി ടി, തയ്യാറാക്കിയ കാര്യങ്ങൾ ഇവിടെ വരും. ഒന്നും സേവ് ആയിട്ടില്ല.' },
      { at: '[data-testid=waiting-row]', en: 'Tap one to open the filled form. Check it, change what is wrong, then tap Save or Reject.', ml: 'ഒന്നിൽ തൊട്ടാൽ പൂരിപ്പിച്ച ഫോം തുറക്കും. നോക്കി, തെറ്റുണ്ടെങ്കിൽ തിരുത്തി, സേവ് അമർത്തുക. വേണ്ടെങ്കിൽ റിജക്റ്റ് അമർത്തുക.' },
      { en: 'It waits for one day. After that it goes away by itself.', ml: 'ഒരു ദിവസം വരെ കാത്തിരിക്കും. അതു കഴിഞ്ഞാൽ തനിയെ പോകും.' },
    ],
  },
  {
    key: 'connected-ai', title: { en: 'Connected AI', ml: 'പുറത്തെ എ ഐ' }, match: /^\/settings\/connected-ai$/, go: { owner: '/settings/connected-ai' }, steps: [
      { at: '[data-testid=connected-switch]', en: 'Turn this on to use Harisree from Claude or ChatGPT. Turn it off and everything outside stops at once.', ml: 'ക്ലോഡിൽ നിന്നോ ചാറ്റ് ജി പി ടിയിൽ നിന്നോ ഹരിശ്രീ ഉപയോഗിക്കാൻ ഇത് ഓൺ ചെയ്യുക. ഓഫ് ചെയ്താൽ എല്ലാം ഉടനെ നിൽക്കും.' },
      { at: '[data-testid=connected-address]', en: 'Copy this address and paste it in Claude or ChatGPT. The steps are just below.', ml: 'ഈ അഡ്രസ് കോപ്പി ചെയ്ത് ക്ലോഡിലോ ചാറ്റ് ജി പി ടിയിലോ പേസ്റ്റ് ചെയ്യുക. എങ്ങനെ എന്ന് താഴെയുണ്ട്.' },
      { at: '[data-testid=steps-claude]', en: 'Tap Show steps and follow the pictures. Harisree asks you once. Press Allow.', ml: 'ഷോ സ്റ്റെപ്സ് തൊട്ട് ചിത്രങ്ങൾ നോക്കി ചെയ്യുക. ഹരിശ്രീ ഒരു തവണ ചോദിക്കും. അലോ അമർത്തുക.' },
      { at: '[data-testid=any-ai]', en: 'Any AI works without connecting. Copy the request, give it with the bill photo, and paste the answer here. A filled form opens.', ml: 'കണക്ട് ചെയ്യാതെയും ഏത് എ ഐയും ഉപയോഗിക്കാം. റിക്വസ്റ്റ് കോപ്പി ചെയ്ത് ബില്ലിന്റെ ഫോട്ടോയോടൊപ്പം കൊടുക്കുക. ഉത്തരം ഇവിടെ പേസ്റ്റ് ചെയ്യുക. പൂരിപ്പിച്ച ഫോം തുറക്കും.' },
      { en: 'It can answer and prepare, but only you can save. Never press Allow if you did not start it.', ml: 'അതിന് ഉത്തരം പറയാനും തയ്യാറാക്കാനും പറ്റും. സേവ് ചെയ്യാൻ നിങ്ങൾക്ക് മാത്രമേ പറ്റൂ. നിങ്ങൾ തുടങ്ങിയതല്ലെങ്കിൽ അലോ അമർത്തരുത്.' },
    ],
  },
  {
    key: 'connections', title: { en: 'Connections', ml: 'കണക്ഷൻസ്' }, match: /^\/settings\/credentials$/, go: { owner: '/settings/credentials' }, steps: [
      { at: '[data-testid=whatsapp-keys]', en: 'Paste the four WhatsApp values from Meta here, one time. They are kept locked, and only the last four letters are shown.', ml: 'മെറ്റയിൽ നിന്ന് കിട്ടുന്ന നാല് വാട്സാപ്പ് വിവരങ്ങൾ ഇവിടെ ഒരിക്കൽ പേസ്റ്റ് ചെയ്യുക. അവ പൂട്ടി സൂക്ഷിക്കും. അവസാന നാല് അക്ഷരം മാത്രമേ കാണൂ.' },
      { at: '[data-testid=whatsapp-test]', en: 'Tap Test. It says if it works, or what is wrong.', ml: 'ടെസ്റ്റ് തൊടുക. ശരിയാണോ, എന്താണ് പ്രശ്നം, എന്ന് അവിടെ കാണാം.' },
      { en: 'Without these keys WhatsApp still works with one tap on a bill.', ml: 'ഈ കീ ഇല്ലെങ്കിലും ബില്ലിൽ ഒന്ന് തൊട്ടാൽ വാട്സാപ്പിൽ അയക്കാം.' },
    ],
  },
  {
    key: 'alerts', title: { en: 'Alerts', ml: 'അറിയിപ്പുകൾ' }, match: /^\/notifications$/, go: { owner: '/notifications', staff: '/notifications' }, steps: [
      { at: '[data-testid=notification-row]', en: 'New alerts are on top. Each one says who, what, how much and when. Tap one to open it.', ml: 'പുതിയ അറിയിപ്പുകൾ മുകളിൽ കാണാം. ആര്, എന്ത്, എത്ര, എപ്പോൾ, എന്ന് ഓരോന്നിലും ഉണ്ടാകും. തൊട്ടാൽ തുറക്കും.' },
      { en: 'Serious ones come at once. The rest come together in one summary in the evening.', ml: 'ഗൗരവമുള്ളവ ഉടനെ വരും. ബാക്കിയെല്ലാം വൈകുന്നേരം ഒരുമിച്ച് വരും.' },
      { en: 'To get alerts when the app is closed, turn on phone alerts in Settings, Notifications.', ml: 'ആപ്പ് തുറക്കാതെയും അറിയിപ്പ് കിട്ടാൻ സെറ്റിങ്സിൽ നോട്ടിഫിക്കേഷൻസ് എടുത്ത് ഫോൺ അലർട്ട് ഓൺ ചെയ്യുക.' },
      { en: 'Choose which ones ring in Settings, Notifications. From 9 at night to 7 in the morning the phone stays quiet.', ml: 'ഏതൊക്കെ വേണം എന്ന് സെറ്റിങ്സിൽ നോട്ടിഫിക്കേഷൻസിൽ തിരഞ്ഞെടുക്കാം. രാത്രി ഒമ്പത് മുതൽ രാവിലെ ഏഴ് വരെ ഫോൺ ശബ്ദിക്കില്ല.' },
    ],
  },
  {
    key: 'settings', title: { en: 'Settings', ml: 'സെറ്റിങ്സ്' }, match: /^\/(staff\/)?settings$/, go: { owner: '/settings' }, steps: [
      { at: '[aria-label="Settings sections"]', en: 'Sound, alerts, users and business details are here.', ml: 'ശബ്ദം, അറിയിപ്പ്, യൂസർമാർ, ബിസിനസ് വിവരങ്ങൾ, എല്ലാം ഇവിടെയാണ്.' },
      { at: '[data-testid=tips-on]', en: 'Show advice puts one short line on a page when something needs a look. Turn it off here if you do not want it.', ml: 'ശ്രദ്ധിക്കേണ്ട കാര്യം ഉണ്ടെങ്കിൽ പേജിൽ ഒരു ചെറിയ വരി കാണിക്കും. വേണ്ടെങ്കിൽ ഇവിടെ ഓഫ് ചെയ്യാം.' },
      { at: '[data-testid=settings-learn]', en: 'See how many minutes of voice are left, what the app has learned, and the user guide.', ml: 'വോയ്സ് എത്ര മിനിറ്റ് ബാക്കിയുണ്ട്, ആപ്പ് എന്തൊക്കെ പഠിച്ചു, എന്നൊക്കെ ഇവിടെ കാണാം. യൂസർ ഗൈഡും ഇവിടെയാണ്.' },
    ],
  },
  {
    key: 'learning', title: { en: 'How the app learns', ml: 'ആപ്പ് എങ്ങനെ പഠിക്കുന്നു' }, match: /^\/settings\/learning$/, go: { owner: '/settings/learning', staff: '/settings/learning' }, steps: [
      { en: 'Every purchase you save teaches the app: who sells an item, the usual rate, how much, and how often.', ml: 'നിങ്ങൾ സേവ് ചെയ്യുന്ന ഓരോ പർച്ചേസിൽ നിന്നും ആപ്പ് പഠിക്കും. ആരാണ് തരുന്നത്, സാധാരണ റേറ്റ് എത്ര, എത്ര ബാഗ്, എത്ര ദിവസം കൂടുമ്പോൾ.' },
      { at: '[data-testid=learning-score]', en: 'It tests itself on your old bills, and shows how often it was right.', ml: 'പഴയ ബില്ലുകൾ വെച്ച് ആപ്പ് സ്വയം പരീക്ഷിക്കും. എത്ര തവണ ശരിയായി എന്ന് ഇവിടെ കാണാം.' },
      { at: '[data-testid=learning-words]', en: 'It also learns your words. If staff type panchasara and open sugar, it remembers.', ml: 'നിങ്ങളുടെ വാക്കുകളും പഠിക്കും. ചക്കര എന്ന് തിരഞ്ഞ് ശർക്കര തുറന്നാൽ അത് ഓർത്തുവെക്കും.' },
      { at: '[data-testid=learning-unanswered]', en: 'Questions the app could not answer are listed here, so you can see which data is missing.', ml: 'ആപ്പിന് ഉത്തരം പറയാൻ പറ്റാത്ത ചോദ്യങ്ങൾ ഇവിടെ കാണാം. ഏത് വിവരമാണ് ഇല്ലാത്തതെന്ന് അതിൽ നിന്ന് അറിയാം.' },
      { en: 'It only suggests. You always decide. Nothing leaves your server for this, and it costs nothing.', ml: 'ആപ്പ് നിർദ്ദേശിക്കുക മാത്രമേ ചെയ്യൂ. തീരുമാനം എപ്പോഴും നിങ്ങളുടേതാണ്. ഇതിന് ചെലവില്ല.' },
    ],
  },
]

export const topicFor = (path: string) => TOPICS.find((t) => t.match?.test(path))
export const topicOf = (key: string) => TOPICS.find((t) => t.key === key)
const ORDER = ['home', 'staff-home', 'stock', 'purchases', 'purchase-new', 'deliveries', 'scan', 'search', 'contacts', 'reports', 'ai-report', 'alerts', 'settings', 'learning', 'ai-usage', 'connected-ai', 'waiting', 'connections', 'photo', 'assistant']
/** The whole app, page after page, for this person's menu. */
export const tour = (staff: boolean) => ORDER.map((k) => topicOf(k)!).filter((t) => (staff ? t.go?.staff : t.go?.owner))

/** Name of the voice file. It holds a mark of the words, so an old file can never read out an old text. */
export function voiceFile(topic: Topic, step: Step, lang: Lang): string {
  let h = 0x811c9dc5
  for (const ch of step[lang]) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0
  return `/guide/${lang}/${topic.key}-${topic.steps.indexOf(step) + 1}-${h.toString(16).padStart(8, '0')}.mp3`
}
