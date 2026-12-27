import { useEffect, useId, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from './i18n';

export function Dialog({ title, children, close, className = '', initialFocus }: {
  title: string; children: ReactNode; close?: () => void; className?: string; initialFocus?: RefObject<HTMLElement | null>;
}) {
  const { t } = useLanguage();
  const labelId = useId();
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    initialFocus?.current?.focus();
    return () => dialog?.close();
  }, [initialFocus]);
  return (
    <dialog ref={element} className={('modal ' + className).trim()} aria-labelledby={labelId}
      onCancel={(event) => { event.preventDefault(); close?.(); }}>
      <div className="modal-inner">
        <header><h2 id={labelId}>{title}</h2>{close && <button className="icon-button" type="button" aria-label={t('关闭对话框')} onClick={close}><X size={18} /></button>}</header>
        {children}
      </div>
    </dialog>
  );
}
