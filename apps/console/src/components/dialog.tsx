'use client';
import {useEffect,useId,useRef,type ReactNode} from 'react';

export function Dialog({title,onClose,children,restoreFocus,className=''}:{title:string;onClose:()=>void;children:ReactNode;restoreFocus?:()=>void;className?:string}){
 const ref=useRef<HTMLDialogElement>(null);
 const headingId=useId();const restore=useRef(restoreFocus);restore.current=restoreFocus;
 useEffect(()=>{const dialog=ref.current;if(!dialog)return;const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;dialog.showModal();return()=>{dialog.close();queueMicrotask(()=>{if(restore.current){restore.current();return;}if(opener?.isConnected)opener.focus({preventScroll:true});});};},[]);
 return <dialog ref={ref} className={`app-dialog ${className}`} aria-labelledby={headingId} onCancel={e=>{if(e.target!==e.currentTarget)return;e.stopPropagation();e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const rect=e.currentTarget.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)onClose();}}}><div className="dialog-heading"><h2 id={headingId}>{title}</h2><button type="button" className="icon-button" aria-label="关闭窗口" onClick={onClose}>×</button></div>{children}</dialog>;
}
