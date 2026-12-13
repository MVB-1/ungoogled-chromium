// The compositor gives us device pixels. The model points into the whole
// picture on a fixed scale. Chromium input uses CSS pixels in the viewport.
export function toViewport({x,y},{width,height}) {
  if (![x,y].every(n=>Number.isInteger(n) && n>=0 && n<=1000) ||
      ![width,height].every(n=>Number.isInteger(n) && n>0)) return null;
  return {x:Math.min(width-1,Math.round(x*width/1000)),y:Math.min(height-1,Math.round(y*height/1000))};
}

export function outputSize(width,height) {
  const scale=Math.min(1,1600/Math.max(width,height),Math.sqrt(1600000/(width*height)));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

// Vision models can land on the very edge of a short, filled button. Use
// only the masked image to center that prediction vertically. Preserve x.
// Require one isolated, high-contrast rectangle with a contrasting caption.
// Ambiguous shapes, blank tiles and points over 5 CSS px away are untouched.
export function alignButton(frame,point) {
  const {layout,pixels,width,height}=frame;
  const {x,y}=point;
  const sx=width/layout.width,sy=height/layout.height;
  if (x<21 || x>=layout.width-21 || y<13 || y>=layout.height-13) return point;
  function at(x,y) {
    return 4*(Math.floor((y+.5)*sy)*width+Math.floor((x+.5)*sx));
  }
  const diff=(a,b)=>Math.abs(pixels[a]-pixels[b])+Math.abs(pixels[a+1]-pixels[b+1])+Math.abs(pixels[a+2]-pixels[b+2]);
  let center;
  for(const dy of [-6,6,-9,9,-12,12]) {
    const row=y+dy,color=at(x,row);
    const same=(xx,yy)=>diff(color,at(xx,yy))<60;
    let l=x,r=x;
    while(l>3 && x-l<148 && same(l-1,row)) l--;
    while(r<layout.width-4 && r-x<148 && same(r+1,row)) r++;
    const w=r-l+1;
    if (w<42 || w>240 || Math.abs((l+r)/2-x)>Math.min(22,w*.23)) continue;
    const inset=Math.round(w*.13),a=l+inset,b=r-inset;
    let t=row,d=row;
    while(t>3 && row-t<60 && same(a,t-1) && same(b,t-1)) t--;
    while(d<layout.height-4 && d-row<60 && same(a,d+1) && same(b,d+1)) d++;
    const h=d-t+1,mid=Math.round((d+t)/2);
    if (h<20 || h>60 || w/h<1.35 || w/h>8 || Math.abs(y-mid)>26 ||
        Math.min(Math.abs(y-t),Math.abs(y-d))>5) continue;
    const outside=at(x,t-3);
    if (diff(color,outside)<150 || [at(x,d+3),at(l-3,mid),at(r+3,mid)].some(p=>diff(p,outside)>75)) continue;
    let ink=0,total=0,edges=0;
    for(let col=a;col<=b;col+=2) {
      if(!same(col,t+3)||!same(col,d-3)||diff(at(col,t-3),outside)>75||diff(at(col,d+3),outside)>75) edges++;
      for(let line=t+4;line<=d-4;line+=2) {
        if(diff(at(col,line),color)>160) ink++;
        total++;
      }
    }
    if (edges>1 || ink<Math.max(5,total*.015) || ink>total*.32) continue;
    if (center!==undefined && Math.abs(mid-center)>2) return point;
    center=mid;
  }
  return center===undefined?point:{x,y:center};
}

function decode(s) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const bin=atob(s),bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
  return bytes;
}
function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let s='';
  for (let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}

// Apply privacy masks before a frame can leave the extension. Discard the
// unmasked bitmap immediately. No screenshot is written to session storage.
export async function renderFrame(data,layout,forModel=true) {
  const bitmap=await createImageBitmap(new Blob([decode(data)],{type:'image/jpeg'}));
  const {width,height}=outputSize(bitmap.width,bitmap.height);
  const canvas=new OffscreenCanvas(width,height);
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  try {
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,width,height);
  } finally {bitmap.close();}
  const dx=width/layout.width,dy=height/layout.height;
  ctx.fillStyle='#b7c3c2';
  for (const [left,top,right,bottom] of layout.masks) {
    // Pad edges so antialiasing and JPEG blocks cannot expose characters.
    const l=Math.floor(left*dx)-5,t=Math.floor(top*dy)-5;
    ctx.fillRect(l,t,Math.ceil(right*dx)-l+5,Math.ceil(bottom*dy)-t+5);
  }
  const pixels=ctx.getImageData(0,0,width,height).data;
  let image;
  if (forModel) {
    for (const quality of [.9,.75,.56]) {
      const blob=await canvas.convertToBlob({type:'image/jpeg',quality});
      if (blob.size>1799900) continue;
      image='data:image/jpeg;base64,'+encode(new Uint8Array(await blob.arrayBuffer()));
      break;
    }
    if (!image) throw Error('This screenshot is too large. Reduce the window size and resume.');
  }
  canvas.width=canvas.height=1;
  return {image,pixels,width,height,layout};
}

export function sceneKey({width,height,pixels}) {
  // A small, local repeat-action check. Never send it to the model.
  let hash=2166136261;
  for (let y=4;y<height;y+=13) for (let x=4;x<width;x+=13) {
    const i=(y*width+x)*4;
    const color=(pixels[i]>>5)*64+(pixels[i+1]>>5)*8+(pixels[i+2]>>5);
    hash=Math.imul(hash^color,16777619);
  }
  return hash>>>0;
}

export function stableTarget(before,after,point) {
  const {layout:a,pixels:p,width,height}=before;
  const {layout:b,pixels:q}=after;
  if (width!==after.width || height!==after.height || a.width!==b.width || a.height!==b.height ||
      a.ratio!==b.ratio || a.left!==b.left || a.top!==b.top) return false;
  const centerX=Math.round(point.x*width/a.width),centerY=Math.round(point.y*height/a.height);
  const rx=Math.max(8,Math.round(36*width/a.width)),ry=Math.max(8,Math.round(20*height/a.height));
  let changed=0,count=0;
  for (let y=Math.max(0,centerY-ry);y<Math.min(height,centerY+ry);y++)
    for (let x=Math.max(0,centerX-rx);x<Math.min(width,centerX+rx);x++) {
      const i=(y*width+x)*4;
      if (Math.abs(p[i]-q[i])+Math.abs(p[i+1]-q[i+1])+Math.abs(p[i+2]-q[i+2])>90) changed++;
      count++;
    }
  return count>0 && changed/count<.035;
}
