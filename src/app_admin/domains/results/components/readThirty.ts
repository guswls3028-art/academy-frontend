// 정성원 모의고사 TID 0000-033. Printed landscape page, 780 × 540 pt.
// The four outer L marks align a scan. Phone and name fields are never read.
export function readThirty(image: ImageData): string[] {
  const { width, height, data } = image;
  const failed = "원본의 네 모서리가 모두 보이는 가로 스캔을 사용하세요.";
  if (width < 900 || Math.abs(width / height - 780/540) > .13) throw new Error(failed);
  function dark(x:number,y:number) {
    const i=4*(Math.round(y)*width+Math.round(x));
    return data[i+3] > 160 && data[i]+data[i+1]+data[i+2] < 405;
  }
  const scale = width/940;
  function corner(right:boolean,bottom:boolean){
    // Find the two solid arms independently, rejecting thin lines, dust and missing marks.
    const dx=right?-1:1,dy=bottom?-1:1;
    const at=(i:number,j:number)=>dark((right?width-1:0)+dx*i,(bottom?height-1:0)+dy*j);
    for(let j=0;j<height*.095;j++){
      for(let i=0;i<width*.085;i++){
        if(!at(i,j))continue;
        let hits=0, white=0;
        for(let k=2;k<17;k+=2) for(let v=1;v<8;v+=2){
          if(at(i+k*scale,j+v*scale))hits++;
          if(at(i+v*scale,j+k*scale))hits++;
        }
        for(let a=14;a<=18;a+=2)for(let b=14;b<=18;b+=2) if(!at(i+a*scale,j+b*scale))white++;
        if(hits>=60 && white>=8)return {x:right?width-i:i,y:bottom?height-j:j};
      }
    }
    throw new Error(failed);
  }
  const tl=corner(false,false),tr=corner(true,false),bl=corner(false,true),br=corner(true,true);
  const span=(tr.x-tl.x+br.x-bl.x)/2;
  if(Math.abs(span/(bl.y-tl.y)-871/598)>.055 || Math.abs(tr.y-tl.y)>width*.035 ||
    Math.abs(bl.x-tl.x)>width*.035 || Math.abs(br.x-tr.x)>width*.035 ||
    Math.abs(br.y-bl.y)>width*.035)throw new Error(failed);
  function ink(x:number,y:number,r:number) {
    const u=(x-34.8)/871.6,v=(y-26.5)/598;
    const px=(1-v)*(tl.x*(1-u)+tr.x*u)+v*(bl.x*(1-u)+br.x*u);
    const py=(1-v)*(tl.y*(1-u)+tr.y*u)+v*(bl.y*(1-u)+br.y*u);
    let hits=0,total=0;
    for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
      if(dx*dx+dy*dy>10)continue;
      total++;
      if(dark(px+dx*r*scale/3,py+dy*r*scale/3))hits++;
    }
    return hits/total;
  }
  const anchors=[96,115,134,152,187,206,224,243,308,323,337,352,367,424,439,453,468,483];
  if(anchors.filter(x=>ink(x,54,2)>.65).length<16)throw new Error("정성원 모의고사 30문항 양식의 상단 기준점을 확인해 주세요.");
  return Array.from({length:30},(_,index)=>{
    const y=141.6 + 23.637*(index%20);
    const scores=Array.from({length:5},(_,i)=>ink((index<20?307.9:424.1)+14.65*i,y,3));
    const selected=scores.filter(n=>n>=.68);
    const ambiguous=scores.filter(n=>n>=.38);
    return selected.length===1 && ambiguous.length===1 ? String(scores.indexOf(selected[0])+1) : "";
  });
}
