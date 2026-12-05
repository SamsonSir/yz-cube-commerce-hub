'use client';
import {useEffect,useState} from 'react';
import {Dialog} from '@/components/dialog';
import styles from './cockpit.module.css';
export function ProductImage({src,name,size=48}:{src?:string|null;name:string;size?:number}){
 const [open,setOpen]=useState(false),[failed,setFailed]=useState(false),[largeFailed,setLargeFailed]=useState(false);useEffect(()=>{setFailed(false);setLargeFailed(false);setOpen(false);},[src]);
 const original=src&&/^https:\/\/cf\.shopee\./i.test(src)?src.replace(/_tn(?=\?|$)/,''):src;
 const usable=typeof src==='string'&&/^https:\/\//i.test(src)&&!failed;
 return <>{usable?<button type="button" className={styles.imageButton} style={{width:size,height:size}} aria-label={`放大商品图片：${name}`} title="点击放大" onClick={()=>setOpen(true)}><img src={src!} alt={name} width={size} height={size} loading="lazy" onError={()=>setFailed(true)}/></button>:<span className={styles.imageEmpty} style={{width:size,height:size}}>暂无图</span>}{open&&usable&&<Dialog title="商品图片" onClose={()=>setOpen(false)}><figure className={styles.imagePreview}><img src={(largeFailed?src:original)!} alt={name} onError={()=>setLargeFailed(true)}/><figcaption>{name}</figcaption></figure></Dialog>}</>;
}
