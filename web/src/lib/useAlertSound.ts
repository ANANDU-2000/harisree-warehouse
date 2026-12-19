import { useEffect, useRef } from 'react'
import { feedback } from './feedback'

/** Plays the alert tone when a count rises after the first load (new notification / new low item). */
export function useAlertSound(count: number | undefined) {
  const prev = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (count == null) return
    if (prev.current != null && count > prev.current) feedback('alert')
    prev.current = count
  }, [count])
}
