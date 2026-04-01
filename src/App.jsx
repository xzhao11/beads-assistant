import { useState, useRef, useEffect, useCallback } from "react";

const isMobile = () => typeof window !== "undefined" && window.innerWidth < 768;

const P = {
  bg:"#FFF6F9", pink:"#FF6B9D", pinkLight:"#FFD6E7", pinkSoft:"#FFF0F6",
  mint:"#6BDFB8", mintLight:"#C8F7E8", lav:"#B48EF0",
  text:"#3D2B3D", muted:"#9B7FA6", border:"#F0D6E8", shadow:"rgba(255,107,157,0.12)",
  blue:"#4444cc", blueLight:"#e8e8ff",
};

const THUMB=8, FP_THRESH=18;

function getFingerprint(imageData,cx,cy,cw,ch,iw,ih){
  const fp=[];
  for(let ty=0;ty<THUMB;ty++) for(let tx=0;tx<THUMB;tx++){
    const px=Math.floor(cx+(tx/THUMB)*cw), py=Math.floor(cy+(ty/THUMB)*ch);
    if(px<0||py<0||px>=iw||py>=ih){fp.push(200,200,200);continue;}
    const i=(py*iw+px)*4; fp.push(imageData.data[i],imageData.data[i+1],imageData.data[i+2]);
  }
  return fp;
}
function fpDist(a,b){let s=0;for(let i=0;i<a.length;i++)s+=Math.abs(a[i]-b[i]);return s/a.length;}
function avgRGB(fp){let r=0,g=0,b=0,n=fp.length/3;for(let i=0;i<fp.length;i+=3){r+=fp[i];g+=fp[i+1];b+=fp[i+2];}return[Math.round(r/n),Math.round(g/n),Math.round(b/n)];}
function toHex(r,g,b){return"#"+[r,g,b].map(v=>v.toString(16).padStart(2,"0")).join("");}

function cellToDataURL(imgBmp,cx,cy,cw,ch){
  const c=document.createElement("canvas");
  c.width=Math.round(cw); c.height=Math.round(ch);
  const ctx=c.getContext("2d");
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high";
  ctx.drawImage(imgBmp,Math.round(cx),Math.round(cy),Math.round(cw),Math.round(ch),0,0,c.width,c.height);
  return c.toDataURL("image/png");
}

let _gid=0;
function freshId(){return++_gid;}

function buildGroups(cells,imgBmp,grid){
  const groups=[];
  for(const cell of cells){
    let best=null,bestD=Infinity;
    for(const g of groups){const d=fpDist(cell.fp,g.fp);if(d<FP_THRESH&&d<bestD){bestD=d;best=g;}}
    if(best){
      best.cells.push(cell);
      best.fp=best.fp.map((v,i)=>Math.round((v*(best.cells.length-1)+cell.fp[i])/best.cells.length));
      best.hex=toHex(...avgRGB(best.fp));
    } else {
      const rgb=avgRGB(cell.fp);
      const thumb=imgBmp?cellToDataURL(imgBmp,grid.ox+cell.col*grid.cw,grid.oy+cell.row*grid.ch,grid.cw,grid.ch):null;
      groups.push({id:freshId(),fp:[...cell.fp],hex:toHex(...rgb),rgb,cells:[cell],subIds:null,thumb});
    }
  }
  return groups;
}

// ─────────────────────────────────────────────────────────────────────────────
export default function App(){
  // substep: "roughBox" | "calibrate" | "finetune"
  const [alignStep, setAlignStep] = useState("roughBox");
  const [step, setStep]           = useState("upload");   // upload | align | immersive
  const [imgBmp, setImgBmp]       = useState(null);
  const [imgData, setImgData]     = useState(null);
  const [dims, setDims]           = useState({w:0,h:0});

  // rough bounding box
  const [box, setBox]             = useState(null);   // {x1,y1,x2,y2}
  // 2×2 calibration box
  const [calBox, setCalBox]       = useState(null);   // {x1,y1,x2,y2}
  const [calSzOverride, setCalSzOverride] = useState(null); // user override for cell size
  // derived cell size & grid center (for center-anchored resize)
  const [cellSz, setCellSz]       = useState(32);
  const [center, setCenter]       = useState({x:0,y:0}); // canvas coords

  // mirror (immersive only)
  const [mirror, setMirror]       = useState({h:false});
  const [dlOpen, setDlOpen]       = useState(false);
  const [dlOpts, setDlOpts]       = useState({mirror:false,highlight:true,countGrid:true});

  // counting grid
  const [countGrid, setCountGrid] = useState({show:false,base:10,offsetCols:0,offsetRows:0,majorWeight:1.5,minorWeight:0.8,color:'#2828d0'});

  // drag state (shared)
  const [dragMode, setDragMode]   = useState(null);   // "drawBox"|"drawCal"|"moveBox"|"resizeBox"|"moveCal"|"resizeCal"|"moveCenter"
  // finetune canvas pan/zoom — ref only, no React state
  const ftView    = useRef({scale:1, panX:0, panY:0});
  const ftPinch   = useRef(null);
  const imView    = useRef({scale:1, panX:0, panY:0});
  const imPinch   = useRef(null);
  const imDrag    = useRef(null);
  const ftActive  = useRef(false); // true while a single finger is down
  const ftCanvasRef = useRef(null);
  const ftDrag  = useRef(null);
  const [dragStart, setDragStart] = useState(null);
  const [snap, setSnap]           = useState(null);
  const [activeH, setActiveH]     = useState(null);

  // immersive
  const [cells, setCells]         = useState([]);
  const [groups, setGroups]       = useState([]);
  // groupMap: id->group for O(1) canvas lookup — rebuilt whenever groups changes
  const groupMapRef = useRef({});
  const [selGroup, setSelGroup]   = useState(null);
  const [done, setDone]           = useState(new Set());
  const [mergeSet, setMergeSet]   = useState(new Set()); // multi-select merge
  const [ctxMenu, setCtxMenu]     = useState(null);
  const [activeTab, setActiveTab] = useState("color");  // "color" | "grid"
  const [sheetOpen, setSheetOpen] = useState(false);    // mobile bottom sheet
  // zoomView lives only in a ref — no React state, so canvas never clears on pan/zoom
  const [mobile, setMobile]       = useState(isMobile());
  const [sortMode, setSortMode]   = useState("color"); // "color" | "count"
  const [dpadStep, setDpadStep]   = useState(1);   // step size in cells for d-pad

  const canvasRef   = useRef(null);
  const fileRef     = useRef(null);
  const mirrorCache = useRef(null);

  // ── derived grid (center-anchored at intersection) ──────────────
  const grid = useCallback(()=>{
    if(!box) return null;
    const cx=center.x, cy=center.y;
    const bx1=Math.min(box.x1,box.x2), by1=Math.min(box.y1,box.y2);
    const bx2=Math.max(box.x1,box.x2), by2=Math.max(box.y1,box.y2);
    // origin: step back from center by whole cells to reach the left/top edge
    // this ensures grid lines pass exactly through (cx, cy)
    const colsLeft  = Math.round((cx - bx1) / cellSz);
    const rowsAbove = Math.round((cy - by1) / cellSz);
    const ox = cx - colsLeft * cellSz;
    const oy = cy - rowsAbove * cellSz;
    const cols = Math.max(1, Math.round((bx2 - ox) / cellSz));
    const rows = Math.max(1, Math.round((by2 - oy) / cellSz));
    return {ox,oy,cols,rows,cw:cellSz,ch:cellSz};
  },[box,center,cellSz]);

  const G = grid(); // current grid object

  // ── load image ───────────────────────────────────────────────────
  useEffect(()=>{
    const onResize=()=>setMobile(isMobile());
    window.addEventListener("resize",onResize);
    return()=>window.removeEventListener("resize",onResize);
  },[]);

  // prevent iOS bounce/scroll when interacting with canvas
  useEffect(()=>{
    const cv=canvasRef.current;
    if(!cv)return;
    const prevent=e=>e.preventDefault();
    cv.addEventListener("touchstart",prevent,{passive:false});
    cv.addEventListener("touchmove",prevent,{passive:false});
    return()=>{cv.removeEventListener("touchstart",prevent);cv.removeEventListener("touchmove",prevent);};
  },[step]);

  const handleFile=useCallback(file=>{
    if(!file)return;
    const img=new Image();
    img.onload=()=>{
      const w=img.naturalWidth,h=img.naturalHeight;
      setDims({w,h});
      const bm=document.createElement("canvas");bm.width=w;bm.height=h;
      const ctx=bm.getContext("2d");ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
      ctx.drawImage(img,0,0,w,h);
      setImgBmp(bm);setImgData(ctx.getImageData(0,0,w,h));
      mirrorCache.current=null;
      setBox(null);setCalBox(null);setAlignStep("roughBox");setStep("align");
    };
    img.src=URL.createObjectURL(file);
  },[]);

  // ── canvas coords ────────────────────────────────────────────────
  // extract coords from mouse or touch event
  const eventXY=useCallback(e=>{
    if(e.touches&&e.touches.length>0){
      return{x:e.touches[0].clientX,y:e.touches[0].clientY};
    }
    return{x:e.clientX,y:e.clientY};
  },[]);

  const toCanvas=useCallback(e=>{
    const{x:cx,y:cy}=eventXY(e);
    const r=canvasRef.current.getBoundingClientRect();
    return{x:(cx-r.left)*(dims.w/r.width),y:(cy-r.top)*(dims.h/r.height)};
  },[dims,eventXY]);

  // ── handle helpers (for boxes) ───────────────────────────────────
  const HR=mobile?22:10;
  function boxHandles(b){
    if(!b)return[];
    const x1=Math.min(b.x1,b.x2),y1=Math.min(b.y1,b.y2);
    const x2=Math.max(b.x1,b.x2),y2=Math.max(b.y1,b.y2);
    const mx=(x1+x2)/2,my=(y1+y2)/2;
    return[{id:"tl",x:x1,y:y1},{id:"tr",x:x2,y:y1},{id:"bl",x:x1,y:y2},{id:"br",x:x2,y:y2},
           {id:"tm",x:mx,y:y1},{id:"bm",x:mx,y:y2},{id:"ml",x:x1,y:my},{id:"mr",x:x2,y:my}];
  }
  const hitHandle=useCallback((x,y,b)=>{
    const r=canvasRef.current.getBoundingClientRect();
    const rad=HR*(dims.w/r.width)*1.8;
    for(const h of boxHandles(b))if(Math.abs(x-h.x)<rad&&Math.abs(y-h.y)<rad)return h.id;
    return null;
  },[dims]);
  const inRect=useCallback((x,y,b)=>{
    if(!b)return false;
    return x>=Math.min(b.x1,b.x2)&&x<=Math.max(b.x1,b.x2)&&y>=Math.min(b.y1,b.y2)&&y<=Math.max(b.y1,b.y2);
  },[]);

  function applyResize(b,h,x,y){
    const nb={...b};
    if(h.includes("l")||h==="ml")nb.x1=x;
    if(h.includes("r")||h==="mr")nb.x2=x;
    if(h.includes("t")||h==="tm")nb.y1=y;
    if(h.includes("b")||h==="bm")nb.y2=y;
    return nb;
  }

  // snap a canvas coord to the nearest grid line intersection
  function snapToIntersection(x, y, sz) {
    return { x: Math.round(x / sz) * sz, y: Math.round(y / sz) * sz };
  }

  // ── mouse handlers ───────────────────────────────────────────────
  const onMD=useCallback(e=>{
    if(step!=="align")return;
    const {x,y}=toCanvas(e);

    if(alignStep==="roughBox"){
      const h=hitHandle(x,y,box);
      if(h){setDragMode("resizeBox");setActiveH(h);setDragStart({x,y});setSnap({...box});return;}
      if(box&&inRect(x,y,box)){setDragMode("moveBox");setDragStart({x,y});setSnap({...box});return;}
      setDragMode("drawBox");setBox({x1:x,y1:y,x2:x,y2:y});
      return;
    }

    if(alignStep==="calibrate"){
      const h=hitHandle(x,y,calBox);
      if(h){setDragMode("resizeCal");setActiveH(h);setDragStart({x,y});setSnap({...calBox});return;}
      if(calBox&&inRect(x,y,calBox)){setDragMode("moveCal");setDragStart({x,y});setSnap({...calBox});return;}
      setDragMode("drawCal");setCalBox({x1:x,y1:y,x2:x,y2:y});
      return;
    }
    if(alignStep==="finetune"){
      const cvr=canvasRef.current.getBoundingClientRect();
      const hitRad=Math.max(20,HR*(dims.w/cvr.width)*2.5);
      // center point is in image coords — map to canvas display coords
      const{scale:fs,panX:fpx,panY:fpy}=ftView.current;
      const dispCx=center.x*fs+fpx, dispCy=center.y*fs+fpy;
      if(Math.abs(x-dispCx)<hitRad&&Math.abs(y-dispCy)<hitRad){
        setDragMode("moveCenter");setDragStart({x,y});setSnap({...center});
        return;
      }
      // otherwise pan
      setDragMode("panFT");setDragStart({x,y});setSnap({...ftView.current});
      return;
    }
  },[step,alignStep,toCanvas,hitHandle,inRect,box,calBox,center,dims]);

  const onMM=useCallback(e=>{
    if(!dragMode)return;
    const {x,y}=toCanvas(e);
    if(dragMode==="drawBox"){setBox(b=>({...b,x2:x,y2:y}));return;}
    if(dragMode==="moveBox"&&snap){const dx=x-dragStart.x,dy=y-dragStart.y;setBox({x1:snap.x1+dx,y1:snap.y1+dy,x2:snap.x2+dx,y2:snap.y2+dy});return;}
    if(dragMode==="resizeBox"&&snap){setBox(applyResize(snap,activeH,x,y));return;}
    if(dragMode==="drawCal"){setCalBox(b=>({...b,x2:x,y2:y}));return;}
    if(dragMode==="moveCal"&&snap){const dx=x-dragStart.x,dy=y-dragStart.y;setCalBox({x1:snap.x1+dx,y1:snap.y1+dy,x2:snap.x2+dx,y2:snap.y2+dy});return;}
    if(dragMode==="resizeCal"&&snap){setCalBox(applyResize(snap,activeH,x,y));return;}
    if(dragMode==="moveCenter"){
      // moveCenter: convert display coords back to image coords
      const{scale:fs,panX:fpx,panY:fpy}=ftView.current;
      setCenter({x:(x-fpx)/fs,y:(y-fpy)/fs});
      return;
    }
    if(dragMode==="panFT"&&snap){
      const dx=x-dragStart.x,dy=y-dragStart.y;
      ftView.current={...snap,panX:snap.panX+dx,panY:snap.panY+dy};
      return;
    }
  },[dragMode,toCanvas,dragStart,snap,activeH]);

  const onMU=useCallback(()=>{setDragMode(null);setActiveH(null);},[]);

  // ── confirm calibration ──────────────────────────────────────────
  const confirmCalibration=useCallback(()=>{
    if(!calBox||!box)return;
    const cw=Math.abs(calBox.x2-calBox.x1)/2;
    const ch=Math.abs(calBox.y2-calBox.y1)/2;
    const autoSz=Math.round((cw+ch)/2*10)/10;
    const newSz=calSzOverride||autoSz; // use manual override if set
    // center = center of the rough box
    const bx1=Math.min(box.x1,box.x2),by1=Math.min(box.y1,box.y2);
    const bx2=Math.max(box.x1,box.x2),by2=Math.max(box.y1,box.y2);
    const cx=(bx1+bx2)/2, cy=(by1+by2)/2;
    const snapCx=Math.round(cx/newSz)*newSz;
    const snapCy=Math.round(cy/newSz)*newSz;
    setCalSzOverride(null);
    setCellSz(newSz);
    setCenter({x:snapCx, y:snapCy});
    ftView.current={scale:1,panX:0,panY:0}; // useEffect will set proper zoom
    setAlignStep("finetune");
  },[calBox,box]);

  // ── initial zoom when entering finetune ─────────────────────────
  useEffect(()=>{
    if(alignStep!=="finetune"||!canvasRef.current||!dims.w)return;
    const t=setTimeout(()=>{
      const cv=canvasRef.current; if(!cv)return;
      const rect=cv.getBoundingClientRect();
      const displayW=rect.width||window.innerWidth;
      // show ~6 cells across the display width
      const cssScale=displayW/dims.w;
      const zoom=(displayW/(6*cellSz))/cssScale;
      const finalScale=Math.max(1,Math.min(15,zoom));
      // pan so center point is centered in view
      ftView.current={
        scale:finalScale,
        panX:dims.w/2-center.x*finalScale,
        panY:dims.h/2-center.y*finalScale,
      };
    },80);
    return()=>clearTimeout(t);
  },[alignStep]);// eslint-disable-line

  // ── mirrored display canvas ──────────────────────────────────────
  const getMirroredCanvas=useCallback((g)=>{
    const key=`${mirror.h}-${g?.ox?.toFixed(1)}-${g?.oy?.toFixed(1)}-${g?.cols}-${g?.rows}-${g?.cw?.toFixed(1)}`;
    if(mirrorCache.current?.key===key)return mirrorCache.current.cv;
    const tmp=document.createElement("canvas");tmp.width=dims.w;tmp.height=dims.h;
    const tctx=tmp.getContext("2d");tctx.imageSmoothingEnabled=true;tctx.imageSmoothingQuality="high";
    if(!mirror.h){tctx.drawImage(imgBmp,0,0);mirrorCache.current={key,cv:tmp};return tmp;}
    tctx.save();
    tctx.translate(mirror.h?dims.w:0,0);
    tctx.scale(mirror.h?-1:1,1);
    tctx.drawImage(imgBmp,0,0);
    tctx.restore();
    if(g){
      const{ox,oy,cols,rows,cw,ch}=g;
      for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
        const sx=Math.round(ox+c*cw),sy=Math.round(oy+r*ch),rw=Math.round(cw),rh=Math.round(ch);
        let dx=sx,dy=sy;
        if(mirror.h)dx=dims.w-sx-rw;
        tctx.drawImage(imgBmp,sx,sy,rw,rh,dx,dy,rw,rh);
      }
    }
    mirrorCache.current={key,cv:tmp};return tmp;
  },[mirror,imgBmp,dims]);

  // ── counting grid draw ───────────────────────────────────────────
  const drawCountGrid=useCallback((ctx,g,cg,mir,canvasW,canvasH)=>{
    if(!cg.show||!g)return;
    const{ox,oy,cols,rows,cw,ch}=g;
    const{base,offsetCols,offsetRows,majorWeight,minorWeight,color}=cg;
    const major=base;          // 10 or 8
    const minor=base/2;        // 5 or 4
    const toX = srcX => mir.h ? canvasW - srcX : srcX;
    const top=oy, bot=oy+rows*ch;
    const lft=mir.h ? canvasW-(ox+cols*cw) : ox;
    const rgt=mir.h ? canvasW-ox           : ox+cols*cw;
    const scale=Math.max(1,cw/32); // scale with cell size
    const fs=Math.max(10,Math.round(cw*0.28));
    // parse color to rgba with alpha
    function colorAlpha(hex,alpha){
      const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);
      return `rgba(${r},${g},${b},${alpha})`;
    }
    ctx.save();
    ctx.font=`bold ${fs}px monospace`;

    // draw helper
    function drawLine(isVert,pos,isMajor){
      ctx.lineWidth=isMajor?majorWeight*scale:minorWeight*scale;
      ctx.strokeStyle=isMajor?colorAlpha(color,0.75):colorAlpha(color,0.45);
      ctx.setLineDash(isMajor?[]:[Math.round(cw*0.25),Math.round(cw*0.2)]);
      ctx.beginPath();
      if(isVert){ctx.moveTo(pos,top);ctx.lineTo(pos,bot);}
      else      {ctx.moveTo(lft,pos);ctx.lineTo(rgt,pos);}
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // vertical lines (cols)
    const startC=offsetCols%minor;
    for(let c=startC;c<=cols;c+=minor){
      if(c<0)continue;
      const isMaj=(Math.round((c-offsetCols)%major)===0);
      const x=toX(ox+c*cw);
      drawLine(true,x,isMaj);
      if(isMaj&&c>0&&c<=cols){
        ctx.fillStyle=colorAlpha(color,0.85);
        ctx.textAlign="center";ctx.textBaseline="bottom";
        ctx.fillText(String(c),x,top-2);
      }
    }
    // horizontal lines (rows)
    const startR=offsetRows%minor;
    for(let r=startR;r<=rows;r+=minor){
      if(r<0)continue;
      const isMaj=(Math.round((r-offsetRows)%major)===0);
      const y=oy+r*ch;
      drawLine(false,y,isMaj);
      if(isMaj&&r>0&&r<=rows){
        ctx.fillStyle=colorAlpha(color,0.85);
        ctx.textAlign="right";ctx.textBaseline="middle";
        ctx.fillText(String(r),Math.min(lft,rgt)-4,y);
      }
    }
    ctx.restore();
  },[]);

  // ── draw helper: a box overlay ───────────────────────────────────
  function drawBox(ctx,b,color,lw,handles,dimOutside,canvasW,canvasH){
    if(!b)return;
    const x1=Math.min(b.x1,b.x2),y1=Math.min(b.y1,b.y2);
    const x2=Math.max(b.x1,b.x2),y2=Math.max(b.y1,b.y2);
    if(dimOutside){
      ctx.fillStyle="rgba(0,0,0,0.38)";
      ctx.fillRect(0,0,canvasW,y1);ctx.fillRect(0,y2,canvasW,canvasH-y2);
      ctx.fillRect(0,y1,x1,y2-y1);ctx.fillRect(x2,y1,canvasW-x2,y2-y1);
    }
    ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.strokeRect(x1,y1,x2-x1,y2-y1);
    if(handles){
      const hr=Math.max(6,Math.round(lw*3));
      for(const h of boxHandles(b)){
        ctx.beginPath();ctx.arc(h.x,h.y,hr,0,Math.PI*2);
        ctx.fillStyle="#fff";ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.stroke();
      }
    }
  }

  // ── main draw ────────────────────────────────────────────────────
  useEffect(()=>{
    if(!canvasRef.current||!imgBmp)return;
    const cv=canvasRef.current;cv.width=dims.w;cv.height=dims.h;
    const ctx=cv.getContext("2d");
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
    ctx.clearRect(0,0,dims.w,dims.h);

    const lw=Math.max(2,dims.w*0.002);
    const fs=Math.max(12,Math.round(dims.w*0.013));

    if(step==="align"){
      // apply pan/zoom for finetune step
      const{scale:fs,panX:fpx,panY:fpy}=ftView.current;
      if(alignStep==="finetune"&&fs!==1){
        ctx.save();
        ctx.translate(fpx,fpy);
        ctx.scale(fs,fs);
      }
      ctx.drawImage(imgBmp,0,0);

      if(alignStep==="roughBox"){
        if(box){
          drawBox(ctx,box,P.pink,lw,true,true,dims.w,dims.h);
          // instruction
          ctx.fillStyle="rgba(255,107,157,0.92)";ctx.font=`bold ${fs}px monospace`;
          ctx.textAlign="left";ctx.textBaseline="top";
          ctx.fillText("Step 1: Draw box around entire design",Math.min(box.x1,box.x2)+6,Math.min(box.y1,box.y2)+6);
        } else {
          ctx.fillStyle="rgba(255,107,157,0.88)";ctx.font=`bold ${Math.round(dims.w*0.018)}px sans-serif`;
          ctx.textAlign="center";ctx.textBaseline="middle";
          ctx.fillText("Step 1 — Draw a box around your entire design",dims.w/2,dims.h/2);
        }
      }

      if(alignStep==="calibrate"){
        // dim + show rough box faintly
        drawBox(ctx,box,P.pinkLight,lw,false,true,dims.w,dims.h);
        // calibration box
        if(calBox){
          drawBox(ctx,calBox,P.mint,lw*1.2,true,false,dims.w,dims.h);
          // show computed cell size
          const cw2=Math.abs(calBox.x2-calBox.x1)/2,ch2=Math.abs(calBox.y2-calBox.y1)/2;
          const sz=Math.round((cw2+ch2)/2*10)/10;
          ctx.fillStyle="rgba(107,223,184,0.92)";ctx.font=`bold ${fs}px monospace`;
          ctx.textAlign="left";ctx.textBaseline="top";
          ctx.fillText(`Cell size ≈ ${sz}px`,Math.min(calBox.x1,calBox.x2)+6,Math.min(calBox.y1,calBox.y2)+6);
          // draw 2×2 guide lines inside cal box
          const x1=Math.min(calBox.x1,calBox.x2),y1=Math.min(calBox.y1,calBox.y2);
          const x2=Math.max(calBox.x1,calBox.x2),y2=Math.max(calBox.y1,calBox.y2);
          ctx.strokeStyle=P.mint;ctx.lineWidth=lw*0.6;ctx.setLineDash([4,4]);
          ctx.beginPath();ctx.moveTo((x1+x2)/2,y1);ctx.lineTo((x1+x2)/2,y2);ctx.stroke();
          ctx.beginPath();ctx.moveTo(x1,(y1+y2)/2);ctx.lineTo(x2,(y1+y2)/2);ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle="rgba(107,223,184,0.92)";ctx.font=`bold ${Math.round(dims.w*0.018)}px sans-serif`;
          ctx.textAlign="center";ctx.textBaseline="middle";
          ctx.fillText("Step 2 — Draw a box around exactly 2×2 cells",dims.w/2,dims.h/2);
        }
      }

      if(alignStep==="finetune"&&G){
        drawBox(ctx,{x1:G.ox,y1:G.oy,x2:G.ox+G.cols*G.cw,y2:G.oy+G.rows*G.ch},P.pink,lw,false,true,dims.w,dims.h);
        // inner grid lines
        ctx.strokeStyle="rgba(255,107,157,0.5)";ctx.lineWidth=Math.max(0.8,lw*0.5);
        for(let r=1;r<G.rows;r++){const y=G.oy+r*G.ch;ctx.beginPath();ctx.moveTo(G.ox,y);ctx.lineTo(G.ox+G.cols*G.cw,y);ctx.stroke();}
        for(let c=1;c<G.cols;c++){const x=G.ox+c*G.cw;ctx.beginPath();ctx.moveTo(x,G.oy);ctx.lineTo(x,G.oy+G.rows*G.ch);ctx.stroke();}
        // center crosshair — draggable anchor
        const csize=Math.max(20,G.cw*0.5);
        const cr=Math.max(8,G.cw*0.22);
        // outer ring
        ctx.beginPath();ctx.arc(center.x,center.y,cr*1.9,0,Math.PI*2);
        ctx.strokeStyle="rgba(255,107,157,0.35)";ctx.lineWidth=lw*2;ctx.stroke();
        // crosshair lines
        ctx.strokeStyle="rgba(255,107,157,0.95)";ctx.lineWidth=lw*1.2;
        ctx.beginPath();ctx.moveTo(center.x-csize,center.y);ctx.lineTo(center.x-cr,center.y);ctx.stroke();
        ctx.beginPath();ctx.moveTo(center.x+cr,center.y);ctx.lineTo(center.x+csize,center.y);ctx.stroke();
        ctx.beginPath();ctx.moveTo(center.x,center.y-csize);ctx.lineTo(center.x,center.y-cr);ctx.stroke();
        ctx.beginPath();ctx.moveTo(center.x,center.y+cr);ctx.lineTo(center.x,center.y+csize);ctx.stroke();
        // filled dot
        ctx.beginPath();ctx.arc(center.x,center.y,cr,0,Math.PI*2);
        ctx.fillStyle="rgba(255,107,157,0.85)";ctx.fill();
        ctx.strokeStyle="#fff";ctx.lineWidth=lw*0.8;ctx.stroke();
        // drag hint label
        ctx.fillStyle="rgba(255,107,157,0.85)";ctx.font=`bold ${Math.max(10,Math.round(G.cw*0.25))}px sans-serif`;
        ctx.textAlign="center";ctx.textBaseline="top";
        ctx.fillText("✦ drag",center.x,center.y+cr+4);
        // label
        ctx.fillStyle="rgba(255,107,157,0.92)";ctx.font=`bold ${fs}px monospace`;
        ctx.textAlign="left";ctx.textBaseline="top";
        ctx.fillText(`${G.cols}×${G.rows} cells · size ${cellSz.toFixed(1)}px`,G.ox+6,G.oy+6);
      }
      if(alignStep==="finetune"&&fs!==1) ctx.restore();
    }

    if(step==="immersive"&&G){
      const{scale:ims,panX:impx,panY:impy}=imView.current;
      ctx.save();
      ctx.translate(impx,impy);
      ctx.scale(ims,ims);
      ctx.drawImage(getMirroredCanvas(G),0,0);
      const{ox,oy,cols,rows,cw,ch}=G;
      for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
        const idx=r*cols+c,cell=cells[idx];if(!cell)continue;
        const sx=Math.round(ox+c*cw),sy=Math.round(oy+r*ch),rw=Math.round(cw),rh=Math.round(ch);
        let dx=sx,dy=sy;
        if(mirror.h)dx=dims.w-sx-rw;
        const grp=groupMapRef.current[cell.groupId];
        const isSel=selGroup!==null&&cell.groupId===selGroup;
        const isDone=done.has(idx);
        if(isDone){
          ctx.fillStyle=grp?grp.hex+"cc":"#888888cc";
          ctx.fillRect(dx+1,dy+1,rw-2,rh-2);
          ctx.fillStyle="rgba(0,0,0,0.5)";
          ctx.font=`bold ${Math.max(8,Math.floor(rw*0.38))}px monospace`;
          ctx.textAlign="center";ctx.textBaseline="middle";
          ctx.fillText("✓",dx+rw/2,dy+rh/2);
        } else if(selGroup!==null&&!isSel){
          // heavy gray overlay so non-selected cells fade into background
          ctx.fillStyle="rgba(180,180,180,0.82)";ctx.fillRect(dx+1,dy+1,rw-2,rh-2);
        } else if(isSel){
          ctx.fillStyle=(grp?.hex||"#888")+"55";ctx.fillRect(dx+1,dy+1,rw-2,rh-2);
          ctx.strokeStyle=P.pink;ctx.lineWidth=Math.max(1.5,rw*0.04);
          ctx.strokeRect(dx+1,dy+1,rw-2,rh-2);
        }
      }
      drawCountGrid(ctx,G,countGrid,mirror,dims.w,dims.h);
      ctx.restore(); // end imView transform
    }
  },[step,alignStep,imgBmp,dims,mirror,getMirroredCanvas,box,calBox,G,center,cellSz,cells,groups,selGroup,done,countGrid,drawCountGrid]);

  // ── download design as image ────────────────────────────────────
  const downloadDesign = useCallback(()=>{
    if(!imgBmp||!G) return;
    const{ox,oy,cols,rows,cw,ch}=G;
    const dw=dims.w, dh=dims.h;
    const tmp=document.createElement("canvas"); tmp.width=dw; tmp.height=dh;
    const ctx=tmp.getContext("2d");
    ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high";

    // draw base image (mirrored or not)
    if(dlOpts.mirror){
      ctx.save();
      ctx.translate(dw,0); ctx.scale(-1,1);
      ctx.drawImage(imgBmp,0,0);
      ctx.restore();
      // re-stamp cells upright
      for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
        const sx=Math.round(ox+c*cw),sy=Math.round(oy+r*ch),rw=Math.round(cw),rh=Math.round(ch);
        const dx=dw-sx-rw;
        ctx.drawImage(imgBmp,sx,sy,rw,rh,dx,sy,rw,rh);
      }
    } else {
      ctx.drawImage(imgBmp,0,0);
    }

    // highlight overlay
    if(dlOpts.highlight && selGroup!==null){
      for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
        const idx=r*cols+c, cell=cells[idx]; if(!cell) continue;
        const sx=Math.round(ox+c*cw),sy=Math.round(oy+r*ch),rw=Math.round(cw),rh=Math.round(ch);
        let dx=sx; if(dlOpts.mirror) dx=dw-sx-rw;
        const isSel=cell.groupId===selGroup;
        const isDone=done.has(idx);
        if(isDone){
          const grp=groupMapRef.current[cell.groupId];
          ctx.fillStyle=grp?grp.hex+"cc":"#888888cc";
          ctx.fillRect(dx+1,sy+1,rw-2,rh-2);
          ctx.fillStyle="rgba(0,0,0,0.5)";
          ctx.font=`bold ${Math.max(8,Math.floor(rw*0.38))}px monospace`;
          ctx.textAlign="center"; ctx.textBaseline="middle";
          ctx.fillText("✓",dx+rw/2,sy+rh/2);
        } else if(!isSel){
          ctx.fillStyle="rgba(180,180,180,0.82)";
          ctx.fillRect(dx+1,sy+1,rw-2,rh-2);
        } else {
          const grp=groupMapRef.current[cell.groupId];
          ctx.fillStyle=(grp?.hex||"#888")+"55";
          ctx.fillRect(dx+1,sy+1,rw-2,rh-2);
          ctx.strokeStyle="#FF6B9D"; ctx.lineWidth=Math.max(1.5,rw*0.04);
          ctx.strokeRect(dx+1,sy+1,rw-2,rh-2);
        }
      }
    }

    // counting grid
    if(dlOpts.countGrid){
      drawCountGrid(ctx,G,countGrid,{h:dlOpts.mirror},dw,dh);
    }

    // download
    const a=document.createElement("a");
    a.download="bead-pattern.png";
    a.href=tmp.toDataURL("image/png");
    a.click();
    setDlOpen(false);
  },[imgBmp,G,dims,dlOpts,selGroup,cells,done,groups,countGrid,drawCountGrid,groupMapRef]);

  // ── analyze ──────────────────────────────────────────────────────
  const analyze=useCallback(()=>{
    if(!imgData||!G)return;
    _gid=0;
    const{ox,oy,cols,rows,cw,ch}=G;
    const newCells=[];
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
      const fp=getFingerprint(imgData,ox+c*cw,oy+r*ch,cw,ch,dims.w,dims.h);
      newCells.push({row:r,col:c,fp,groupId:-1});
    }
    const grps=buildGroups(newCells,imgBmp,G);
    grps.forEach(g=>g.cells.forEach(cell=>{cell.groupId=g.id;}));
    groupMapRef.current = Object.fromEntries(grps.map(g=>[g.id,g]));
    setCells(newCells);setGroups(grps);
    setDone(new Set());setSelGroup(null);setMergeSet(new Set());
    imView.current={scale:1,panX:0,panY:0};
    setStep("immersive");
  },[imgData,imgBmp,G,dims]);

  // ── group ops ────────────────────────────────────────────────────
  const deleteGroup=useCallback(gid=>{
    setGroups(gs=>{
      const next=gs.filter(g=>g.id!==gid);
      groupMapRef.current=Object.fromEntries(next.map(g=>[g.id,g]));
      return next;
    });
    setCells(cs=>cs.map(c=>c.groupId===gid?{...c,groupId:-1}:c));
    if(selGroup===gid)setSelGroup(null);
    setMergeSet(s=>{const n=new Set(s);n.delete(gid);return n;});
  },[selGroup]);

  const mergeSelected=useCallback(()=>{
    if(mergeSet.size<2)return;
    const ids=[...mergeSet];
    const newId=freshId(); // fresh id for merged group — avoids any stale reference
    // build new groups array and update groupMap atomically before any setState
    let newGroups;
    setGroups(gs=>{
      const targets=gs.filter(g=>ids.includes(g.id));
      if(targets.length<2)return gs;
      const allCellsFromGroups=targets.flatMap(g=>g.cells);
      const allFp=allCellsFromGroups.map(c=>c.fp);
      const fp=allFp[0].map((_,i)=>Math.round(allFp.reduce((s,f)=>s+f[i],0)/allFp.length));
      const rgb=avgRGB(fp);
      const merged={
        id:newId,
        fp,rgb,hex:toHex(...rgb),
        thumb:targets[0].thumb,
        subIds:targets.flatMap(g=>g.subIds||[g.id]),
        cells:[],
      };
      newGroups=gs.filter(g=>!ids.includes(g.id)).concat(merged);
      groupMapRef.current=Object.fromEntries(newGroups.map(g=>[g.id,g]));
      return newGroups;
    });
    setCells(cs=>cs.map(c=>ids.includes(c.groupId)?{...c,groupId:newId}:c));
    setMergeSet(new Set());setSelGroup(newId);
  },[mergeSet]);

  const splitGroup=useCallback(gid=>{
    setGroups(gs=>{
      const grp=gs.find(g=>g.id===gid);
      if(!grp||!grp.subIds||grp.subIds.length<2)return gs;
      _gid=Math.max(...gs.map(g=>g.id));
      const subs=buildGroups(grp.cells.map(c=>({...c,groupId:-1})),imgBmp,G);
      subs.forEach(sg=>sg.cells.forEach(c=>{c.groupId=sg.id;}));
      setCells(cs=>{
        const lk=new Map();
        subs.forEach(sg=>sg.cells.forEach(c=>lk.set(`${c.row}-${c.col}`,sg.id)));
        return cs.map(c=>({...c,groupId:lk.get(`${c.row}-${c.col}`)??c.groupId}));
      });
      const next=gs.filter(g=>g.id!==gid).concat(subs);
      groupMapRef.current=Object.fromEntries(next.map(g=>[g.id,g]));
      return next;
    });
    setSelGroup(null);setMergeSet(new Set());
  },[imgBmp,G]);

  // ── cell hit (immersive) ─────────────────────────────────────────
  const findCell=useCallback((x,y)=>{
    if(!G)return null;
    // inverse imView transform to get image coords
    const{scale:ims,panX:impx,panY:impy}=imView.current;
    const ix=(x-impx)/ims, iy=(y-impy)/ims;
    const{ox,oy,cols,rows,cw,ch}=G;
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
      const sx=Math.round(ox+c*cw),sy=Math.round(oy+r*ch),rw=Math.round(cw),rh=Math.round(ch);
      let dx=sx,dy=sy;
      if(mirror.h)dx=dims.w-sx-rw;
      if(ix>=dx&&ix<dx+rw&&iy>=dy&&iy<dy+rh)return r*cols+c;
    }
    return null;
  },[G,mirror,dims]);

  const onRightClick=useCallback(e=>{
    e.preventDefault(); // always prevent context menu (stops iOS long-press zoom-out)
    if(step!=="immersive")return;
    const{x,y}=toCanvas(e);
    const found=findCell(x,y);if(found===null)return;
    const rect=canvasRef.current.getBoundingClientRect();
    setCtxMenu({screenX:e.clientX,screenY:e.clientY,cellIdx:found});
  },[step,toCanvas,findCell]);

  const onCanvasClick=useCallback(e=>{
    if(ctxMenu){setCtxMenu(null);return;}
    // single cell click no longer marks done — use right-click menu instead
  },[ctxMenu]);

  const ctxCell=ctxMenu?cells[ctxMenu.cellIdx]:null;
  const ctxGrp=ctxCell?groups.find(g=>g.id===ctxCell.groupId):null;

  const total=G?G.rows*G.cols:0;
  const pct=total>0?Math.round(done.size/total*100):0;
  // perceptual sort key: bucket by gray/colored, then lightness, then hue
  function sortKey(rgb){
    const r=rgb[0]/255,g=rgb[1]/255,b=rgb[2]/255;
    const max=Math.max(r,g,b),min=Math.min(r,g,b);
    const l=(max+min)/2;
    const d=max-min;
    const s=d<0.001?0:(l>0.5?d/(2-max-min):d/(max+min));
    // if saturation very low → achromatic; sort purely by lightness (dark→light)
    if(s<0.12) return s<0.001 ? l*1000 : 500+l*500; // grays/blacks/whites: 0–1000
    // chromatic: bucket into hue zones above 1000
    let h=max===r?(g-b)/d+(g<b?6:0):max===g?(b-r)/d+2:(r-g)/d+4;
    h=h/6; // 0–1
    return 1000 + h*1000 + l*0.5; // hue is primary, lightness secondary
  }
  // ── Zoom Calibration Canvas (mobile) ────────────────────────────
  // Entirely imperative — zero React state for pan/zoom to avoid canvas clearing
  const zoomCalRef = useRef(null);

  // Everything lives in a single mutable object
  const zView = useRef({scale:4, panX:0, panY:0});
  const zCal  = useRef(null);   // mirrors calBox but mutable
  const zDrag = useRef(null);   // current drag operation
  const zPinch= useRef(null);   // pinch start snapshot

  // Keep zCal in sync whenever calBox state changes
  useEffect(()=>{ zCal.current = calBox ? {...calBox} : null; },[calBox]);

  // Draw function — pure imperative, reads from refs only
  const zDraw = useCallback(()=>{
    const cv = zoomCalRef.current;
    if(!cv || !imgBmp) return;
    // Set pixel dimensions to match physical display pixels
    const W = cv.offsetWidth  || window.innerWidth;
    const H = cv.offsetHeight || window.innerHeight - 120;
    cv.width  = W;
    cv.height = H;
    const ctx = cv.getContext("2d");
    const {scale, panX, panY} = zView.current;
    const cb = zCal.current;

    // 1. draw zoomed image
    ctx.clearRect(0,0,W,H);
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(scale, scale);
    ctx.drawImage(imgBmp, 0,0);
    ctx.restore();

    if(!cb) return;

    // 2. compute box screen coords
    const x1=Math.min(cb.x1,cb.x2), y1=Math.min(cb.y1,cb.y2);
    const x2=Math.max(cb.x1,cb.x2), y2=Math.max(cb.y1,cb.y2);
    const sx1=x1*scale+panX, sy1=y1*scale+panY;
    const sx2=x2*scale+panX, sy2=y2*scale+panY;
    const bw=sx2-sx1, bh=sy2-sy1;

    // 3. dim outside box
    ctx.fillStyle="rgba(0,0,0,0.45)";
    ctx.fillRect(0,0,W,sy1);
    ctx.fillRect(0,sy2,W,H-sy2);
    ctx.fillRect(0,sy1,sx1,bh);
    ctx.fillRect(sx2,sy1,W-sx2,bh);

    // 4. box border + midlines
    ctx.strokeStyle="#6BDFB8"; ctx.lineWidth=3;
    ctx.strokeRect(sx1,sy1,bw,bh);
    ctx.setLineDash([6,4]); ctx.lineWidth=1.5;
    ctx.beginPath();ctx.moveTo(sx1+bw/2,sy1);ctx.lineTo(sx1+bw/2,sy2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(sx1,sy1+bh/2);ctx.lineTo(sx2,sy1+bh/2);ctx.stroke();
    ctx.setLineDash([]);

    // 5. cell size label
    const sz = Math.round(((x2-x1)+(y2-y1))/4*10)/10;
    ctx.fillStyle="#6BDFB8"; ctx.font="bold 14px monospace";
    ctx.textAlign="center"; ctx.textBaseline="bottom";
    ctx.fillText(`cell ≈ ${sz}px`, sx1+bw/2, sy1-6);

    // 6. corner handles
    const HR=26;
    [[sx1,sy1,"tl"],[sx2,sy1,"tr"],[sx1,sy2,"bl"],[sx2,sy2,"br"]].forEach(([hx,hy])=>{
      ctx.beginPath(); ctx.arc(hx,hy,HR,0,Math.PI*2);
      ctx.fillStyle="rgba(107,223,184,0.9)"; ctx.fill();
      ctx.strokeStyle="#fff"; ctx.lineWidth=2.5; ctx.stroke();
      ctx.fillStyle="#fff"; ctx.font="bold 18px sans-serif";
      ctx.textAlign="center"; ctx.textBaseline="middle";
      ctx.fillText("+", hx, hy);
    });
  },[imgBmp]);

  // Attach all events imperatively when the overlay is visible
  useEffect(()=>{
    const cv = zoomCalRef.current;
    if(!cv) return;

    // Set initial view centered on calBox
    const cb = zCal.current;
    if(cb){
      const cx=(cb.x1+cb.x2)/2, cy=(cb.y1+cb.y2)/2;
      const W=cv.offsetWidth||window.innerWidth;
      const H=cv.offsetHeight||(window.innerHeight-120);
      const sc = Math.min(W,H)*0.55 / (Math.abs(cb.x2-cb.x1));
      zView.current = {scale:sc, panX:W/2-cx*sc, panY:H/2-cy*sc};
    }
    // draw once immediately
    zDraw();

    function clientXY(e){
      const r = cv.getBoundingClientRect();
      const src = (e.touches&&e.touches.length>0) ? e.touches[0] : e;
      return {x: src.clientX - r.left, y: src.clientY - r.top};
    }
    function imgXY(sx,sy){
      const {scale,panX,panY}=zView.current;
      return {x:(sx-panX)/scale, y:(sy-panY)/scale};
    }
    function cornerHit(sx,sy){
      const cb=zCal.current; if(!cb) return null;
      const {scale,panX,panY}=zView.current;
      const x1=Math.min(cb.x1,cb.x2),y1=Math.min(cb.y1,cb.y2);
      const x2=Math.max(cb.x1,cb.x2),y2=Math.max(cb.y1,cb.y2);
      const corners=[
        {id:"tl",hx:x1*scale+panX,hy:y1*scale+panY},
        {id:"tr",hx:x2*scale+panX,hy:y1*scale+panY},
        {id:"bl",hx:x1*scale+panX,hy:y2*scale+panY},
        {id:"br",hx:x2*scale+panX,hy:y2*scale+panY},
      ];
      const HR=36;
      for(const c of corners) if(Math.abs(sx-c.hx)<HR&&Math.abs(sy-c.hy)<HR) return c.id;
      return null;
    }
    function insideBox(sx,sy){
      const cb=zCal.current; if(!cb) return false;
      const {scale,panX,panY}=zView.current;
      const x1=Math.min(cb.x1,cb.x2)*scale+panX, y1=Math.min(cb.y1,cb.y2)*scale+panY;
      const x2=Math.max(cb.x1,cb.x2)*scale+panX, y2=Math.max(cb.y1,cb.y2)*scale+panY;
      return sx>x1&&sx<x2&&sy>y1&&sy<y2;
    }

    function onStart(e){
      e.preventDefault();
      // pinch start
      if(e.touches&&e.touches.length>=2){
        const t=e.touches;
        zPinch.current={
          dist:Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY),
          scale:zView.current.scale,
          panX:zView.current.panX,
          panY:zView.current.panY,
          midX:(t[0].clientX+t[1].clientX)/2-cv.getBoundingClientRect().left,
          midY:(t[0].clientY+t[1].clientY)/2-cv.getBoundingClientRect().top,
        };
        zDrag.current=null;
        return;
      }
      zPinch.current=null;
      const {x,y}=clientXY(e);
      const corner=cornerHit(x,y);
      if(corner){
        zDrag.current={type:"resize",handle:corner};
        return;
      }
      if(insideBox(x,y)){
        zDrag.current={type:"move",startX:x,startY:y,snapCal:{...zCal.current}};
        return;
      }
      zDrag.current={type:"pan",startX:x,startY:y,snapView:{...zView.current}};
    }

    function onMove(e){
      e.preventDefault();
      // two-finger pinch
      if(e.touches&&e.touches.length>=2&&zPinch.current){
        const p=zPinch.current;
        const t=e.touches;
        const dist=Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
        const ratio=dist/p.dist;
        const newScale=Math.max(0.5,Math.min(40,p.scale*ratio));
        const newPanX=p.midX-(p.midX-p.panX)*(newScale/p.scale);
        const newPanY=p.midY-(p.midY-p.panY)*(newScale/p.scale);
        zView.current={scale:newScale,panX:newPanX,panY:newPanY};
        zDraw();
        return;
      }
      const d=zDrag.current; if(!d) return;
      const {x,y}=clientXY(e);
      if(d.type==="pan"){
        const dx=x-d.startX, dy=y-d.startY;
        zView.current={...d.snapView,panX:d.snapView.panX+dx,panY:d.snapView.panY+dy};
        zDraw();
      } else if(d.type==="move"){
        const {scale}=zView.current;
        const dx=(x-d.startX)/scale, dy=(y-d.startY)/scale;
        zCal.current={
          x1:d.snapCal.x1+dx, y1:d.snapCal.y1+dy,
          x2:d.snapCal.x2+dx, y2:d.snapCal.y2+dy,
        };
        zDraw();
      } else if(d.type==="resize"){
        const img=imgXY(x,y);
        const nb={...zCal.current};
        const h=d.handle;
        if(h.includes("l")) nb.x1=img.x;
        if(h.includes("r")) nb.x2=img.x;
        if(h.includes("t")) nb.y1=img.y;
        if(h.includes("b")) nb.y2=img.y;
        zCal.current=nb;
        zDraw();
      }
    }

    function onEnd(e){
      e.preventDefault();
      if(!e.touches||e.touches.length<2) zPinch.current=null;
      if(!e.touches||e.touches.length===0){
        // sync final calBox back to React state for confirmCalibration
        if(zDrag.current&&(zDrag.current.type==="resize"||zDrag.current.type==="move")){
          setCalBox({...zCal.current});
        }
        zDrag.current=null;
      }
    }

    cv.addEventListener("touchstart", onStart, {passive:false});
    cv.addEventListener("touchmove",  onMove,  {passive:false});
    cv.addEventListener("touchend",   onEnd,   {passive:false});
    cv.addEventListener("mousedown",  onStart);
    cv.addEventListener("mousemove",  onMove);
    cv.addEventListener("mouseup",    onEnd);
    return()=>{
      cv.removeEventListener("touchstart", onStart);
      cv.removeEventListener("touchmove",  onMove);
      cv.removeEventListener("touchend",   onEnd);
      cv.removeEventListener("mousedown",  onStart);
      cv.removeEventListener("mousemove",  onMove);
      cv.removeEventListener("mouseup",    onEnd);
    };
  },[zDraw]);

  // When overlay becomes visible: create initial box if needed, init zoom, draw
  const zCalibrating = mobile && alignStep==="calibrate" && !!imgBmp;
  useEffect(()=>{
    if(!zCalibrating) return;
    const t = setTimeout(()=>{
      const cv = zoomCalRef.current;
      if(!cv) return;

      // create initial 2x2 box if not already set
      if(!zCal.current && box){
        const bx1=Math.min(box.x1,box.x2), by1=Math.min(box.y1,box.y2);
        const bx2=Math.max(box.x1,box.x2), by2=Math.max(box.y1,box.y2);
        const estCell = Math.max(8, Math.min(Math.round(((bx2-bx1)+(by2-by1))/2/20), 80));
        const cx=(bx1+bx2)/2, cy=(by1+by2)/2;
        const initBox={x1:cx-estCell, y1:cy-estCell, x2:cx+estCell, y2:cy+estCell};
        zCal.current = initBox;
        setCalBox(initBox);
      }

      const cb = zCal.current;
      if(!cb) return;

      const W = cv.offsetWidth  || window.innerWidth;
      const H = cv.offsetHeight || window.innerHeight - 120;
      const cx = (cb.x1+cb.x2)/2, cy = (cb.y1+cb.y2)/2;
      const boxW = Math.max(Math.abs(cb.x2-cb.x1), 1);
      const sc = Math.min(W,H) * 0.55 / boxW;
      zView.current = {scale:sc, panX:W/2-cx*sc, panY:H/2-cy*sc};
      zDraw();
    }, 150);
    return ()=>clearTimeout(t);
  },[zCalibrating, zDraw, box]);

    // ── Finetune canvas (mobile) — same pattern as calibration overlay ──
  const ftDraw = useCallback(()=>{
    const cv = ftCanvasRef.current;
    if(!cv || !imgBmp) return;
    const W = cv.offsetWidth  || window.innerWidth;
    const H = cv.offsetHeight || 260;
    if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;}
    const ctx = cv.getContext("2d");
    const{scale,panX,panY}=ftView.current;
    ctx.clearRect(0,0,W,H);
    // draw image with pan/zoom
    ctx.save();
    ctx.translate(panX,panY);
    ctx.scale(scale,scale);
    ctx.drawImage(imgBmp,0,0);
    ctx.restore();
    // draw grid overlay if G exists
    if(G){
      const{ox,oy,cols,rows,cw,ch}=G;
      // inner grid lines
      ctx.strokeStyle="rgba(255,107,157,0.5)";
      ctx.lineWidth=Math.max(0.5,scale*0.8);
      for(let r=0;r<=rows;r++){
        const y=(oy+r*ch)*scale+panY;
        ctx.beginPath();ctx.moveTo(ox*scale+panX,y);ctx.lineTo((ox+cols*cw)*scale+panX,y);ctx.stroke();
      }
      for(let c=0;c<=cols;c++){
        const x=(ox+c*cw)*scale+panX;
        ctx.beginPath();ctx.moveTo(x,oy*scale+panY);ctx.lineTo(x,(oy+rows*ch)*scale+panY);ctx.stroke();
      }
      // center crosshair
      const cx2=center.x*scale+panX, cy2=center.y*scale+panY;
      const cs=Math.max(14,cw*scale*0.5);
      const cr=Math.max(7,cw*scale*0.2);
      ctx.strokeStyle="rgba(255,107,157,0.95)";ctx.lineWidth=Math.max(1.5,scale*1.5);
      ctx.beginPath();ctx.moveTo(cx2-cs,cy2);ctx.lineTo(cx2-cr,cy2);ctx.stroke();
      ctx.beginPath();ctx.moveTo(cx2+cr,cy2);ctx.lineTo(cx2+cs,cy2);ctx.stroke();
      ctx.beginPath();ctx.moveTo(cx2,cy2-cs);ctx.lineTo(cx2,cy2-cr);ctx.stroke();
      ctx.beginPath();ctx.moveTo(cx2,cy2+cr);ctx.lineTo(cx2,cy2+cs);ctx.stroke();
      ctx.beginPath();ctx.arc(cx2,cy2,cr,0,Math.PI*2);
      ctx.fillStyle="rgba(255,107,157,0.85)";ctx.fill();
      ctx.strokeStyle="#fff";ctx.lineWidth=1;ctx.stroke();
      // label
      ctx.fillStyle="rgba(255,107,157,0.9)";ctx.font="bold 11px monospace";
      ctx.textAlign="left";ctx.textBaseline="top";
      ctx.fillText(`${G.cols}×${G.rows} · ${cellSz.toFixed(1)}px`,ox*scale+panX+4,oy*scale+panY+4);
    }
  },[imgBmp,G,center,cellSz]);

  // Attach events to ftCanvas imperatively
  useEffect(()=>{
    const cv=ftCanvasRef.current; if(!cv)return;
    function xy(e){
      const r=cv.getBoundingClientRect();
      const t=e.touches?e.touches[0]:e;
      return{x:t.clientX-r.left,y:t.clientY-r.top};
    }
    function nearCenter(sx,sy){
      if(!G)return false;
      const{scale,panX,panY}=ftView.current;
      const cx=center.x*scale+panX, cy=center.y*scale+panY;
      return Math.hypot(sx-cx,sy-cy)<36;
    }
    function onStart(e){
      e.preventDefault();
      // if a single finger is already active, ignore all new touch events
      // this blocks iOS long-press phantom second-touch from triggering pinch
      if(ftActive.current && e.touches&&e.touches.length>=2) return;
      if(e.touches&&e.touches.length>=2){
        const t=e.touches;
        const dist=Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
        if(dist>40){
          ftPinch.current={
            dist,
            ...ftView.current,
            midX:(t[0].clientX+t[1].clientX)/2-cv.getBoundingClientRect().left,
            midY:(t[0].clientY+t[1].clientY)/2-cv.getBoundingClientRect().top,
          };
          ftDrag.current=null; return;
        }
        return;
      }
      ftActive.current=true;
      ftPinch.current=null;
      const{x,y}=xy(e);
      if(nearCenter(x,y)){
        ftDrag.current={type:"center",startX:x,startY:y,snapCenter:{...center}};
      } else {
        ftDrag.current={type:"pan",startX:x,startY:y,snapView:{...ftView.current}};
      }
    }
    function onMove(e){
      e.preventDefault();
      // never do pinch zoom if we started dragging the center point
      const isCenter=ftDrag.current&&ftDrag.current.type==="center";
      if(e.touches&&e.touches.length>=2&&ftPinch.current&&!isCenter){
        const p=ftPinch.current;
        const t=e.touches;
        const dist=Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
        if(Math.abs(dist-p.dist)<2) return;
        const ns=Math.max(0.3,Math.min(30,p.scale*(dist/p.dist)));
        ftView.current={scale:ns,panX:p.midX-(p.midX-p.panX)*(ns/p.scale),panY:p.midY-(p.midY-p.panY)*(ns/p.scale)};
        ftDraw(); return;
      }
      const d=ftDrag.current; if(!d)return;
      const{x,y}=xy(e);
      if(d.type==="pan"){
        ftView.current={...d.snapView,panX:d.snapView.panX+(x-d.startX),panY:d.snapView.panY+(y-d.startY)};
        ftDraw();
      } else if(d.type==="center"){
        const{scale,panX,panY}=ftView.current;
        setCenter({x:(x-panX)/scale,y:(y-panY)/scale});
      }
    }
    function onEnd(e){
      e.preventDefault();
      if(!e.touches||e.touches.length<2)ftPinch.current=null;
      if(!e.touches||e.touches.length===0){
        ftDrag.current=null;
        ftActive.current=false;
      }
    }
    cv.addEventListener("touchstart",onStart,{passive:false});
    cv.addEventListener("touchmove", onMove, {passive:false});
    cv.addEventListener("touchend",  onEnd,  {passive:false});
    cv.addEventListener("mousedown", onStart);
    cv.addEventListener("mousemove", onMove);
    cv.addEventListener("mouseup",   onEnd);
    return()=>{
      cv.removeEventListener("touchstart",onStart);
      cv.removeEventListener("touchmove", onMove);
      cv.removeEventListener("touchend",  onEnd);
      cv.removeEventListener("mousedown", onStart);
      cv.removeEventListener("mousemove", onMove);
      cv.removeEventListener("mouseup",   onEnd);
    };
  },[ftDraw]);

  // Redraw ftCanvas whenever center/cellSz/G changes
  const ftVisible = mobile && step==="align" && alignStep==="finetune";
  useEffect(()=>{ if(ftVisible) ftDraw(); },[ftVisible,ftDraw,center,cellSz]);

  // Init ftView when finetune becomes visible — zoom to show ~8 cells around center
  const ftVisiblePrev = useRef(false);
  useEffect(()=>{
    if(!ftVisible){ftVisiblePrev.current=false;return;}
    if(ftVisiblePrev.current)return; // only init once per entry
    ftVisiblePrev.current=true;
    const cv=ftCanvasRef.current; if(!cv)return;
    const t=setTimeout(()=>{
      const W=cv.offsetWidth||window.innerWidth;
      const H=cv.offsetHeight||300;
      // zoom so 8 cells fill the shorter canvas dimension
      const cellsToShow=8;
      const sc=Math.min(W,H)/(cellSz*cellsToShow);
      const cx=center.x, cy=center.y;
      ftView.current={
        scale:Math.max(1,sc),
        panX:W/2-cx*Math.max(1,sc),
        panY:H/2-cy*Math.max(1,sc),
      };
      ftDraw();
    },120);
    return()=>clearTimeout(t);
  },[ftVisible,ftDraw,cellSz,center]);

  const sorted=[...groups].sort((a,b)=>{
    if(sortMode==="count") return b.cells.length-a.cells.length;
    return sortKey(a.rgb||avgRGB(a.fp)) - sortKey(b.rgb||avgRGB(b.fp));
  });
  const cg=countGrid;
  const setCG=patch=>setCountGrid(c=>({...c,...patch}));

  // ── shared controls ──────────────────────────────────────────────
  const Ctrl=({label,value,onChange,min=0,max=99999,step:s=0.1})=>(
    <div style={{display:"flex",flexDirection:"column",gap:3}}>
      <span style={{fontSize:10,color:P.muted,textTransform:"uppercase",letterSpacing:"0.4px"}}>{label}</span>
      <div style={{display:"flex",alignItems:"center",gap:3}}>
        <button onMouseDown={e=>{e.preventDefault();onChange(Math.max(min,parseFloat((value-s).toFixed(1))));}} style={bsm}>−</button>
        <input type="number" value={value} step={s} min={min} max={max}
          onChange={e=>{const v=parseFloat(e.target.value);if(!isNaN(v))onChange(v);}}
          style={{width:62,textAlign:"center",fontSize:12,fontWeight:700,fontFamily:"monospace",border:`1.5px solid ${P.border}`,borderRadius:6,padding:"2px 4px",color:P.text,background:"#fff",outline:"none"}}/>
        <button onMouseDown={e=>{e.preventDefault();onChange(Math.min(max,parseFloat((value+s).toFixed(1))));}} style={bsm}>+</button>
      </div>
    </div>
  );

  const CellCtrl=({label,value,onChange,min=1,max=500})=>(
    <div style={{display:"flex",flexDirection:"column",gap:3}}>
      <span style={{fontSize:10,color:P.muted,textTransform:"uppercase",letterSpacing:"0.4px"}}>{label}</span>
      <div style={{display:"flex",alignItems:"center",gap:3}}>
        <button onMouseDown={e=>{e.preventDefault();onChange(Math.max(min,value-1));}} style={bsm}>−</button>
        <input type="number" value={value} min={min} max={max} step={1}
          onChange={e=>{const v=parseInt(e.target.value);if(!isNaN(v))onChange(Math.max(min,Math.min(max,v)));}}
          style={{width:46,textAlign:"center",fontSize:13,fontWeight:700,fontFamily:"monospace",border:`1.5px solid ${P.border}`,borderRadius:6,padding:"2px 4px",color:P.text,background:"#fff",outline:"none"}}/>
        <button onMouseDown={e=>{e.preventDefault();onChange(Math.min(max,value+1));}} style={bsm}>+</button>
      </div>
    </div>
  );

  // ── render ───────────────────────────────────────────────────────
  return(
    <div style={{minHeight:"100vh",background:P.bg,fontFamily:"'DM Sans',sans-serif",color:P.text}}
      onClick={()=>ctxMenu&&setCtxMenu(null)}>

      {/* header */}
      <div style={{background:"#fff",borderBottom:`2px solid ${P.border}`,padding:"10px 20px",display:"flex",alignItems:"center",gap:12,boxShadow:`0 2px 12px ${P.shadow}`}}>
        <div style={{width:34,height:34,borderRadius:10,background:`linear-gradient(135deg,${P.pink},${P.lav})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17}}>🧵</div>
        <div>
          <div style={{fontWeight:800,fontSize:15,letterSpacing:"-0.3px"}}>Bead Pattern Assistant</div>
          <div style={{fontSize:10,color:P.muted}}>Beads Time Studio</div>
        </div>
        {step!=="upload"&&(
          <div style={{marginLeft:"auto",display:"flex",gap:6,alignItems:"center"}}>
            {[
              {id:"align",label:"Align"},
              {id:"immersive",label:"Bead Mode"},
            ].map((s,i)=>(
              <div key={s.id} style={{display:"flex",alignItems:"center",gap:4}}>
                <div style={{width:22,height:22,borderRadius:"50%",background:step===s.id?P.pink:(step==="immersive"&&s.id==="align")?P.mint:P.border,color:"#fff",fontSize:10,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center"}}>{i+1}</div>
                <span style={{fontSize:11,color:step===s.id?P.pink:P.muted,fontWeight:step===s.id?700:400}}>{s.label}</span>
                {i===0&&<span style={{color:P.border}}>›</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* upload */}
      {step==="upload"&&(
        <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",minHeight:"82vh",gap:20}}>
          <div style={{textAlign:"center"}}>
            <div style={{fontSize:52,marginBottom:6}}>🪡</div>
            <h1 style={{fontSize:26,fontWeight:900,margin:0}}>Drop your bead pattern</h1>
            <p style={{color:P.muted,marginTop:6,fontSize:14}}>Full resolution — no quality loss</p>
          </div>
          <div onClick={()=>fileRef.current.click()}
            onDrop={e=>{e.preventDefault();handleFile(e.dataTransfer.files[0]);}}
            onDragOver={e=>e.preventDefault()}
            style={{width:300,height:180,border:`2.5px dashed ${P.pink}`,borderRadius:20,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:10,cursor:"pointer",background:P.pinkSoft}}>
            <div style={{fontSize:34}}>📁</div>
            <div style={{fontWeight:700,color:P.pink}}>Click or drag & drop</div>
            <div style={{fontSize:11,color:P.muted}}>PNG, JPG supported</div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" style={{display:"none"}} onChange={e=>handleFile(e.target.files[0])}/>
        </div>
      )}

      {/* align + immersive layout */}
      {step!=="upload"&&(
        <div style={{display:"flex",flexDirection:mobile?"column":"row",height:mobile?"auto":"calc(100vh - 57px)",minHeight:mobile?"100dvh":"auto",position:"relative"}}>

          {/* canvas — hidden on mobile finetune (replaced by ftCanvas overlay) */}
          <div style={{
            flex: (mobile&&step==="align"&&alignStep==="finetune") ? "none" : 1,
            display: (mobile&&step==="align"&&alignStep==="finetune") ? "none" : "flex",
            overflow: "auto",
            padding: mobile ? 8 : 16,
            background: "#f7eef4",
            alignItems: "flex-start",
            justifyContent: "flex-start",
            minHeight: mobile ? "40vh" : "auto",
          }}>
            <canvas ref={canvasRef}
              style={{
                maxWidth:"100%", height:"auto", borderRadius:10,
                boxShadow:`0 4px 24px ${P.shadow}`, border:`2px solid ${P.border}`,
                display:"block", touchAction:"none",
                cursor:step==="align"?(dragMode==="moveCenter"||dragMode==="panFT"?"grabbing":"crosshair"):"crosshair"}}
              onMouseDown={onMD} onMouseMove={onMM} onMouseUp={onMU} onMouseLeave={onMU}
              onTouchStart={e=>{
                e.preventDefault();
                // ── finetune: handled by ftCanvas overlay (this canvas is hidden) ──
                if(step==="align"&&alignStep==="finetune") return;
                // ── align (roughBox/calibrate) ──
                if(step==="align"){ftPinch.current=null;onMD(e);return;}
                // ── immersive: pan/pinch ──
                if(e.touches.length>=2){
                  const t=e.touches;
                  const dist=Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
                  if(dist>30){
                    const r=canvasRef.current.getBoundingClientRect();
                    imPinch.current={dist,...imView.current,
                      midX:(t[0].clientX+t[1].clientX)/2-r.left,
                      midY:(t[0].clientY+t[1].clientY)/2-r.top};
                    imDrag.current=null;
                  }
                  return;
                }
                imPinch.current=null;
                const r2=canvasRef.current.getBoundingClientRect();
                imDrag.current={
                  startX:e.touches[0].clientX-r2.left,
                  startY:e.touches[0].clientY-r2.top,
                  snapView:{...imView.current},
                  moved:false,
                  clientX:e.touches[0].clientX,
                  clientY:e.touches[0].clientY,
                };
              }}
              onTouchMove={e=>{
                e.preventDefault();
                if(step==="align"){onMM(e);return;}
                if(!("immersive"===step))return;
                if(e.touches.length>=2&&imPinch.current){
                  const p=imPinch.current,t=e.touches;
                  const dist=Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
                  if(Math.abs(dist-p.dist)<2)return;
                  const ns=Math.max(0.3,Math.min(30,p.scale*(dist/p.dist)));
                  imView.current={scale:ns,panX:p.midX-(p.midX-p.panX)*(ns/p.scale),panY:p.midY-(p.midY-p.panY)*(ns/p.scale)};
                  return;
                }
                if(imDrag.current){
                  const r2=canvasRef.current.getBoundingClientRect();
                  const x=e.touches[0].clientX-r2.left, y=e.touches[0].clientY-r2.top;
                  const dx=x-imDrag.current.startX, dy=y-imDrag.current.startY;
                  if(Math.abs(dx)>4||Math.abs(dy)>4) imDrag.current.moved=true;
                  if(imDrag.current.moved){
                    imView.current={...imDrag.current.snapView,panX:imDrag.current.snapView.panX+dx,panY:imDrag.current.snapView.panY+dy};
                  }
                }
              }}
              onTouchEnd={e=>{
                e.preventDefault();
                if(step==="align"){ftPinch.current=null;onMU();return;}
                imPinch.current=null;
                const wasMoved=imDrag.current?.moved;
                imDrag.current=null;
                if(step==="immersive"&&!wasMoved&&e.changedTouches.length>0){
                  const t=e.changedTouches[0];
                  const{x,y}=toCanvas({clientX:t.clientX,clientY:t.clientY});
                  const found=findCell(x,y);
                  if(found!==null){
                    setCtxMenu({screenX:t.clientX,screenY:t.clientY,cellIdx:found});
                  } else {
                    setCtxMenu(null);
                  }
                }
              }}
              onContextMenu={onRightClick}/>
          </div>

          {/* right-click context menu */}
          {ctxMenu&&ctxGrp&&(()=>{
            const grpCellCount=cells.filter(c=>c.groupId===ctxGrp.id).length;
            const menuW=220, menuH=160;
            const left=Math.min(ctxMenu.screenX+6, window.innerWidth-menuW-10);
            const top=Math.min(ctxMenu.screenY+6,  window.innerHeight-menuH-10);
            return(
              <div style={{position:"fixed",left,top,background:"#fff",border:`1.5px solid ${P.border}`,borderRadius:10,
                boxShadow:`0 8px 28px rgba(0,0,0,0.18)`,zIndex:9999,minWidth:menuW,overflow:"hidden"}}
                onClick={e=>e.stopPropagation()}>
                <div style={{padding:"8px 12px",borderBottom:`1px solid ${P.border}`,display:"flex",alignItems:"center",gap:8}}>
                  {ctxGrp.thumb?<img src={ctxGrp.thumb} style={{width:40,height:40,borderRadius:6,objectFit:"cover",border:"1px solid rgba(0,0,0,0.08)"}}/>
                    :<div style={{width:40,height:40,borderRadius:6,background:ctxGrp.hex}}/>}
                  <span style={{fontSize:12,fontWeight:700}}>{grpCellCount} beads</span>
                </div>
                {[
                  {label:"🔍 Highlight this color",fn:()=>{setSelGroup(ctxGrp.id);setCtxMenu(null);}},
                  {label:"✅ Mark all as done",fn:()=>{setDone(d=>{const n=new Set(d);cells.filter(c=>c.groupId===ctxGrp.id).forEach(c=>n.add(c.row*G.cols+c.col));return n;});setCtxMenu(null);}},
                  {label:"↩ Mark all as undone",fn:()=>{setDone(d=>{const n=new Set(d);cells.filter(c=>c.groupId===ctxGrp.id).forEach(c=>n.delete(c.row*G.cols+c.col));return n;});setCtxMenu(null);}},
                ].map(({label,fn})=>(
                  <button key={label} onClick={fn} style={{display:"block",width:"100%",textAlign:"left",padding:"9px 14px",border:"none",background:"transparent",cursor:"pointer",fontSize:13,color:P.text,fontFamily:"inherit"}}>{label}</button>
                ))}
              </div>
            );
          })()}

          {/* sidebar — hidden on mobile (replaced by bottom sheet for immersive) */}
          <div style={{
            width: mobile ? (step==="immersive" ? 0 : "100%") : 284,
            background:"#fff",
            borderLeft: mobile ? "none" : `2px solid ${P.border}`,
            borderTop: mobile && step==="align" ? `2px solid ${P.border}` : "none",
            display: mobile&&step==="immersive" ? "none" : "flex",
            flexDirection:"column",flexShrink:0,overflow:"hidden",
            maxHeight: mobile ? "50vh" : "none",
            overflowY: mobile ? "auto" : "hidden",
          }}>

            {/* ── ALIGN SIDEBAR ── */}
            {step==="align"&&(
              <div style={{padding:14,display:"flex",flexDirection:"column",gap:14,overflowY:"auto",flex:1}}>

                {/* step indicators */}
                <div style={{display:"flex",gap:0,borderRadius:10,overflow:"hidden",border:`1.5px solid ${P.border}`}}>
                  {[{id:"roughBox",n:1,label:"Box"},{id:"calibrate",n:2,label:"Calibrate"},{id:"finetune",n:3,label:"Fine-tune"}].map(s=>(
                    <div key={s.id} style={{flex:1,padding:"6px 4px",textAlign:"center",background:alignStep===s.id?P.pink:"transparent",borderRight:`1px solid ${P.border}`}}>
                      <div style={{fontSize:11,fontWeight:700,color:alignStep===s.id?"#fff":P.muted}}>{s.n}. {s.label}</div>
                    </div>
                  ))}
                </div>

                {/* step 1 */}
                {alignStep==="roughBox"&&(
                  <div style={{display:"flex",flexDirection:"column",gap:10}}>
                    <div style={sh}>🔲 Step 1 — Outline the Design</div>
                    <p style={{fontSize:11,color:P.muted,margin:0,lineHeight:1.6}}>
                      Click and drag on the image to draw a box around your entire bead design area.
                      {box&&" Drag inside to move, handles to resize."}
                    </p>
                    {box&&(
                      <button onClick={()=>setAlignStep("calibrate")} style={pbtn}>Next: Calibrate cell size →</button>
                    )}
                    <button onClick={()=>{setStep("upload");setImgBmp(null);setBox(null);setCalBox(null);setAlignStep("roughBox");}} style={gbtn}>← New image</button>
                  </div>
                )}

                {/* step 2 */}
                {alignStep==="calibrate"&&(
                  <div style={{display:"flex",flexDirection:"column",gap:10}}>
                    <div style={sh}>🔬 Step 2 — Calibrate Cell Size</div>
                    <p style={{fontSize:11,color:P.muted,margin:0,lineHeight:1.6}}>
                      Draw a box around exactly <strong>2×2 cells</strong> anywhere in the design. The dashed line shows the midpoint. Align it to real cell boundaries.
                    </p>
                    {calBox&&(()=>{
                      const cw2=Math.abs(calBox.x2-calBox.x1)/2,ch2=Math.abs(calBox.y2-calBox.y1)/2;
                      const autoSz=Math.round((cw2+ch2)/2*10)/10;
                      return(
                        <div style={{display:"flex",flexDirection:"column",gap:8}}>
                          <div style={{background:P.mintLight,borderRadius:8,padding:"8px 12px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
                            <div style={{fontSize:12,color:"#2a8a6a",fontWeight:600}}>
                              Detected: <strong>{autoSz}px</strong>
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:6}}>
                              <span style={{fontSize:10,color:P.muted}}>Override:</span>
                              <input type="number"
                                value={calSzOverride??autoSz}
                                step={0.1} min={1} max={500}
                                onChange={e=>{const v=parseFloat(e.target.value);setCalSzOverride(!isNaN(v)&&Math.abs(v-autoSz)>0.05?parseFloat(v.toFixed(1)):null);}}
                                style={{width:62,textAlign:"center",fontSize:13,fontWeight:800,fontFamily:"monospace",
                                  border:`2px solid ${calSzOverride?P.pink:P.border}`,borderRadius:6,
                                  padding:"2px 4px",color:calSzOverride?P.pink:P.text,background:"#fff",outline:"none"}}/>
                              {calSzOverride&&<button onClick={()=>setCalSzOverride(null)}
                                style={{border:"none",background:"transparent",cursor:"pointer",fontSize:12,color:P.muted}}>↩</button>}
                            </div>
                          </div>
                          <div style={{fontSize:10,color:P.muted}}>
                            Final size: <strong style={{color:P.pink}}>{(calSzOverride??autoSz).toFixed(1)}px</strong>
                            {calSzOverride&&" (manual override)"}
                          </div>
                        </div>
                      );
                    })()}
                    <div style={{display:"flex",gap:8}}>
                      <button onClick={()=>{setAlignStep("roughBox");setCalBox(null);setCalSzOverride(null);}} style={{...gbtn,flex:1}}>← Back</button>
                      {calBox&&<button onClick={confirmCalibration} style={{...pbtn,flex:1}}>Confirm →</button>}
                    </div>
                  </div>
                )}

                {/* step 3 */}
                {alignStep==="finetune"&&G&&(
                  <div style={{display:"flex",flexDirection:"column",gap:12}}>
                    <div style={sh}>🎯 Step 3 — Fine-tune</div>
                    <div style={{background:P.pinkSoft,borderRadius:10,padding:"10px 12px",display:"flex",justifyContent:"space-around"}}>
                      {[["cols",G.cols,P.pink],["rows",G.rows,P.lav],["cells",G.cols*G.rows,P.mint]].map(([l,v,c])=>(
                        <div key={l} style={{textAlign:"center"}}>
                          <div style={{fontSize:20,fontWeight:800,color:c}}>{v}</div>
                          <div style={{fontSize:10,color:P.muted}}>{l}</div>
                        </div>
                      ))}
                    </div>

                    <div>
                      <div style={sh}>📐 Cell Size — center-anchored</div>
                      <p style={{fontSize:10,color:P.muted,margin:"3px 0 6px",lineHeight:1.5}}>The ✦ center stays fixed as size changes.</p>
                      <div style={{display:"flex",gap:8,alignItems:"flex-end"}}>
                        <div style={{flex:1}}>
                          <Ctrl label="Coarse (0.1px)" value={cellSz} onChange={v=>{setCellSz(Math.max(2,v));mirrorCache.current=null;}} min={2} max={2000} step={0.1}/>
                        </div>
                        <div style={{flex:1}}>
                          <Ctrl label="Fine (0.01px)" value={cellSz} onChange={v=>{setCellSz(Math.max(2,v));mirrorCache.current=null;}} min={2} max={2000} step={0.01}/>
                        </div>
                      </div>
                    </div>

                    <div>
                      <div style={sh}>📍 Center Point</div>
                      {!mobile&&<p style={{fontSize:10,color:P.muted,margin:"3px 0 8px",lineHeight:1.5}}>
                        Drag ✦ on canvas for rough position. Use D-pad for precision.
                      </p>}
                      {mobile&&<p style={{fontSize:10,color:P.muted,margin:"3px 0 6px",lineHeight:1.5}}>
                        Drag ✦ to move • Drag elsewhere to pan • Pinch to zoom
                      </p>}
                      {/* D-pad + step size side by side */}
                      <div style={{display:"flex",alignItems:"center",gap:14}}>
                        {/* D-pad cross */}
                        <div style={{display:"grid",gridTemplateColumns:"repeat(3,32px)",gridTemplateRows:"repeat(3,32px)",gap:3,flexShrink:0}}>
                          {[
                            {r:0,c:1,label:"↑",dx:0,dy:-1},
                            {r:1,c:0,label:"←",dx:-1,dy:0},
                            {r:1,c:2,label:"→",dx:1,dy:0},
                            {r:2,c:1,label:"↓",dx:0,dy:1},
                          ].map(({r,c,label,dx,dy})=>(
                            <button key={label}
                              onClick={()=>setCenter(cv=>({
                                x:Math.max(0,Math.min(dims.w,cv.x+dx*dpadStep*cellSz)),
                                y:Math.max(0,Math.min(dims.h,cv.y+dy*dpadStep*cellSz))
                              }))}
                              style={{gridRow:r+1,gridColumn:c+1,width:32,height:32,borderRadius:7,
                                border:`1.5px solid ${P.border}`,background:"#FFF6F9",cursor:"pointer",
                                fontSize:16,fontWeight:900,color:P.pink,display:"flex",
                                alignItems:"center",justifyContent:"center",padding:0}}>
                              {label}
                            </button>
                          ))}
                          {/* center dot */}
                          <div style={{gridRow:2,gridColumn:2,width:32,height:32,borderRadius:7,
                            background:P.pink,display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <div style={{width:10,height:10,borderRadius:"50%",background:"#fff"}}/>
                          </div>
                        </div>
                        {/* step size control */}
                        <div style={{display:"flex",flexDirection:"column",gap:4}}>
                          <span style={{fontSize:10,color:P.muted,textTransform:"uppercase",letterSpacing:"0.4px"}}>Step (cells)</span>
                          <div style={{display:"flex",alignItems:"center",gap:3}}>
                            <button onMouseDown={e=>{e.preventDefault();setDpadStep(s=>Math.max(0.1,parseFloat((s-0.1).toFixed(1))));}} style={bsm}>−</button>
                            <input type="number" value={dpadStep} step={0.1} min={0.1} max={100}
                              onChange={e=>{const v=parseFloat(e.target.value);if(!isNaN(v)&&v>0)setDpadStep(v);}}
                              style={{width:46,textAlign:"center",fontSize:12,fontWeight:700,fontFamily:"monospace",
                                border:`1.5px solid ${P.border}`,borderRadius:6,padding:"2px 4px",
                                color:P.text,background:"#fff",outline:"none"}}/>
                            <button onMouseDown={e=>{e.preventDefault();setDpadStep(s=>Math.min(100,parseFloat((s+0.1).toFixed(1))));}} style={bsm}>+</button>
                          </div>
                          <span style={{fontSize:9,color:P.muted}}>= {(dpadStep*cellSz).toFixed(1)}px</span>
                        </div>
                      </div>
                      {/* precise X/Y — same D-pad layout as main, step 0.1px */}
                      <div style={{display:"flex",alignItems:"center",gap:14,marginTop:12}}>
                        <div style={{display:"grid",gridTemplateColumns:"repeat(3,32px)",gridTemplateRows:"repeat(3,32px)",gap:3,flexShrink:0}}>
                          {[
                            {r:0,c:1,label:"↑",dx:0,dy:-0.1},
                            {r:1,c:0,label:"←",dx:-0.1,dy:0},
                            {r:1,c:2,label:"→",dx:0.1,dy:0},
                            {r:2,c:1,label:"↓",dx:0,dy:0.1},
                          ].map(({r,c,label,dx,dy})=>(
                            <button key={label}
                              onMouseDown={e=>{e.preventDefault();setCenter(cv=>({
                                x:parseFloat(Math.max(0,Math.min(dims.w,cv.x+dx)).toFixed(1)),
                                y:parseFloat(Math.max(0,Math.min(dims.h,cv.y+dy)).toFixed(1)),
                              }));}}
                              style={{gridRow:r+1,gridColumn:c+1,width:32,height:32,borderRadius:7,
                                border:`1.5px solid ${P.border}`,background:"#FFF6F9",cursor:"pointer",
                                fontSize:16,fontWeight:900,color:P.pink,display:"flex",
                                alignItems:"center",justifyContent:"center",padding:0}}>
                              {label}
                            </button>
                          ))}
                          <div style={{gridRow:2,gridColumn:2,width:32,height:32,borderRadius:7,
                            background:P.pink,display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <div style={{width:10,height:10,borderRadius:"50%",background:"#fff"}}/>
                          </div>
                        </div>
                        {/* X/Y readouts */}
                        <div style={{display:"flex",flexDirection:"column",gap:6,flex:1}}>
                          {[{label:"X",axis:"x",max:dims.w},{label:"Y",axis:"y",max:dims.h}].map(({label,axis,max})=>(
                            <div key={axis} style={{display:"flex",alignItems:"center",gap:5}}>
                              <span style={{fontSize:10,fontWeight:700,color:P.muted,width:12}}>{label}</span>
                              <input type="number" value={parseFloat(center[axis].toFixed(1))} step={0.1} min={0} max={max}
                                onChange={e=>{const v=parseFloat(e.target.value);if(!isNaN(v))setCenter(c=>({...c,[axis]:v}));}}
                                style={{flex:1,textAlign:"center",fontSize:11,fontWeight:800,fontFamily:"monospace",
                                  border:`1.5px solid ${P.border}`,borderRadius:6,padding:"3px 4px",
                                  color:P.text,background:"#fff",outline:"none"}}/>
                            </div>
                          ))}
                          <span style={{fontSize:9,color:P.muted}}>step: 0.1px</span>
                        </div>
                      </div>
                    </div>

                    <div style={{display:"flex",gap:8}}>
                      <button onClick={()=>setAlignStep("calibrate")} style={{...gbtn,flex:1}}>← Recalibrate</button>
                      <button onClick={analyze} style={{...pbtn,flex:1}}>✨ Start Beading →</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── IMMERSIVE SIDEBAR ── */}
            {step==="immersive"&&(
              <div style={{display:"flex",flexDirection:"column",height:"100%",overflow:"hidden"}}>

                {/* progress */}
                <div style={{padding:"12px 14px 10px",borderBottom:`1px solid ${P.border}`,flexShrink:0}}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
                    <div style={sh}>📊 Progress</div>
                    <span style={{fontSize:11,color:P.pink,fontWeight:700}}>{pct}%</span>
                  </div>
                  <div style={{height:6,borderRadius:99,background:P.pinkLight,overflow:"hidden",marginBottom:4}}>
                    <div style={{height:"100%",width:`${pct}%`,background:`linear-gradient(90deg,${P.pink},${P.lav})`,borderRadius:99,transition:"width 0.3s"}}/>
                  </div>
                  <div style={{fontSize:11,color:P.muted}}>{done.size} / {total} cells done</div>
                </div>

                {/* mirror */}
                <div style={{padding:"8px 14px",borderBottom:`1px solid ${P.border}`,display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
                  <span style={{fontSize:11,fontWeight:700,color:P.muted,textTransform:"uppercase",letterSpacing:"0.4px"}}>🔀 Mirror</span>
                  <button onClick={()=>{setMirror(m=>({...m,h:!m.h}));mirrorCache.current=null;}}
                    style={{...pill,background:mirror.h?P.pink:P.pinkSoft,color:mirror.h?"#fff":P.pink,fontSize:11}}>
                    {mirror.h?"↔ On":"↔ Off"}
                  </button>
                  <span style={{fontSize:10,color:P.muted,marginLeft:"auto"}}>image only</span>
                </div>

                {/* tabs */}
                <div style={{display:"flex",borderBottom:`2px solid ${P.border}`,flexShrink:0}}>
                  {[{id:"color",label:"🎨 Colors"},
                    {id:"grid", label:"🔵 Count Grid"}].map(t=>(
                    <button key={t.id} onClick={()=>setActiveTab(t.id)}
                      style={{flex:1,padding:"9px 4px",border:"none",borderBottom:activeTab===t.id?`3px solid ${P.pink}`:"3px solid transparent",
                        background:"transparent",cursor:"pointer",fontSize:12,fontWeight:activeTab===t.id?700:500,
                        color:activeTab===t.id?P.pink:P.muted,fontFamily:"inherit",marginBottom:-2}}>
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* tab: colors */}
                {activeTab==="color"&&(
                  <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
                    <div style={{padding:"8px 14px 4px",flexShrink:0}}>
                      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
                        <div style={{fontSize:10,color:P.muted}}>{groups.length} groups</div>
                        <div style={{display:"flex",gap:3,background:P.bg,borderRadius:8,padding:2,border:`1px solid ${P.border}`}}>
                          {[{id:"color",label:"🎨 Color"},{id:"count",label:"🔢 Count"}].map(o=>(
                            <button key={o.id} onClick={()=>setSortMode(o.id)}
                              style={{padding:"3px 8px",borderRadius:6,border:"none",cursor:"pointer",fontSize:10,fontWeight:700,
                                background:sortMode===o.id?P.pink:"transparent",color:sortMode===o.id?"#fff":P.muted,fontFamily:"inherit"}}>
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div style={{fontSize:10,color:P.muted}}>click to highlight · right-click cell for options</div>
                      {selGroup!==null&&(()=>{
                        const sg=groups.find(g=>g.id===selGroup);
                        if(!sg)return null;
                        const sgCells=cells.filter(c=>c.groupId===selGroup);
                        const sgDone=sgCells.filter(c=>done.has(c.row*G.cols+c.col)).length;
                        return(
                          <div style={{marginTop:6,padding:"6px 10px",background:P.pinkSoft,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"space-between",gap:6}}>
                            <span style={{fontSize:11,color:P.pink,fontWeight:600}}>★ {sgCells.length} beads · {sgDone} done</span>
                            <div style={{display:"flex",gap:5}}>
                              <button onClick={()=>setDone(d=>{const n=new Set(d);sgCells.forEach(c=>n.add(c.row*G.cols+c.col));return n;})}
                                style={{padding:"2px 8px",borderRadius:6,border:"none",background:"#2a8a2a",color:"#fff",fontSize:11,fontWeight:700,cursor:"pointer"}}>✅ Done</button>
                              <button onClick={()=>setDone(d=>{const n=new Set(d);sgCells.forEach(c=>n.delete(c.row*G.cols+c.col));return n;})}
                                style={{padding:"2px 8px",borderRadius:6,border:"none",background:P.border,color:P.muted,fontSize:11,fontWeight:700,cursor:"pointer"}}>↩ Undo</button>
                            </div>
                          </div>
                        );
                      })()}
                      {mergeSet.size>0&&(
                        <div style={{marginTop:6,padding:"6px 10px",background:"#FFF3CC",borderRadius:8,display:"flex",alignItems:"center",justifyContent:"space-between",gap:6}}>
                          <span style={{fontSize:11,color:"#7a5800",fontWeight:600}}>{mergeSet.size} selected</span>
                          <div style={{display:"flex",gap:5}}>
                            <button onClick={mergeSelected}
                              style={{padding:"3px 10px",borderRadius:6,border:"none",background:"#e08a00",color:"#fff",fontSize:11,fontWeight:700,cursor:"pointer"}}>
                              ⊕ Merge
                            </button>
                            <button onClick={()=>setMergeSet(new Set())}
                              style={{padding:"3px 8px",borderRadius:6,border:"none",background:"transparent",color:"#7a5800",fontSize:13,cursor:"pointer"}}>✕</button>
                          </div>
                        </div>
                      )}
                    </div>
                    <div style={{flex:1,overflowY:"auto",padding:"4px 10px 10px"}}>
                      <button onClick={()=>{setSelGroup(null);setMergeSet(new Set());}}
                        style={{...grow,background:selGroup===null&&mergeSet.size===0?P.pinkSoft:"transparent",border:`1.5px solid ${selGroup===null&&mergeSet.size===0?P.pink:"transparent"}`}}>
                        <div style={{width:40,height:40,borderRadius:6,background:"linear-gradient(135deg,#eee,#ccc)",border:"1px solid #ddd",flexShrink:0}}/>
                        <span style={{fontSize:12,flex:1}}>All cells</span>
                        <span style={{fontSize:10,color:P.muted}}>{total}</span>
                      </button>
                      {sorted.map(grp=>{
                        const grpCells=cells.filter(c=>c.groupId===grp.id);
                        const doneN=grpCells.filter(c=>done.has(c.row*G.cols+c.col)).length;
                        const isSel=selGroup===grp.id;
                        const inMerge=mergeSet.has(grp.id);
                        return(
                          <div key={grp.id} style={{marginBottom:3,display:"flex",alignItems:"center",gap:4}}>
                            {/* merge checkbox */}
                            <button
                              title={inMerge?"Remove from merge":"Add to merge"}
                              onClick={()=>setMergeSet(s=>{const n=new Set(s);inMerge?n.delete(grp.id):n.add(grp.id);return n;})}
                              style={{width:22,height:22,borderRadius:5,border:`1.5px solid ${inMerge?"#e08a00":P.border}`,
                                background:inMerge?"#FFF3CC":"#FFF6F9",cursor:"pointer",fontSize:13,
                                display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,padding:0}}>
                              {inMerge?"✓":"+"}
                            </button>
                            <button
                              onClick={()=>{setSelGroup(isSel?null:grp.id);}}
                              style={{...grow,flex:1,
                                background:isSel?P.pinkSoft:"transparent",
                                border:`1.5px solid ${isSel?P.pink:inMerge?"#e08a00":"transparent"}`,
                                cursor:"pointer"}}>
                              {grp.thumb
                                ?<img src={grp.thumb} style={{width:40,height:40,borderRadius:6,objectFit:"cover",border:"1px solid rgba(0,0,0,0.08)",flexShrink:0}}/>
                                :<div style={{width:40,height:40,borderRadius:6,background:grp.hex,border:"1px solid rgba(0,0,0,0.1)",flexShrink:0}}/>}
                              <div style={{flex:1,textAlign:"left"}}>
                                <div style={{fontSize:12,fontWeight:600}}>{grpCells.length} beads</div>
                                <div style={{fontSize:10,color:P.muted}}>{doneN} done{grp.subIds?.length>1?" · merged":""}</div>
                              </div>
                              {doneN===grpCells.length&&grpCells.length>0&&<span style={{fontSize:12}}>✅</span>}
                            </button>
                            <div style={{display:"flex",gap:3,flexShrink:0}}>
                              {/* quick done/undone */}
                              {doneN===grpCells.length&&grpCells.length>0
                                ?<button title="Mark all undone" onClick={()=>setDone(d=>{const n=new Set(d);grpCells.forEach(c=>n.delete(c.row*G.cols+c.col));return n;})}
                                  style={{...icsm,background:"#e8ffe8",color:"#2a8a2a",border:"1.5px solid #b3e6b3",fontSize:11}}>↩</button>
                                :<button title="Mark all done" onClick={()=>setDone(d=>{const n=new Set(d);grpCells.forEach(c=>n.add(c.row*G.cols+c.col));return n;})}
                                  style={{...icsm,background:"#e8ffe8",color:"#2a8a2a",border:"1.5px solid #b3e6b3",fontSize:11}}>✅</button>
                              }
                              {grp.subIds?.length>1&&<button title="Split" onClick={()=>splitGroup(grp.id)} style={icsm}>⊘</button>}
                              <button title="Delete" onClick={()=>deleteGroup(grp.id)} style={{...icsm,color:"#e55"}}>✕</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* tab: counting grid */}
                {activeTab==="grid"&&(
                  <div style={{flex:1,overflowY:"auto",padding:14,display:"flex",flexDirection:"column",gap:14}}>
                    <div>
                      <div style={{...sh,marginBottom:6}}>🔵 Counting Grid</div>
                      <p style={{fontSize:11,color:P.muted,margin:0,lineHeight:1.5}}>
                        Major lines (solid) every 10 or 8 boxes. Minor lines (dotted) at half interval (5 or 4).
                      </p>
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <span style={{fontSize:12,fontWeight:600}}>Show grid</span>
                      <button onClick={()=>setCG({show:!cg.show})}
                        style={{...pill,background:cg.show?P.blue:P.blueLight,color:cg.show?"#fff":P.blue,fontSize:12}}>
                        {cg.show?"On":"Off"}
                      </button>
                    </div>
                    {cg.show&&(<>
                      <div>
                        <div style={sh}>Major interval</div>
                        <div style={{display:"flex",gap:8,marginTop:6}}>
                          {[10,8].map(n=>(
                            <button key={n} onClick={()=>setCG({base:n})}
                              style={{flex:1,padding:"8px 0",borderRadius:8,border:`2px solid ${cg.base===n?P.blue:P.border}`,
                                background:cg.base===n?P.blueLight:"transparent",cursor:"pointer",
                                fontWeight:700,fontSize:13,color:cg.base===n?P.blue:P.muted,fontFamily:"inherit"}}>
                              {n} boxes
                              <div style={{fontSize:9,fontWeight:400,color:P.muted,marginTop:1}}>minor: {n/2}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div style={sh}>Line color</div>
                        <div style={{display:"flex",alignItems:"center",gap:8,marginTop:6}}>
                          <input type="color" value={cg.color} onChange={e=>setCG({color:e.target.value})}
                            style={{width:36,height:28,borderRadius:6,border:`1.5px solid ${P.border}`,cursor:"pointer",padding:2,background:"#fff"}}/>
                          <span style={{fontSize:11,fontFamily:"monospace",color:P.muted}}>{cg.color}</span>
                        </div>
                      </div>
                      <div>
                        <div style={sh}>Line weight</div>
                        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:6}}>
                          <Ctrl label="Major (solid)" value={cg.majorWeight} onChange={v=>setCG({majorWeight:Math.max(0.5,v)})} min={0.5} max={20} step={0.5}/>
                          <Ctrl label="Minor (dotted)" value={cg.minorWeight} onChange={v=>setCG({minorWeight:Math.max(0.5,v)})} min={0.5} max={20} step={0.5}/>
                        </div>
                      </div>
                      <div>
                        <div style={sh}>Move grid (whole boxes)</div>
                        <div style={{display:"flex",alignItems:"flex-start",gap:14,marginTop:8}}>
                          {/* D-pad */}
                          <div style={{display:"grid",gridTemplateColumns:"repeat(3,36px)",gridTemplateRows:"repeat(3,36px)",gap:3,flexShrink:0}}>
                            {[
                              {r:0,c:1,l:"↑",dc:0,dr:-1},
                              {r:1,c:0,l:"←",dc:-1,dr:0},
                              {r:1,c:2,l:"→",dc:1,dr:0},
                              {r:2,c:1,l:"↓",dc:0,dr:1},
                            ].map(({r,c,l,dc,dr})=>(
                              <button key={l} onClick={()=>setCG({offsetCols:cg.offsetCols+dc,offsetRows:cg.offsetRows+dr})}
                                style={{gridRow:r+1,gridColumn:c+1,width:36,height:36,borderRadius:7,
                                  border:`1.5px solid ${P.blue}22`,background:P.blueLight,cursor:"pointer",
                                  fontSize:16,fontWeight:900,color:P.blue,display:"flex",
                                  alignItems:"center",justifyContent:"center",padding:0}}>
                                {l}
                              </button>
                            ))}
                            <button onClick={()=>setCG({offsetCols:0,offsetRows:0})}
                              style={{gridRow:2,gridColumn:2,width:36,height:36,borderRadius:7,
                                background:P.blue,border:"none",cursor:"pointer",
                                display:"flex",alignItems:"center",justifyContent:"center"}}>
                              <div style={{width:10,height:10,borderRadius:"50%",background:"#fff"}}/>
                            </button>
                          </div>
                          {/* numeric inputs */}
                          <div style={{display:"flex",flexDirection:"column",gap:6,flex:1}}>
                            {[{label:"Col offset",key:"offsetCols"},{label:"Row offset",key:"offsetRows"}].map(({label,key})=>(
                              <div key={key} style={{display:"flex",alignItems:"center",gap:5}}>
                                <span style={{fontSize:10,color:P.muted,width:64,flexShrink:0}}>{label}</span>
                                <input type="number" value={cg[key]} step={1} min={-500} max={500}
                                  onChange={e=>{const v=parseInt(e.target.value);if(!isNaN(v))setCG({[key]:v});}}
                                  style={{flex:1,textAlign:"center",fontSize:12,fontWeight:700,fontFamily:"monospace",
                                    border:`1.5px solid ${P.border}`,borderRadius:6,padding:"3px 4px",
                                    color:P.text,background:"#fff",outline:"none"}}/>
                              </div>
                            ))}
                            <span style={{fontSize:9,color:P.muted}}>center dot resets to 0,0</span>
                          </div>
                        </div>
                      </div>
                      <button onClick={()=>setCG({base:10,offsetCols:0,offsetRows:0,majorWeight:1.5,minorWeight:0.8,color:'#2828d0'})} style={gbtn}>Reset all</button>
                    </>)}
                  </div>
                )}

                {/* ── always-visible bottom bar ── */}
                <div style={{padding:"8px 10px",borderTop:`1px solid ${P.border}`,display:"flex",flexDirection:"column",gap:6,flexShrink:0}}>
                  <button onClick={()=>setDlOpen(true)}
                    style={{...pbtn,fontSize:12,padding:"8px 12px",display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                    ⬇ Download Design
                  </button>
                  <div style={{display:"flex",gap:7}}>
                    <button onClick={()=>setDone(new Set())} style={{...gbtn,flex:1,fontSize:11}}>↩ Reset</button>
                    <button onClick={()=>{setStep("align");setCells([]);setGroups([]);}} style={{...gbtn,flex:1,fontSize:11}}>← Realign</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* ── Mobile FAB + Bottom Sheet (immersive) ── */}
      {mobile&&step==="immersive"&&(
        <>
          {/* FAB */}
          <button onClick={()=>setSheetOpen(v=>!v)}
            style={{position:"fixed",bottom:sheetOpen?0:20,right:20,zIndex:1000,
              width:56,height:56,borderRadius:28,
              background:`linear-gradient(135deg,${P.pink},${P.lav})`,
              border:"none",color:"#fff",fontSize:24,cursor:"pointer",
              boxShadow:"0 4px 16px rgba(255,107,157,0.5)",
              display:"flex",alignItems:"center",justifyContent:"center",
              transition:"bottom 0.3s"}}>
            {sheetOpen?"✕":"🎨"}
          </button>

          {/* Bottom sheet */}
          <div style={{position:"fixed",bottom:0,left:0,right:0,zIndex:999,
            background:"#fff",borderRadius:"20px 20px 0 0",
            boxShadow:"0 -4px 24px rgba(0,0,0,0.15)",
            transform:sheetOpen?"translateY(0)":"translateY(100%)",
            transition:"transform 0.32s cubic-bezier(0.32,0.72,0,1)",
            maxHeight:"75vh",display:"flex",flexDirection:"column"}}>
            {/* drag handle */}
            <div style={{padding:"12px 0 4px",display:"flex",justifyContent:"center",flexShrink:0}}
              onClick={()=>setSheetOpen(false)}>
              <div style={{width:40,height:4,borderRadius:2,background:P.border}}/>
            </div>
            {/* tabs */}
            <div style={{display:"flex",borderBottom:`2px solid ${P.border}`,flexShrink:0}}>
              {[{id:"color",label:"🎨 Colors"},{id:"grid",label:"🔵 Count Grid"}].map(t=>(
                <button key={t.id} onClick={()=>setActiveTab(t.id)}
                  style={{flex:1,padding:"10px 4px",border:"none",
                    borderBottom:activeTab===t.id?`3px solid ${P.pink}`:"3px solid transparent",
                    background:"transparent",cursor:"pointer",fontSize:13,
                    fontWeight:activeTab===t.id?700:500,
                    color:activeTab===t.id?P.pink:P.muted,fontFamily:"inherit",marginBottom:-2}}>
                  {t.label}
                </button>
              ))}
            </div>
            {/* progress bar */}
            <div style={{padding:"8px 16px 4px",flexShrink:0}}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}>
                <span style={{fontSize:11,color:P.muted}}>{done.size} / {total} cells</span>
                <span style={{fontSize:11,color:P.pink,fontWeight:700}}>{pct}%</span>
              </div>
              <div style={{height:5,borderRadius:99,background:P.pinkLight,overflow:"hidden"}}>
                <div style={{height:"100%",width:`${pct}%`,background:`linear-gradient(90deg,${P.pink},${P.lav})`,borderRadius:99,transition:"width 0.3s"}}/>
              </div>
            </div>
            {/* mirror toggle */}
            <div style={{padding:"6px 16px",borderBottom:`1px solid ${P.border}`,display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
              <span style={{fontSize:11,fontWeight:700,color:P.muted}}>🔀 Mirror</span>
              <button onClick={()=>{setMirror(m=>({...m,h:!m.h}));mirrorCache.current=null;}}
                style={{...pill,background:mirror.h?P.pink:P.pinkSoft,color:mirror.h?"#fff":P.pink,fontSize:11}}>
                {mirror.h?"↔ On":"↔ Off"}
              </button>
            </div>
            {/* merge banner */}
            {mergeSet.size>0&&(
              <div style={{margin:"6px 12px 0",padding:"6px 10px",background:"#FFF3CC",borderRadius:8,display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
                <span style={{fontSize:11,color:"#7a5800",fontWeight:600}}>{mergeSet.size} selected</span>
                <div style={{display:"flex",gap:5}}>
                  <button onClick={mergeSelected} style={{padding:"3px 10px",borderRadius:6,border:"none",background:"#e08a00",color:"#fff",fontSize:11,fontWeight:700,cursor:"pointer"}}>⊕ Merge</button>
                  <button onClick={()=>setMergeSet(new Set())} style={{border:"none",background:"transparent",cursor:"pointer",fontSize:13,color:"#7a5800"}}>✕</button>
                </div>
              </div>
            )}
            {/* highlight banner */}
            {selGroup!==null&&(()=>{
              const sg=groups.find(g=>g.id===selGroup);
              if(!sg)return null;
              const sgCells=cells.filter(c=>c.groupId===selGroup);
              const sgDone=sgCells.filter(c=>done.has(c.row*G.cols+c.col)).length;
              return(
                <div style={{margin:"6px 12px 0",padding:"6px 10px",background:P.pinkSoft,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
                  <span style={{fontSize:11,color:P.pink,fontWeight:600}}>★ {sgCells.length} · {sgDone} done</span>
                  <div style={{display:"flex",gap:5}}>
                    <button onClick={()=>setDone(d=>{const n=new Set(d);sgCells.forEach(c=>n.add(c.row*G.cols+c.col));return n;})}
                      style={{padding:"2px 8px",borderRadius:6,border:"none",background:"#2a8a2a",color:"#fff",fontSize:11,fontWeight:700,cursor:"pointer"}}>✅</button>
                    <button onClick={()=>setDone(d=>{const n=new Set(d);sgCells.forEach(c=>n.delete(c.row*G.cols+c.col));return n;})}
                      style={{padding:"2px 8px",borderRadius:6,border:"none",background:P.border,color:P.muted,fontSize:11,fontWeight:700,cursor:"pointer"}}>↩</button>
                  </div>
                </div>
              );
            })()}
            {/* tab content */}
            <div style={{flex:1,overflowY:"auto",padding:"4px 12px 8px"}}>
              {activeTab==="color"&&sorted.map(grp=>{
                const grpCells=cells.filter(c=>c.groupId===grp.id);
                const doneN=grpCells.filter(c=>done.has(c.row*G.cols+c.col)).length;
                const isSel=selGroup===grp.id;
                const inMerge=mergeSet.has(grp.id);
                return(
                  <div key={grp.id} style={{marginBottom:4,display:"flex",alignItems:"center",gap:6}}>
                    <button
                      onClick={()=>setMergeSet(s=>{const n=new Set(s);inMerge?n.delete(grp.id):n.add(grp.id);return n;})}
                      style={{width:28,height:28,borderRadius:6,border:`1.5px solid ${inMerge?"#e08a00":P.border}`,
                        background:inMerge?"#FFF3CC":"#FFF6F9",cursor:"pointer",fontSize:14,
                        display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,padding:0}}>
                      {inMerge?"✓":"+"}
                    </button>
                    <button onClick={()=>setSelGroup(isSel?null:grp.id)}
                      style={{...grow,flex:1,minHeight:48,
                        background:isSel?P.pinkSoft:"transparent",
                        border:`1.5px solid ${isSel?P.pink:inMerge?"#e08a00":"transparent"}`}}>
                      {grp.thumb
                        ?<img src={grp.thumb} style={{width:44,height:44,borderRadius:6,objectFit:"cover",border:"1px solid rgba(0,0,0,0.08)",flexShrink:0}}/>
                        :<div style={{width:44,height:44,borderRadius:6,background:grp.hex,border:"1px solid rgba(0,0,0,0.1)",flexShrink:0}}/>}
                      <div style={{flex:1,textAlign:"left"}}>
                        <div style={{fontSize:13,fontWeight:600}}>{grpCells.length} beads</div>
                        <div style={{fontSize:11,color:P.muted}}>{doneN} done</div>
                      </div>
                      {doneN===grpCells.length&&grpCells.length>0&&<span style={{fontSize:14}}>✅</span>}
                    </button>
                    <div style={{display:"flex",gap:3,flexShrink:0}}>
                      {doneN===grpCells.length&&grpCells.length>0
                        ?<button onClick={()=>setDone(d=>{const n=new Set(d);grpCells.forEach(c=>n.delete(c.row*G.cols+c.col));return n;})}
                          style={{...icsm,width:28,height:28,background:"#e8ffe8",color:"#2a8a2a",border:"1.5px solid #b3e6b3",fontSize:13}}>↩</button>
                        :<button onClick={()=>setDone(d=>{const n=new Set(d);grpCells.forEach(c=>n.add(c.row*G.cols+c.col));return n;})}
                          style={{...icsm,width:28,height:28,background:"#e8ffe8",color:"#2a8a2a",border:"1.5px solid #b3e6b3",fontSize:13}}>✅</button>}
                      <button onClick={()=>deleteGroup(grp.id)} style={{...icsm,width:28,height:28,color:"#e55"}}>✕</button>
                    </div>
                  </div>
                );
              })}
              {activeTab==="grid"&&(
                <div style={{paddingTop:8,display:"flex",flexDirection:"column",gap:14}}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <span style={{fontSize:13,fontWeight:600}}>Show grid</span>
                    <button onClick={()=>setCG({show:!cg.show})}
                      style={{...pill,background:cg.show?P.blue:P.blueLight,color:cg.show?"#fff":P.blue}}>
                      {cg.show?"On":"Off"}
                    </button>
                  </div>
                  {cg.show&&(<>
                    <div>
                      <div style={sh}>Major interval</div>
                      <div style={{display:"flex",gap:8,marginTop:6}}>
                        {[10,8].map(n=>(
                          <button key={n} onClick={()=>setCG({base:n})}
                            style={{flex:1,padding:"10px 0",borderRadius:8,border:`2px solid ${cg.base===n?P.blue:P.border}`,
                              background:cg.base===n?P.blueLight:"transparent",cursor:"pointer",
                              fontWeight:700,fontSize:14,color:cg.base===n?P.blue:P.muted,fontFamily:"inherit"}}>
                            {n} boxes
                            <div style={{fontSize:10,fontWeight:400,color:P.muted}}>minor: {n/2}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div style={sh}>Line color</div>
                      <div style={{display:"flex",alignItems:"center",gap:8,marginTop:6}}>
                        <input type="color" value={cg.color} onChange={e=>setCG({color:e.target.value})}
                          style={{width:44,height:36,borderRadius:6,border:`1.5px solid ${P.border}`,cursor:"pointer",padding:2}}/>
                        <span style={{fontSize:12,fontFamily:"monospace",color:P.muted}}>{cg.color}</span>
                      </div>
                    </div>
                    <div>
                      <div style={sh}>Line weight</div>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:6}}>
                        <Ctrl label="Major (solid)" value={cg.majorWeight} onChange={v=>setCG({majorWeight:Math.max(0.5,v)})} min={0.5} max={20} step={0.5}/>
                        <Ctrl label="Minor (dotted)" value={cg.minorWeight} onChange={v=>setCG({minorWeight:Math.max(0.5,v)})} min={0.5} max={20} step={0.5}/>
                      </div>
                    </div>
                    <div>
                      <div style={sh}>Move grid (whole boxes)</div>
                      <div style={{display:"flex",alignItems:"flex-start",gap:14,marginTop:8}}>
                        <div style={{display:"grid",gridTemplateColumns:"repeat(3,40px)",gridTemplateRows:"repeat(3,40px)",gap:4,flexShrink:0}}>
                          {[
                            {r:0,c:1,l:"↑",dc:0,dr:-1},
                            {r:1,c:0,l:"←",dc:-1,dr:0},
                            {r:1,c:2,l:"→",dc:1,dr:0},
                            {r:2,c:1,l:"↓",dc:0,dr:1},
                          ].map(({r,c,l,dc,dr})=>(
                            <button key={l} onClick={()=>setCG({offsetCols:cg.offsetCols+dc,offsetRows:cg.offsetRows+dr})}
                              style={{gridRow:r+1,gridColumn:c+1,width:40,height:40,borderRadius:8,
                                border:`1.5px solid ${P.blue}22`,background:P.blueLight,cursor:"pointer",
                                fontSize:18,fontWeight:900,color:P.blue,display:"flex",
                                alignItems:"center",justifyContent:"center",padding:0}}>
                              {l}
                            </button>
                          ))}
                          <button onClick={()=>setCG({offsetCols:0,offsetRows:0})}
                            style={{gridRow:2,gridColumn:2,width:40,height:40,borderRadius:8,
                              background:P.blue,border:"none",cursor:"pointer",
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <div style={{width:12,height:12,borderRadius:"50%",background:"#fff"}}/>
                          </button>
                        </div>
                        <div style={{display:"flex",flexDirection:"column",gap:6,flex:1}}>
                          {[{label:"Col",key:"offsetCols"},{label:"Row",key:"offsetRows"}].map(({label,key})=>(
                            <div key={key} style={{display:"flex",alignItems:"center",gap:6}}>
                              <span style={{fontSize:11,color:P.muted,width:28}}>{label}</span>
                              <input type="number" value={cg[key]} step={1} min={-500} max={500}
                                onChange={e=>{const v=parseInt(e.target.value);if(!isNaN(v))setCG({[key]:v});}}
                                style={{flex:1,textAlign:"center",fontSize:13,fontWeight:700,fontFamily:"monospace",
                                  border:`1.5px solid ${P.border}`,borderRadius:6,padding:"4px",
                                  color:P.text,background:"#fff",outline:"none"}}/>
                            </div>
                          ))}
                          <button onClick={()=>setCG({base:10,offsetCols:0,offsetRows:0,majorWeight:1.5,minorWeight:0.8,color:'#2828d0'})}
                            style={{...gbtn,fontSize:11,padding:"6px 10px"}}>Reset all</button>
                        </div>
                      </div>
                    </div>
                  </>)}
                </div>
              )}
            </div>
            {/* sheet bottom bar */}
            <div style={{padding:"8px 12px",borderTop:`1px solid ${P.border}`,display:"flex",flexDirection:"column",gap:6,flexShrink:0}}>
              <button onClick={()=>setDlOpen(true)}
                style={{...pbtn,fontSize:13,padding:"10px 12px",display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                ⬇ Download Design
              </button>
              <div style={{display:"flex",gap:7}}>
                <button onClick={()=>setDone(new Set())} style={{...gbtn,flex:1,fontSize:12}}>↩ Reset</button>
                <button onClick={()=>{setStep("align");setCells([]);setGroups([]);setSheetOpen(false);}} style={{...gbtn,flex:1,fontSize:12}}>← Realign</button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Mobile Finetune Canvas overlay — always mounted ── */}
      <div style={{
        position:"fixed",inset:0,zIndex:1500,
        background:P.bg,
        display:"flex",flexDirection:"column",
        visibility:ftVisible?"visible":"hidden",
        pointerEvents:ftVisible?"auto":"none",
      }}>
        {/* header */}
        <div style={{padding:"8px 14px",background:"#fff",borderBottom:`1px solid ${P.border}`,
          display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
          <div style={{fontSize:13,fontWeight:700,color:P.text}}>🎯 Fine-tune Grid</div>
          <div style={{fontSize:11,color:P.muted}}>Drag ✦ · Pinch to zoom · Drag to pan</div>
        </div>
        {/* canvas viewport — fixed height, clips image */}
        <div style={{flex:"0 0 260px",overflow:"hidden",position:"relative",background:"#f7eef4"}}>
          <canvas ref={ftCanvasRef}
            style={{display:"block",touchAction:"none",width:"100%",height:"260px"}}/>
        </div>
        {/* controls — compact for mobile */}
        <div style={{flex:1,overflowY:"auto",padding:"12px 14px",display:"flex",flexDirection:"column",gap:10}}>
          {G&&(
            <div style={{background:P.pinkSoft,borderRadius:10,padding:"8px 12px",display:"flex",justifyContent:"space-around"}}>
              {[["cols",G.cols,P.pink],["rows",G.rows,P.lav],["cells",G.cols*G.rows,P.mint]].map(([l,v,c])=>(
                <div key={l} style={{textAlign:"center"}}>
                  <div style={{fontSize:18,fontWeight:800,color:c}}>{v}</div>
                  <div style={{fontSize:10,color:P.muted}}>{l}</div>
                </div>
              ))}
            </div>
          )}
          <div>
            <div style={sh}>📐 Cell Size</div>
            <div style={{display:"flex",gap:8,marginTop:6}}>
              <div style={{flex:1}}><Ctrl label="Coarse (0.1)" value={cellSz} onChange={v=>{setCellSz(Math.max(2,v));mirrorCache.current=null;}} min={2} max={2000} step={0.1}/></div>
              <div style={{flex:1}}><Ctrl label="Fine (0.01)" value={cellSz} onChange={v=>{setCellSz(Math.max(2,v));mirrorCache.current=null;}} min={2} max={2000} step={0.01}/></div>
            </div>
          </div>
          <div>
            <div style={sh}>📍 Move Center (D-pad)</div>
            <div style={{display:"flex",alignItems:"center",gap:14,marginTop:6}}>
              <div style={{display:"grid",gridTemplateColumns:"repeat(3,40px)",gridTemplateRows:"repeat(3,40px)",gap:4,flexShrink:0}}>
                {[{r:0,c:1,l:"↑",dx:0,dy:-1},{r:1,c:0,l:"←",dx:-1,dy:0},{r:1,c:2,l:"→",dx:1,dy:0},{r:2,c:1,l:"↓",dx:0,dy:1}]
                  .map(({r,c,l,dx,dy})=>(
                    <button key={l} onClick={()=>setCenter(cv=>({
                        x:Math.max(0,Math.min(dims.w,cv.x+dx*dpadStep*cellSz)),
                        y:Math.max(0,Math.min(dims.h,cv.y+dy*dpadStep*cellSz))
                      }))}
                      style={{gridRow:r+1,gridColumn:c+1,width:40,height:40,borderRadius:8,
                        border:`1.5px solid ${P.border}`,background:"#FFF6F9",cursor:"pointer",
                        fontSize:20,fontWeight:900,color:P.pink,display:"flex",
                        alignItems:"center",justifyContent:"center",padding:0}}>
                      {l}
                    </button>
                  ))}
                <div style={{gridRow:2,gridColumn:2,width:40,height:40,borderRadius:8,
                  background:P.pink,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <div style={{width:12,height:12,borderRadius:"50%",background:"#fff"}}/>
                </div>
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:4}}>
                <span style={{fontSize:10,color:P.muted,textTransform:"uppercase"}}>Step (cells)</span>
                <div style={{display:"flex",alignItems:"center",gap:3}}>
                  <button onMouseDown={e=>{e.preventDefault();setDpadStep(s=>Math.max(0.1,parseFloat((s-0.1).toFixed(1))));}} style={bsm}>−</button>
                  <input type="number" value={dpadStep} step={0.1} min={0.1} max={100}
                    onChange={e=>{const v=parseFloat(e.target.value);if(!isNaN(v)&&v>0)setDpadStep(v);}}
                    style={{width:46,textAlign:"center",fontSize:12,fontWeight:700,fontFamily:"monospace",
                      border:`1.5px solid ${P.border}`,borderRadius:6,padding:"2px 4px",color:P.text,background:"#fff",outline:"none"}}/>
                  <button onMouseDown={e=>{e.preventDefault();setDpadStep(s=>Math.min(100,parseFloat((s+0.1).toFixed(1))));}} style={bsm}>+</button>
                </div>
                <span style={{fontSize:9,color:P.muted}}>= {(dpadStep*cellSz).toFixed(1)}px</span>
              </div>
            </div>
          </div>
          {/* precise X/Y — 0.1px D-pad */}
          <div>
            <div style={sh}>🔬 Precise Position (0.1px)</div>
            <div style={{display:"flex",alignItems:"center",gap:14,marginTop:6}}>
              <div style={{display:"grid",gridTemplateColumns:"repeat(3,40px)",gridTemplateRows:"repeat(3,40px)",gap:4,flexShrink:0}}>
                {[{r:0,c:1,l:"↑",dx:0,dy:-0.1},{r:1,c:0,l:"←",dx:-0.1,dy:0},{r:1,c:2,l:"→",dx:0.1,dy:0},{r:2,c:1,l:"↓",dx:0,dy:0.1}]
                  .map(({r,c,l,dx,dy})=>(
                    <button key={l+"p"}
                      onMouseDown={e=>{e.preventDefault();setCenter(cv=>({
                        x:parseFloat(Math.max(0,Math.min(dims.w,cv.x+dx)).toFixed(1)),
                        y:parseFloat(Math.max(0,Math.min(dims.h,cv.y+dy)).toFixed(1)),
                      }));}}
                      style={{gridRow:r+1,gridColumn:c+1,width:40,height:40,borderRadius:8,
                        border:`1.5px solid ${P.lav}`,background:"#f0e8ff",cursor:"pointer",
                        fontSize:20,fontWeight:900,color:P.lav,display:"flex",
                        alignItems:"center",justifyContent:"center",padding:0}}>
                      {l}
                    </button>
                  ))}
                <div style={{gridRow:2,gridColumn:2,width:40,height:40,borderRadius:8,
                  background:P.lav,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <div style={{width:12,height:12,borderRadius:"50%",background:"#fff"}}/>
                </div>
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:6,flex:1}}>
                {[{label:"X",axis:"x",max:dims.w},{label:"Y",axis:"y",max:dims.h}].map(({label,axis,max})=>(
                  <div key={axis} style={{display:"flex",alignItems:"center",gap:5}}>
                    <span style={{fontSize:11,fontWeight:700,color:P.muted,width:14}}>{label}</span>
                    <input type="number" value={parseFloat(center[axis].toFixed(1))} step={0.1} min={0} max={max}
                      onChange={e=>{const v=parseFloat(e.target.value);if(!isNaN(v))setCenter(c=>({...c,[axis]:v}));}}
                      style={{flex:1,textAlign:"center",fontSize:12,fontWeight:800,fontFamily:"monospace",
                        border:`1.5px solid ${P.border}`,borderRadius:6,padding:"4px",
                        color:P.text,background:"#fff",outline:"none"}}/>
                  </div>
                ))}
                <span style={{fontSize:9,color:P.muted}}>step: 0.1px</span>
              </div>
            </div>
          </div>
          <div style={{display:"flex",gap:8,marginTop:4}}>
            <button onClick={()=>setAlignStep("calibrate")} style={{...gbtn,flex:1}}>← Recalibrate</button>
            <button onClick={analyze} style={{...pbtn,flex:1}}>✨ Start Beading →</button>
          </div>
        </div>
      </div>

      {/* ── Mobile Zoom Calibration Overlay — always mounted so canvas ref stays stable ── */}
      <div style={{
        position:"fixed",inset:0,zIndex:2000,background:"#000",
        display:"flex",flexDirection:"column",
        visibility:(mobile&&alignStep==="calibrate"&&imgBmp)?"visible":"hidden",
        pointerEvents:(mobile&&alignStep==="calibrate"&&imgBmp)?"auto":"none",
      }}>
        <div style={{padding:"10px 16px",background:"rgba(0,0,0,0.8)",display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
          <div>
            <div style={{color:"#fff",fontWeight:700,fontSize:14}}>Step 2 — Calibrate 2×2 cells</div>
            <div style={{color:P.mint,fontSize:11,marginTop:2}}>Drag corners · Pinch to zoom · Drag to pan</div>
          </div>
          <button onClick={()=>{setAlignStep("roughBox");setCalBox(null);}}
            style={{background:"transparent",border:"none",color:"#fff",fontSize:22,cursor:"pointer",padding:"4px 8px"}}>✕</button>
        </div>
        <canvas ref={zoomCalRef}
          style={{display:"block",touchAction:"none",cursor:"crosshair",flex:1,width:"100%",minHeight:0}}/>
        <div style={{padding:"10px 16px",background:"rgba(0,0,0,0.8)",flexShrink:0}}>
          {/* cell size info + override */}
          {(calBox||zCal.current)&&(()=>{
            const cb=calBox||{x1:zCal.current.x1,y1:zCal.current.y1,x2:zCal.current.x2,y2:zCal.current.y2};
            const autoSz=Math.round((Math.abs(cb.x2-cb.x1)+Math.abs(cb.y2-cb.y1))/4*10)/10;
            return(
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
                <span style={{fontSize:12,color:"#aaffcc",fontWeight:600}}>Cell: {autoSz}px</span>
                <span style={{fontSize:11,color:"#aaa"}}>Override:</span>
                <input type="number"
                  value={calSzOverride??autoSz}
                  step={0.1} min={1} max={500}
                  onChange={e=>{const v=parseFloat(e.target.value);setCalSzOverride(!isNaN(v)&&Math.abs(v-autoSz)>0.05?parseFloat(v.toFixed(1)):null);}}
                  style={{width:68,textAlign:"center",fontSize:13,fontWeight:800,fontFamily:"monospace",
                    border:`2px solid ${calSzOverride?"#ff6b9d":"#555"}`,borderRadius:6,
                    padding:"3px 4px",color:calSzOverride?"#ff6b9d":"#fff",background:"rgba(255,255,255,0.1)",outline:"none"}}/>
                {calSzOverride&&<button onClick={()=>setCalSzOverride(null)}
                  style={{border:"none",background:"transparent",cursor:"pointer",fontSize:13,color:"#aaa"}}>↩</button>}
              </div>
            );
          })()}
          <div style={{display:"flex",gap:10}}>
            <button onClick={()=>{
                const cb=zCal.current||calBox;
                if(cb&&zoomCalRef.current){
                  const cv=zoomCalRef.current;
                  const W=cv.offsetWidth||window.innerWidth;
                  const H=cv.offsetHeight||(window.innerHeight-120);
                  const cx=(cb.x1+cb.x2)/2,cy=(cb.y1+cb.y2)/2;
                  const sc=Math.min(W,H)*0.55/Math.max(Math.abs(cb.x2-cb.x1),1);
                  zView.current={scale:sc,panX:W/2-cx*sc,panY:H/2-cy*sc};
                  zDraw();
                }
              }}
              style={{...gbtn,flex:1,color:"#fff",borderColor:"rgba(255,255,255,0.3)"}}>🔍 Re-center</button>
            <button onClick={confirmCalibration} style={{...pbtn,flex:1}}>✓ Confirm →</button>
          </div>
        </div>
      </div>

      {/* ── Download modal ── */}
      {dlOpen&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.45)",zIndex:9998,display:"flex",alignItems:"center",justifyContent:"center"}}
          onClick={()=>setDlOpen(false)}>
          <div style={{background:"#fff",borderRadius:16,padding:24,width:320,boxShadow:"0 16px 48px rgba(0,0,0,0.25)"}}
            onClick={e=>e.stopPropagation()}>
            <div style={{fontWeight:800,fontSize:16,marginBottom:4}}>⬇ Download Design</div>
            <div style={{fontSize:11,color:P.muted,marginBottom:16}}>Choose what to include in the exported image.</div>
            {[
              {key:"mirror",   label:"↔ Apply horizontal mirror",  desc:"Flip the image left-right in the export"},
              {key:"highlight",label:"🎨 Keep color highlight",     desc:"Gray out non-selected colors (if any selected)"},
              {key:"countGrid",label:"🔵 Include counting grid",    desc:"Draw the blue counting grid lines"},
            ].map(({key,label,desc})=>(
              <label key={key} style={{display:"flex",alignItems:"flex-start",gap:10,marginBottom:12,cursor:"pointer"}}>
                <input type="checkbox" checked={dlOpts[key]} onChange={e=>setDlOpts(o=>({...o,[key]:e.target.checked}))}
                  style={{marginTop:2,accentColor:P.pink,width:16,height:16,flexShrink:0}}/>
                <div>
                  <div style={{fontSize:13,fontWeight:600,color:P.text}}>{label}</div>
                  <div style={{fontSize:10,color:P.muted}}>{desc}</div>
                </div>
              </label>
            ))}
            <div style={{display:"flex",gap:8,marginTop:8}}>
              <button onClick={()=>setDlOpen(false)} style={{...gbtn,flex:1}}>Cancel</button>
              <button onClick={downloadDesign} style={{...pbtn,flex:1,fontSize:13,padding:"10px 12px"}}>⬇ Export PNG</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const bsm={width:22,height:22,borderRadius:5,border:`1.5px solid #F0D6E8`,background:"#FFF6F9",cursor:"pointer",fontSize:13,fontWeight:700,color:"#FF6B9D",padding:0};
const sh={fontSize:11,fontWeight:700,color:"#9B7FA6",textTransform:"uppercase",letterSpacing:"0.5px"};
const pill={padding:"5px 11px",borderRadius:99,border:"none",cursor:"pointer",fontSize:12,fontWeight:600};
const pbtn={padding:"11px 14px",borderRadius:12,border:"none",background:`linear-gradient(135deg,#FF6B9D,#B48EF0)`,color:"#fff",fontWeight:700,fontSize:14,boxShadow:"0 4px 12px rgba(255,107,157,0.35)",cursor:"pointer"};
const gbtn={padding:"9px 14px",borderRadius:12,border:`1.5px solid #F0D6E8`,background:"transparent",color:"#9B7FA6",fontWeight:600,fontSize:12,cursor:"pointer"};
const grow={width:"100%",display:"flex",alignItems:"center",gap:9,padding:"7px 9px",borderRadius:9,cursor:"pointer",transition:"all 0.15s"};
const icsm={width:24,height:24,borderRadius:6,border:`1.5px solid #F0D6E8`,background:"#FFF6F9",cursor:"pointer",fontSize:13,color:"#9B7FA6",display:"flex",alignItems:"center",justifyContent:"center",padding:0,fontWeight:700};