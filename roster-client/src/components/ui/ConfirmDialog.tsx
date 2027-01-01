import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';

export type ConfirmOptions = {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
};

type ConfirmDialogProps = ConfirmOptions & { onConfirm: () => void; onCancel: () => void };

export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'default', onConfirm, onCancel }: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return <dialog ref={dialogRef} aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-message"
    onCancel={event => { event.preventDefault(); onCancel(); }}
    className="m-auto w-[92vw] max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-2xl backdrop:bg-black/50">
    <div className="flex items-start gap-4">
      {tone === 'danger' && <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600"><AlertTriangle size={20} /></span>}
      <div className="min-w-0">
        <h2 id="confirm-dialog-title" className="text-lg font-bold text-slate-900">{title}</h2>
        <div id="confirm-dialog-message" className="mt-2 text-sm text-slate-600">{message}</div>
      </div>
    </div>
    <div className="mt-6 flex justify-end gap-3">
      <button type="button" autoFocus onClick={onCancel} className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200">{cancelLabel}</button>
      <button type="button" onClick={onConfirm}
        className={cn('rounded-lg px-4 py-2 text-sm font-semibold text-white', tone === 'danger' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-700 hover:bg-blue-800')}>
        {confirmLabel}
      </button>
    </div>
  </dialog>;
}

/** Promise-based replacement for window.confirm; render the returned element in the calling component. */
export function useConfirm() {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (confirmed: boolean) => void }) | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => {
    setRequest(previous => {
      previous?.resolve(false);
      return { ...options, resolve };
    });
  }), []);

  const close = (confirmed: boolean) => {
    request?.resolve(confirmed);
    setRequest(null);
  };

  const dialog = request
    ? <ConfirmDialog title={request.title} message={request.message} confirmLabel={request.confirmLabel} cancelLabel={request.cancelLabel}
      tone={request.tone} onConfirm={() => close(true)} onCancel={() => close(false)} />
    : null;

  return [confirm, dialog] as const;
}
