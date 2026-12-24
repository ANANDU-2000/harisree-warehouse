/** /settings/about: what this software is, how it is built and learns, what the AI costs and what the software is worth. Open to everyone who signs in. */
import type { ReactNode } from 'react'
import { BackBtn } from '@/features/contacts/BackBtn'
import { Card, PageHeader } from '@/ui'

const Part = ({ title, children }: { title: string; children: ReactNode }) => <Card className="grid gap-2.5 p-4"><h2 className="text-lg font-bold text-text">{title}</h2>{children}</Card>
const P = ({ children }: { children: ReactNode }) => <p className="text-base leading-7 text-body">{children}</p>
const Rows = ({ head, rows }: { head?: [string, string]; rows: [string, ReactNode][] }) => (
  <table className="w-full text-left text-[15px] leading-6">
    {head && <thead><tr className="border-b border-border text-muted">{head.map((h) => <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>}
    <tbody>{rows.map(([k, v]) => <tr key={k} className="border-b border-border align-top last:border-0"><th scope="row" className="w-[42%] py-2 pr-3 font-semibold text-text">{k}</th><td className="py-2 text-body">{v}</td></tr>)}</tbody>
  </table>
)

export default function AboutPage() {
  return (
    <div data-testid="about-page" className="mx-auto grid max-w-3xl gap-4 pb-10">
      <PageHeader title="About this software" back={<BackBtn to="/settings" />} />
      <Part title="What it does">
        <P>It runs the buying and stock of the Harisree warehouse: purchases, goods received, daily counts, suppliers and brokers, labels, reports, and an assistant you can talk to.</P>
        <P>Stock by bills goes up only when goods are received. Staff count what is on the shelf. The difference is what was sold or is missing.</P>
      </Part>
      <Part title="How it is built">
        <Rows rows={[
          ['On the phone', 'A web app (React) that installs like a normal app and keeps counts when the internet drops.'],
          ['On the server', 'FastAPI (Python) checks every permission, price and stock change.'],
          ['Data', 'A PostgreSQL database on your own Windows server.'],
          ['Safety', 'Four roles: owner, admin, manager, staff. Staff never receive prices from the server. Labels show strangers only name, stock and rack.'],
          ['Checks', 'Automatic tests of the server and of the screens on phone, tablet and computer sizes.'],
        ]} />
      </Part>
      <Part title="How it learns">
        <P>Each saved bill teaches it the usual supplier, broker, price, quantity and buying days of an item. It tries several simple rules on your old bills and uses the one that was right most often.</P>
        <P>This runs on your own server and costs nothing. It only suggests. It cannot know customer demand, because sales are not entered here.</P>
      </Part>
      <Part title="What the AI does, and its limits">
        <P>Google’s Gemini answers questions, reads bill photos and talks live in Malayalam and English. For that, your words or photo and the figures needed for the answer go to Google.</P>
        <P>It can mishear. A purchase is read back, needs your yes, and can be undone for ten seconds.</P>
        <Rows head={['Live talk (estimate)', 'Cost']} rows={[
          ['One person, 30 min a day', 'about ₹30 to ₹39 a day, ₹790 to ₹1,000 a month'],
          ['12 people, 30 min a day', 'about ₹360 to ₹470 a day, ₹9,500 to ₹12,000 a month'],
          ['Tips, guide, learning, last rates', '₹0'],
        ]} />
        <P>Set at first: 30 minutes a day for each person and ₹12,000 a month for the shop. The owner can change both in AI usage.</P>
      </Part>
      <Part title="What it is worth">
        <Rows rows={[
          ['TallyPrime', '₹22,500 for one user, ₹67,500 for many'],
          ['Zoho Inventory', 'about ₹999 to ₹7,499 a month'],
          ['Custom software, small firm', 'about ₹5 to 20 lakh'],
          ['Custom software, medium', 'about ₹10 to 30 lakh, and about 15% a year for upkeep'],
          ['To build this app again', <b key="v" className="text-text">about ₹10 to 25 lakh</b>],
        ]} />
        <P>The last line is an estimate of the cost to build it again. It is not a promised selling price. Ready-made software does much that this app does not, such as full accounts and tax returns.</P>
        <p className="text-[15px] leading-6 text-muted">Checked in December 2026. Tally: tallysolutions.com. Zoho: a listing on echai.ventures. Custom prices: figures published by software companies themselves on codingclave.com and dev.to. AI cost: Google’s list prices and our own test talks.</p>
      </Part>
    </div>
  )
}
