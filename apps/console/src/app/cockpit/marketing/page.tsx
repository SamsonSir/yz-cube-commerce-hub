'use client';
import {Suspense} from 'react';
import {useSearchParams} from 'next/navigation';
import MarketingDetail from './report';

function MarketingReport(){
  const params=useSearchParams();
  return <MarketingDetail metric={params.get('metric')??undefined}/>;
}

export default function Page(){
  return <Suspense fallback={null}><MarketingReport/></Suspense>;
}
