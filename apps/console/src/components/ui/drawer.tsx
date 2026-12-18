'use client';

import {useEffect, useId, useRef, type ReactNode} from 'react';
import {Button} from './button';
import './ui.css';

export function Drawer({title, children, footer, onClose, size = 'md', busy = false}: {
  title: string; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg'; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    element.showModal();
    heading.current?.focus({preventScroll: true});
    return () => {
      element.close();
      queueMicrotask(()=>{if (opener?.isConnected) opener.focus({preventScroll: true});});
    };
  }, []);
  return <dialog ref={dialog} className="ui-drawer" data-size={size} aria-labelledby={titleId} aria-busy={busy}
    onCancel={event => {if (event.target !== event.currentTarget) return; event.stopPropagation(); event.preventDefault(); if (!busy) onClose();}}>
    <header className="ui-drawer-header">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <Button type="button" variant="outline" aria-label="关闭窗口" className="ui-drawer-close" disabled={busy} onClick={onClose}>×</Button>
    </header>
    <div className="ui-drawer-body co-form">{children}</div>
    {footer && <footer className="ui-drawer-footer">{footer}</footer>}
  </dialog>;
}
