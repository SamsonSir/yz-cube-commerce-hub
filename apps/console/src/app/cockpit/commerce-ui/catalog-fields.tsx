'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/dialog';
import { Button } from '@/components/ui/button';
import './catalog.css';

export type ProductPhoto = {
  group: string; hash: string; path: string; source?:string; thumbnail?: string;
  kind?: string; manualKind?: string; specs?: string[]; whiteVerified?:boolean; previewFailed?:boolean;
  whiteMethod?: 'cutout' | 'upload'; cutoutSource?: {path: string; hash: string};
};
export type Product = {
  businessLine?: string;
  visualReady?: boolean;
  id: string;
  archived?: boolean;
  code: string;
  name: string;
  optionName: string;
  category: string;
  catalogGroup?:string;
  suggestedGroup?:string;
  manualCategory?:boolean;
  manualType?:boolean;
  costHistory?:{at:string;source:string;from:number|null;to:number|null}[];
  family: string;
  type: string;
  fits: string[];
  cost: number | null;
  packFee: number | null;
  weight: number | null;
  dimensions?: string;
  resolvedWeight?: {
    value: number;
    source: 'manual' | 'parameter' | 'shop_reference' | 'series_reference' | 'estimated';
    label: string;
    estimated: boolean;
    detail: string;
  };
  shopMatch?: {
    shopId: string;
    shopName: string;
    syncedAt: string | null;
    status: 'on_sale' | 'partial' | 'not_listed' | 'unsynced';
    statusLabel: string;
    matchedItems: {
      itemId: number;
      title: string;
      weight: number | null;
      models: { modelId: number; modelSku: string; modelName: string; price: number | null; stock: number | null }[];
    }[];
    matchedSkus: string[];
    totalStock: number;
    referenceWeight: number | null;
  };
  storePrices: { normal?: number; no_comm?: number };
  paramStatus: 'pending' | 'ai' | 'confirmed' | 'none';
  params: Record<string, string>;
  proposedParams: Record<string, string>;
  parameterEvidence?: Record<string,{source:string;value:string}[]>;
  logisticsReference?: Record<string,string>;
  parameterSources?: Record<string, string>;
  proposedParameterSources?: Record<string, string>;
  points: string[];
  suggestions?: { heads: string[]; tags: string[] };
  assets: ProductPhoto[];
  thumbnail?: ProductPhoto | null;
  photoSource?: ProductPhoto | null;
  photoCandidates?: ProductPhoto[];
  whiteHistory?: ProductPhoto[];
  states: string[];
  scanNotes?: string[];
  uses: number;
  unfinishedUses?: number;
  recognitionCached?: boolean;
  autoParameters?: boolean;
  reviewReason?:string;
  uploadNote?: string;
  version: string;
};
export function BatchProgress({ done,total,label }: {done:number;total:number;label:string}) {
  return <progress aria-label={label} value={done} max={total}/>;
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : '操作失败，请重试';
}
export function useAction(refreshOnConflict?: () => void) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const run = async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      if ((e as {status?:number})?.status === 409) refreshOnConflict?.();
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { run, busy, error, setError };
}
export function useLoad<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [key, setKey] = useState(0);
  const refresh = useCallback(() => setKey((v) => v + 1), []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetcher()
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [key, fetcher]);
  return { data, setData, error, loading, refresh };
}
export function Modal({
  title,
  onClose,
  children,
  busy = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  return (
    <Dialog
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="co-form co-modal-body" aria-busy={busy}>
        {children}
      </div>
    </Dialog>
  );
}
export function Alert({ text, retry }: { text: string; retry?: () => void }) {
  return text ? (
    <div className="co-alert" role="alert">
      {text}
      {retry && (
        <Button variant="outline" onClick={retry}>
          重试
        </Button>
      )}
    </div>
  ) : null;
}
export function Actions({ children }: { children: ReactNode }) {
  return <div className="co-actions">{children}</div>;
}
export { fileData } from './browser-folder-transfer';
