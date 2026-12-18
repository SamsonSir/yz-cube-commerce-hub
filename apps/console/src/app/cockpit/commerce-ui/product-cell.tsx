'use client';
import { useState, type ReactNode } from 'react';
import '@/components/ui/ui.css';
import { thumbUrl } from './client';

/** Listing titles all open with the shop name; dropping it leaves the words that tell products apart. */
export function listingName(title: string, shop?: string) {
  const t = title.trim();
  return shop && t.toLowerCase().startsWith(shop.toLowerCase() + ' ') ? t.slice(shop.length + 1) : t;
}
/** A product as operators recognise it: its picture first, then a name and one line of facts. */
export function ProductCell({ image, title, meta, photoStatus, size = 44 }: { image?: string; title: string; meta?: ReactNode; photoStatus?: string; size?: number }) {
  const src = image?.startsWith('data:image/') ? image : image ? thumbUrl(image) : '';
  const [failed, setFailed] = useState('');
  return (
    <div className="ui-product" style={{ ['--size' as string]: size + 'px' }}>
      <div className="ui-product-photo">
        {src && failed !== src
          ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
          : <span className="ui-product-empty" aria-hidden="true">{photoStatus ? null : '无图'}</span>}
        {photoStatus && <small className="ui-product-photo-status">{photoStatus}</small>}
      </div>
      <div>
        <span className="ui-product-title" title={title}>{title}</span>
        {meta && <small>{meta}</small>}
      </div>
    </div>
  );
}
