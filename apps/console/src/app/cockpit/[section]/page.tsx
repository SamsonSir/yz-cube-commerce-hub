import Workbench from '../workbench';
export default async function Page({params}:{params:Promise<{section:string}>}){const {section}=await params;return <Workbench section={section}/>;}
