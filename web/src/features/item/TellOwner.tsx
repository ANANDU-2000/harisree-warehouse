/** One tap tells the owner about an item: who, which item and the app's own count go with it. */
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Input, Sheet, toast } from '@/ui'

const QUICK = ['It is finished', 'Only a little is left', 'It is damaged', 'The count in the app is wrong', 'A customer asks for it']

export function TellOwner({ bid, item, open, onClose }: { bid: string; item: { id: string; name: string }; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const send = useMutation({
    mutationFn: (message: string) => api(bizPath(bid, '/agent/change-card/save'), { method: 'POST', body: { action: 'tell_owner', draft: { message, item: item.name, item_id: item.id } } }),
    onSuccess: () => { toast.success('The owner is told'); setText(''); onClose() },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <Sheet open={open} onClose={onClose} title="Tell the owner">
      <div className="grid gap-3" data-testid="tell-owner">
        <p className="font-semibold">{item.name}</p>
        <div className="flex flex-wrap gap-2">{QUICK.map((q) => <Button key={q} variant="secondary" disabled={send.isPending} onClick={() => send.mutate(q)}>{q}</Button>)}</div>
        <Input label="Or write it" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
        <div><Button loading={send.isPending} disabled={!text.trim()} onClick={() => send.mutate(text.trim())}>Send</Button></div>
      </div>
    </Sheet>
  )
}
