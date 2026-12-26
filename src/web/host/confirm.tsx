import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Sheet } from '../ui/common.tsx';

/** A button for actions that affect everyone. It explains the effect and asks once. */
export function ConfirmButton({ label, title, children, confirm, kind = 'plain', disabled, onConfirm }: {
  label: ReactNode; title: string; children: ReactNode; confirm: string; kind?: 'plain' | 'main' | 'danger' | 'quiet'; disabled?: boolean; onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button kind={kind} disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <div className="stack">{children}</div>
          <div className="row wrap">
            <Button kind={kind === 'danger' ? 'danger' : 'main'} onClick={async () => { await onConfirm(); setOpen(false); }}>{confirm}</Button>
            <Button kind="quiet" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
