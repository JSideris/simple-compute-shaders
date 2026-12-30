import"./shell-DB_GN1pr.js";import{h as $}from"./markdown-CmkjFw5a.js";import{g as F,p as K,e as O,S as V,a as q,C as Y,R as Q}from"./webgpu-guard-D2_nXnGV.js";const N="npm i simple-compute-shaders";async function X(e){if(typeof navigator<"u"&&navigator.clipboard&&typeof navigator.clipboard.writeText=="function")try{return await navigator.clipboard.writeText(e),!0}catch{}if(typeof document>"u"||!document.body)return!1;const t=document.createElement("textarea");t.value=e,t.setAttribute("readonly",""),t.style.position="fixed",t.style.opacity="0",t.style.pointerEvents="none",document.body.appendChild(t);try{return t.focus(),t.select(),document.execCommand("copy")}catch{return!1}finally{document.body.removeChild(t)}}function j(e,t={}){const i=t.command??N,o=t.statusElement??null,y=t.idleLabel??(e.textContent?.trim()||"Copy"),d=t.copiedLabel??"Copied",c=t.resetDelayMs??2e3;o&&!o.hasAttribute("aria-live")&&o.setAttribute("aria-live","polite");let n;const b=async()=>{const C=await X(i);n!==void 0&&window.clearTimeout(n),C?(e.textContent=d,e.dataset.copied="true",o&&(o.textContent=`Copied "${i}" to clipboard.`)):(e.dataset.copied="false",o&&(o.textContent=`Copy unavailable. Run: ${i}`)),n=window.setTimeout(()=>{e.textContent=y,delete e.dataset.copied,o&&(o.textContent=""),n=void 0},c)},x=()=>{b()};return e.addEventListener("click",x),()=>{e.removeEventListener("click",x),n!==void 0&&(window.clearTimeout(n),n=void 0)}}const a=512,s=288,D=16,M=16,J=[a/D,s/M],Z=55,U={title:"Live WebGPU hero demo unavailable",message:"Simple Compute Shaders runs directly on WebGPU. Your current browser or context does not expose a WebGPU adapter.",docsHref:"./documentation.html#installation",contextLabel:"WebGPU hero fallback"},ee=`
const GRID_W: u32 = ${a}u;
const GRID_H: u32 = ${s}u;

@compute @workgroup_size(${D}, ${M})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
	let x = id.x;
	let y = id.y;
	if (x >= GRID_W || y >= GRID_H) {
		return;
	}

	let idx = y * GRID_W + x;
	let age = currentState[idx];

	var neighbors: u32 = 0u;
	for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
		for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
			if (dx == 0 && dy == 0) {
				continue;
			}
			let nx = u32((i32(x) + dx + i32(GRID_W)) % i32(GRID_W));
			let ny = u32((i32(y) + dy + i32(GRID_H)) % i32(GRID_H));
			neighbors = neighbors + min(1u, currentState[ny * GRID_W + nx]);
		}
	}

	var nextAge: u32 = 0u;
	if (age > 0u) {
		if (neighbors == 2u || neighbors == 3u) {
			nextAge = min(age + 1u, 24u);
		}
	} else if (neighbors == 3u) {
		nextAge = 1u;
	}

	nextState[idx] = nextAge;
}
`,te=`
const GRID_W: u32 = ${a}u;
const GRID_H: u32 = ${s}u;

@fragment
fn main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
	let safeW = max(canvas_width, 1.0);
	let safeH = max(canvas_height, 1.0);
	let gx = fragCoord.x * (f32(GRID_W) / safeW);
	let gy = fragCoord.y * (f32(GRID_H) / safeH);

	let x = min(u32(max(gx, 0.0)), GRID_W - 1u);
	let y = min(u32(max(gy, 0.0)), GRID_H - 1u);
	let age = data[y * GRID_W + x];

	let fx = fract(gx);
	let fy = fract(gy);
	let gridMask = select(1.0, 0.86, fx < 0.08 || fy < 0.08);

	let bgDeep = vec3<f32>(0.043, 0.055, 0.071);
	let bgGrid = vec3<f32>(0.072, 0.094, 0.122);
	let mint = vec3<f32>(0.220, 0.949, 0.639);
	let steel = vec3<f32>(0.541, 0.706, 0.847);
	let slate = vec3<f32>(0.155, 0.235, 0.325);

	if (age == 0u) {
		let base = mix(bgGrid, bgDeep, gridMask);
		return vec4<f32>(base, 1.0);
	}

	let t = clamp(f32(age - 1u) / 23.0, 0.0, 1.0);
	let alive = mix(mint, mix(steel, slate, smoothstep(0.25, 1.0, t)), smoothstep(0.0, 0.55, t));
	return vec4<f32>(alive * gridMask, 1.0);
}
`;function S(e,t,i,o){for(const[y,d]of o){const c=((t+y)%a+a)%a,n=((i+d)%s+s)%s;e[n*a+c]=1}}function z(){const e=new Uint32Array(a*s);for(let o=0;o<e.length;o++)e[o]=Math.random()<.26?1:0;const t=[[1,0],[2,0],[0,1],[1,1],[1,2]],i=[[1,0],[2,1],[0,2],[1,2],[2,2]];return S(e,Math.floor(a*.68),Math.floor(s*.35),t),S(e,Math.floor(a*.78),Math.floor(s*.62),t),S(e,Math.floor(a*.56),Math.floor(s*.25),i),S(e,Math.floor(a*.85),Math.floor(s*.22),i),e}function ne(e){return e?typeof HTMLCanvasElement<"u"?e instanceof HTMLCanvasElement:e.tagName?.toUpperCase()==="CANVAS":!1}function oe(e){return e?typeof HTMLButtonElement<"u"?e instanceof HTMLButtonElement:e.tagName?.toUpperCase()==="BUTTON":!1}function ie(e){const{Shader:t,StorageBuffer:i,ComputeShader:o,RenderShader2d:y}=e,d=document.getElementById("hero"),c=document.getElementById("hero-stage"),n=document.getElementById("hero-canvas"),b=document.getElementById("hero-reduced-motion-gate"),x=document.getElementById("hero-start-btn");if(!d||!c||!ne(n))return null;if(!F(c,U))return d.dataset.demoState="fallback",{ready:Promise.resolve(),dispose:()=>{}};let C=!1,u=!1,l=null,w=null,E=null,p=[],f=null,m=null,G=0,I=0;const R=()=>{const r=n.getBoundingClientRect(),h=Math.min(window.devicePixelRatio||1,2),v=r.width>0?r.width:n.clientWidth||1280,L=r.height>0?r.height:n.clientHeight||720,B=Math.max(1,Math.floor(v*h)),P=Math.max(1,Math.floor(L*h));(n.width!==B||n.height!==P)&&(n.width=B,n.height=P)},_=()=>{if(u||!f||!m)return;const r=G===0?"group1":"group2";f.dispatch({bindGroups:{0:r}}),m.pass({bindGroups:{0:r}}),G=G===0?1:0},T=r=>{if(u||document.hidden){l=null;return}r-I>=Z&&(I=r,_()),l=window.requestAnimationFrame(T)},W=()=>{u||document.hidden||l!==null||(I=performance.now(),l=window.requestAnimationFrame(T))},H=()=>{document.hidden?l!==null&&(window.cancelAnimationFrame(l),l=null):W()},k=()=>{u||p.length<2||(p[0].write(z()),p[1].write(new Uint32Array(a*s)),G=0,_())},g=()=>{if(!u){u=!0,l!==null&&(window.cancelAnimationFrame(l),l=null),w&&(w.disconnect(),w=null),window.removeEventListener("resize",R),window.removeEventListener("pagehide",g),window.removeEventListener("beforeunload",g),document.removeEventListener("visibilitychange",H),n.removeEventListener("click",k),E&&(E(),E=null),m&&(m.dispose(),m=null),f&&(f.dispose(),f=null);for(const r of p)r.dispose();p=[]}},A=async()=>{if(!(C||u)){C=!0;try{if(R(),await t.initialize(),u)return;const r=z(),h=new i({dataType:"array<u32>",size:a*s,canCopyDst:!0,initialValue:r});p.push(h);const v=new i({dataType:"array<u32>",size:a*s,canCopyDst:!0});if(p.push(v),f=new o({label:"hero-gol-compute",code:ee,workgroupCount:J,workgroupSize:[D,M,1],bindingLayouts:[{group1:[{binding:h,name:"currentState",type:"storage"},{binding:v,name:"nextState",type:"storage"}],group2:[{binding:v,name:"currentState",type:"storage"},{binding:h,name:"nextState",type:"storage"}]}]}),m=new y({label:"hero-gol-render",canvas:n,code:te,bindingLayouts:[{group1:[{type:"read-only-storage",name:"data",binding:v}],group2:[{type:"read-only-storage",name:"data",binding:h}]}]}),await Promise.all([f.ready,m.ready]),u){m?.dispose(),f?.dispose(),h.dispose(),v.dispose(),m=null,f=null,p=[];return}E=t.onDeviceLost(L=>{g(),d.dataset.demoState="fallback",O(c,{title:"WebGPU device was lost",message:L?.message?`The GPU device became unavailable (${L.message}). Reload the page to restart the live demo.`:"The GPU device became unavailable. Reload the page to restart the live demo.",docsHref:"./documentation.html#installation",contextLabel:"WebGPU device lost notice"})}),typeof ResizeObserver<"u"&&(w=new ResizeObserver(()=>{R()}),w.observe(c)),window.addEventListener("resize",R),document.addEventListener("visibilitychange",H),n.addEventListener("click",k),_(),W()}catch{g(),d.dataset.demoState="fallback",O(c,U)}}};return window.addEventListener("pagehide",g),window.addEventListener("beforeunload",g),K()?(d.dataset.demoState="reduced-motion",b&&(b.hidden=!1),oe(x)&&x.addEventListener("click",()=>{b&&(b.hidden=!0),d.dataset.demoState="running",A()},{once:!0}),{ready:Promise.resolve(),dispose:g}):(d.dataset.demoState="running",{ready:A(),dispose:g})}function ae(){const e=document.getElementById("quick-start-code");if(!e)return;const t=e.textContent??"",{html:i}=$(t,"typescript");e.innerHTML=i}function re(){const e=[["copy-install-btn","copy-install-status"],["copy-install-btn-cta","copy-install-status-cta"]];for(const[t,i]of e){const o=document.getElementById(t),y=document.getElementById(i);o instanceof HTMLButtonElement&&j(o,{command:N,statusElement:y})}}typeof document<"u"&&(ae(),re(),ie({Shader:V,StorageBuffer:q,ComputeShader:Y,RenderShader2d:Q}));
