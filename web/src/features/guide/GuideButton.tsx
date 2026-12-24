import { useLocation } from 'react-router'
import { GHelp } from '@/ui/Glyph'
import { useGuide } from './guide'
import { topicFor, topicOf } from './steps'

/** "?" : explains this page, or the given topic. Nothing on pages without a guide. */
export function GuideButton({ topic, className = 'relative grid size-10 shrink-0 place-items-center rounded-full text-body transition hover:bg-surface2 active:bg-surface2 tablet:size-9' }: { topic?: string; className?: string }) {
  const path = useLocation().pathname
  const open = useGuide((s) => s.open)
  const t = topic ? topicOf(topic) : topicFor(path)
  if (!t) return null
  return <button type="button" onClick={() => open(t.key)} aria-label={`Guide: ${t.title.en}`} data-testid="guide-button" className={className}><GHelp className="size-5" /></button>
}
