/** The words of the talk panel and its forms in Malayalam, for people who chose Malayalam. Usual English words stay, in the way the shop says them. */
import { useGuide } from '@/features/guide/guide'

const ML: Record<string, string> = {
  'Please see the screen.': 'സ്ക്രീനിൽ നോക്കൂ.',
  'Tap to talk': 'സംസാരിക്കാൻ തൊടുക', 'Connecting…': 'കണക്ട് ചെയ്യുന്നു…', Listening: 'കേൾക്കുന്നു', 'Working…': 'നോക്കുന്നു…', Speaking: 'പറയുന്നു', 'Hold the button and speak': 'ബട്ടൺ അമർത്തി സംസാരിക്കുക',
  'Hold to talk': 'അമർത്തി സംസാരിക്കുക', 'Speak now': 'ഇപ്പോൾ പറയൂ', Stop: 'നിർത്തുക', 'Type instead': 'ടൈപ്പ് ചെയ്യാം', 'Noisy shop': 'കടയിൽ ബഹളം', 'Use it': 'ശരി',
  'Noisy here? Hold a button while you speak.': 'ഇവിടെ ബഹളമുണ്ടോ? ബട്ടൺ അമർത്തി സംസാരിക്കാം.', 'Reading the photo…': 'ഫോട്ടോ വായിക്കുന്നു…',
  'Ask about stock or purchases.': 'സ്റ്റോക്കോ പർച്ചേസോ ചോദിക്കാം.', 'Or say what you bought.': 'അല്ലെങ്കിൽ വാങ്ങിയത് പറയൂ.', 'Say what you bought. This page fills itself.': 'വാങ്ങിയത് പറയൂ. ഈ പേജ് തനിയെ നിറയും.',
  Supplier: 'സപ്ലയർ', Item: 'ഐറ്റം', Quantity: 'എണ്ണം', Unit: 'യൂണിറ്റ്', 'Buy rate': 'വാങ്ങുന്ന വില', 'Sell rate': 'വിൽക്കുന്ന വില', Date: 'തീയതി', Broker: 'ബ്രോക്കർ', Commission: 'കമ്മീഷൻ', Payment: 'പേയ്മെന്റ്', Discount: 'ഡിസ്കൗണ്ട്',
  Freight: 'വണ്ടിക്കൂലി', Invoice: 'ഇൻവോയ്സ്', Total: 'ആകെ', 'Checking…': 'നോക്കുന്നു…', Save: 'സേവ് ചെയ്യുക', 'Saving…': 'സേവ് ചെയ്യുന്നു…', Saved: 'സേവ് ആയി', Cancel: 'വേണ്ട', Skip: 'ഇത് വേണ്ട', 'Save anyway': 'എന്നാലും സേവ്', Done: 'ശരി',
  'Add item': 'ഐറ്റം ചേർക്കുക', 'More details': 'കൂടുതൽ', 'Fewer details': 'കുറച്ച് മതി', 'Open full page': 'പേജിൽ തുറക്കുക', 'Remove this item': 'ഈ ഐറ്റം മാറ്റുക', Optional: 'നിർബന്ധമില്ല', 'Tap to change': 'മാറ്റാൻ തൊടുക',
  'Same as last time?': 'കഴിഞ്ഞ തവണത്തെ പോലെ?', 'Same as last': 'പഴയ വില', 'Use saved price': 'സേവ് ചെയ്ത വില', 'Date is correct': 'തീയതി ശരിയാണ്', 'Stock is added when the goods are received.': 'സാധനം എത്തി സ്വീകരിക്കുമ്പോൾ സ്റ്റോക്കിൽ ചേരും.',
  'Check the price, then press Save. It looks unusual.': 'വില നോക്കിയിട്ട് സേവ് അമർത്തുക. സാധാരണ വിലയല്ല.', 'Lower than the purchase rate': 'വാങ്ങിയ വിലയേക്കാൾ കുറവ്', 'Far above the purchase rate': 'വാങ്ങിയ വിലയേക്കാൾ വളരെ കൂടുതൽ',
  'The page has details that I cannot read out. Check it, then press Save on the page.': 'പേജ് നോക്കിയിട്ട് അതിലെ സേവ് അമർത്തുക.',
  'Which item?': 'ഏത് ഐറ്റം?', 'How many?': 'എത്ര?', 'What rate?': 'എന്ത് വില?', 'Which supplier?': 'ഏത് സപ്ലയർ?', 'Which items and how many?': 'ഏത് ഐറ്റം, എത്ര?',
  bag: 'ചാക്ക്', bags: 'ചാക്ക്', box: 'ബോക്സ്', boxes: 'ബോക്സ്', tin: 'ടിൻ', tins: 'ടിൻ', piece: 'പീസ്', pieces: 'പീസ്', kg: 'കിലോ',
  Name: 'പേര്', 'Phone number': 'ഫോൺ നമ്പർ', Phone: 'ഫോൺ', Place: 'സ്ഥലം', 'Keep the bill': 'ബിൽ മാറ്റേണ്ട', 'Stock count': 'സ്റ്റോക്ക് എണ്ണം', Counted: 'എണ്ണിയത്', 'App had': 'ആപ്പിൽ', 'sold or missing': 'വിറ്റതോ കാണാത്തതോ', extra: 'കൂടുതൽ',
  'The purchase waits. It comes back after this.': 'പർച്ചേസ് കാത്തിരിക്കുന്നു. ഇത് കഴിഞ്ഞാൽ തിരിച്ചുവരും.', 'You said': 'നിങ്ങൾ പറഞ്ഞത്',
}
/** Sentences of the server with a name or number inside. */
const PATTERNS: [RegExp, string][] = [
  [/^What is the purchase rate per (\w+)\?$/, 'ഒരു $1 വാങ്ങിയ വില എത്ര?'], [/^What is the rate of (.+) for one kg\?$/, '$1 ഒരു കിലോ വില എത്ര?'], [/^No (?:item|supplier|broker) matches '(.+)'\.$/, "'$1' എന്ന പേര് ഇല്ല."],
  [/^Pick the (?:item|supplier|broker) for '(.+)'\.$/, "'$1' ഏതാണ്? തൊടുക."], [/^The app keeps (.+) in kg, not in bags\.$/, '$1 ആപ്പിൽ കിലോയിലാണ്, ചാക്കിലല്ല.'],
]
export function inMalayalam(text: string): string {
  if (ML[text]) return ML[text]
  for (const [re, to] of PATTERNS) if (re.test(text)) return text.replace(re, to)
  return text
}
const same = (t: string) => t
export const useWord = () => (useGuide((s) => s.lang) === 'ml' ? inMalayalam : same)
