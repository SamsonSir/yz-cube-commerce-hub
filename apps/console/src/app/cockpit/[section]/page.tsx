import Workbench from '../workbench';
export function generateStaticParams(){
  return ['ads','alerts','rules'].map(section=>({section}));
}
export default async function Page({params}:{params:Promise<{section:string}>}){const {section}=await params;return <Workbench section={section}/>;}
