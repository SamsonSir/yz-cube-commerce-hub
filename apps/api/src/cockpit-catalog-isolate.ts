import sharp from 'sharp';

// Find a dominant, connected subject on a white SKU card. The mask only copies
// original pixels. A separate visual comparison is required before catalog use.
export async function cardSubjects(original:Buffer,comparison=false):Promise<Buffer[]> {
  const {data,info:{width:w,height:h}}=await sharp(original,{limitInputPixels:40e6}).rotate()
    .resize(1600,1600,{fit:'inside',withoutEnlargement:true}).flatten({background:'white'})
    .toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
  if(Math.min(w,h)<160)return [];
  const n=w*h, labels=new Int32Array(n), queue=new Int32Array(n);
  let background=0;
  for(let i=0;i<n;i++){
    const r=data[3*i],g=data[3*i+1],b=data[3*i+2];
    if(Math.min(r,g,b)>(comparison?175:242))background++;
    // A saturated banner touching an edge must not join a neutral product.
    if(Math.max(r,g,b)<(comparison?153:211) && Math.max(r,g,b)-Math.min(r,g,b)<95)labels[i]=-1;
  }
  if(background<n*.45)return [];
  const regions:{id:number;area:number;left:number;top:number;right:number;bottom:number}[]=[];
  let id=0;
  for(let start=0;start<n;start++){
    if(labels[start]!==-1)continue;
    labels[start]=++id;
    let count=1,x0=w,y0=h,x1=0,y1=0;
    queue[0]=start;
    for(let i=0;i<count;i++){
      const j=queue[i],x=j%w,y=Math.floor(j/w);
      x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
      for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)
        for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){
          const k=yy*w+xx;
          if(labels[k]===-1){labels[k]=id;queue[count++]=k;}
        }
    }
    if(count>=n*(comparison ? .018:.035) && x1-x0>w*(comparison ? .36:.48) && y1-y0>h*.12 &&
      x0>=4 && y0>=4 && x1<w-4 && y1<h-4)
      regions.push({id,area:count,left:x0,top:y0,right:x1,bottom:y1});
  }
  if(comparison){
    if(regions.length!==2)return [];
    const [a,b]=regions;
    if(Math.abs(a.left-b.left)>w*.1 || Math.abs(a.right-b.right)>w*.1 || a.bottom>=b.top ||
       Math.min(a.area,b.area)<Math.max(a.area,b.area)*.65)return [];
  }else if(regions.length!==1)return [];
  const results:Buffer[]=[];
  for(const {id:best,left,top,right,bottom} of regions){
    const width=right-left+1,height=bottom-top+1;
    if(width*height<n*(comparison ? .06:.19))continue;
    // Hard contact with a coloured label can leave a truncated product.
    let contact=0;
    for(let y=top-2;y<=bottom+2;y++)for(let x=left-2;x<=right+2;x++){
      const j=y*w+x,offset=j*3;
      const r=data[offset],g=data[offset+1],b=data[offset+2];
      if(Math.max(r,g,b)-Math.min(r,g,b)>100 &&
        [j-w,j+w,j-1,j+1,j-2*w,j+2*w,j-2,j+2].some(k=>labels[k]===best))contact++;
    }
    if(contact>Math.max(10,width*.055))continue;
    const side=Math.ceil(Math.max(width,height)*1.12);
    const out=Buffer.alloc(side*side*3,255);
    const dx=Math.floor((side-width)/2)-left,dy=Math.floor((side-height)/2)-top;
    // Keep fine print, reflections and lens colours. Feather only the narrow rim.
    const radius=comparison?14:3;
    const mask=Buffer.alloc(side*side);
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++)
      if(labels[y*w+x]===best)mask[(y+dy)*side+x+dx]=255;
    const soft=await sharp(mask,{raw:{width:side,height:side,channels:1}})
      .blur(radius/2).greyscale().raw().toBuffer();
    for(let y=Math.max(0,top-radius);y<=Math.min(h-1,bottom+radius);y++)
      for(let x=Math.max(0,left-radius);x<=Math.min(w-1,right+radius);x++){
        const j=y*w+x,k=(y+dy)*side+x+dx;
        if(!soft[k])continue;
        const alpha=labels[j]===best?1:Math.min(1,soft[k]/(comparison?130:65));
        for(let c=0;c<3;c++)out[3*k+c]=Math.round(255-(255-data[3*j+c])*alpha);
      }
    results.push(await sharp(out,{raw:{width:side,height:side,channels:3}}).resize(800,800).jpeg({quality:96}).toBuffer());
  }
  return results;
}
