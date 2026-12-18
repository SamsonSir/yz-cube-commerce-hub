'use client';
import {useEffect,useState} from 'react';
export function ErrorToast({message}:{message:string}){
 const [visible,setVisible]=useState(false);
 useEffect(()=>{
  setVisible(Boolean(message));
  if(!message)return;
  const timer=setTimeout(()=>setVisible(false),5000);
  return ()=>clearTimeout(timer);
 },[message]);
 return visible&&message?<div role="alert" className="message error" style={{position:'fixed',zIndex:100,right:20,top:68,maxWidth:'min(420px,90vw)',boxShadow:'0 4px 18px #0002'}}>{message} <button type="button" aria-label="关闭提示" onClick={()=>setVisible(false)}>×</button></div>:null;
}
