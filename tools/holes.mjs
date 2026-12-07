import { resolve, PRESETS } from '../src/body/params.js';
import { buildSkeleton } from '../src/body/skeleton.js';
import { buildPrims } from '../src/body/bodyPrims.js';
import { meshSDF } from '../src/body/mesher.js';
const P = resolve(PRESETS[process.argv[2]||'boy']);
const m = meshSDF(buildPrims(buildSkeleton(P)), (+process.argv[3]||0.005)*(P.H/1.7)**0.5, {clipMinY:-0.002});
const E = new Map(); const I = m.index;
for (let i=0;i<I.length;i+=3) for (let e=0;e<3;e++){ const a=I[i+e], b=I[i+(e+1)%3]; const k=a<b?a+'_'+b:b+'_'+a; E.set(k,(E.get(k)||0)+1); }
let open=0, non=0; const pts=[];
for (const [k,c] of E) { if (c===1){open++; if(pts.length<10){const a=+k.split('_')[0]; pts.push([...m.position.slice(a*3,a*3+3)].map(v=>v.toFixed(3)).join(','));}} if(c>2) non++; }
console.log('open edges', open, 'nonmanifold', non); console.log(pts.join('\n'));
const hist={};
for (const [k,c] of E) if(c===1){const a=+k.split('_')[0]; const y=m.position[a*3+1]; const b=(Math.round(y*20)/20).toFixed(2); hist[b]=(hist[b]||0)+1;}
console.log(hist);
// normals vs face normals: count flipped
let flip=0; for(let i=0;i<I.length;i+=3){const a=I[i]*3,b=I[i+1]*3,c=I[i+2]*3,p=m.position,n=m.normal;
const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
const fx=uy*vz-uz*vy,fy=uz*vx-ux*vz,fz=ux*vy-uy*vx; if(fx*n[a]+fy*n[a+1]+fz*n[a+2]<0) flip++;}
console.log('flipped faces', flip, 'of', I.length/3);
{ const D=new Map(); for(let i=0;i<I.length;i+=3)for(let e=0;e<3;e++){const a=I[i+e],b=I[i+(e+1)%3];const k=a<b?a+'_'+b:b+'_'+a; if(!D.has(k))D.set(k,[]); D.get(k).push(a<b?'+':'-');}
 for(const [k,v] of D) if(v.length>2) console.log('NM', k, v.join(''), [...m.position.slice(+k.split('_')[0]*3,+k.split('_')[0]*3+3)].map(x=>x.toFixed(3)).join(',')); }
