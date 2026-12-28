import'../browser-chunk-N3RTD7RS.js';import {a}from'../browser-chunk-QVDKEBXF.js';import {f,g,o,n,m,l,k,j,i,e as e$1,b,d as d$1,c as c$2,a as a$2}from'../browser-chunk-RLOMGTXX.js';import {d,c as c$1,a as a$5}from'../browser-chunk-NSHSP7IQ.js';import {e,a as a$4}from'../browser-chunk-6G7CIPVL.js';import {a as a$1,d as d$3,e as e$2,n as n$1,l as l$1}from'../browser-chunk-SSZQ7XVN.js';import {d as d$2,c as c$3,b as b$1,a as a$3}from'../browser-chunk-GOG2SBLO.js';import {b as b$2}from'../browser-chunk-JA7XNK5X.js';// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml
var de={fragmentPrelude:l$1,uniformDeclaration:n$1,resolveUniform:e$2,checkUniformName:d$3,warnOnce:b$2,SunTracker:a$5,AnimationGate:a$4,probeTiles:a$3,probeMainMatrix:b$1,isMercator:c$3,hasTerrain:d$2,StaticLayer:a$2,acquirePool:c$2,releasePool:d$1,WorkerUnavailableError:b,selectTiles:e$1,link:c$1,resolveTexture:d,uploadTexture:i,setUniforms:j,worldAnchor:k,cameraMetres:l,viewHeight:m,placeTile:n,drawFallback:o,attributeLayout:a$1,zoomFactor:a,sceneBlock:e,meshEvictions:g,cachedBytes:f};var M={seg:0,join:16,kind:24,w:28,along:44,t0:48},C=7;function he(f){let e=Array.from({length:f},(s,i)=>`layout(location = ${6+i}) in vec4 a_t${i};`).join(`
`),n=Array.from({length:f},(s,i)=>`flat out vec4 fx_v_t${i};`).join(`
`),t=Array.from({length:f},(s,i)=>`  fx_v_t${i} = a_t${i};`).join(`
`);return `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_seg;    // A.xy, B.xy: tile units
layout(location = 1) in vec4 a_join;   // bisector normals at A and B ((0, 0) at a cap)
layout(location = 2) in uvec2 a_kind;  // how A and B are drawn
layout(location = 3) in vec4 a_w;      // width at z, z + 1; blur at z, z + 1 (CSS px)
layout(location = 4) in float a_al;    // along at A, tile units from the piece's start
layout(location = 5) in float a_off;   // the piece's offset (the along stitch)
${e}
uniform mat4 u_fx_matrix;   // tile units -> clip
uniform float u_fx_mpu;     // metres per tile unit
uniform vec2 u_fx_origin;   // tile's north-west corner, metres from the anchor (x east, y north)
uniform float u_fx_tpp;     // tile units per CSS px at the map's zoom
uniform float u_fx_dpr;     // device pixel ratio
uniform vec2 u_fx_zt;       // zoom interpolation factors: width, blur
uniform float u_fx_miter;   // the static layer's miter limit
out vec2 fx_v_pos;
out vec3 fx_v_world;
flat out vec4 fx_v_seg;
flat out vec4 fx_v_join;
flat out uvec2 fx_v_kind;
flat out vec4 fx_v_line;    // half width (tile units), outset (tile units), blur (px), along at A + offset (tile units)
${n}
float fx_end_ext(uint k, float ext) {
  return k == 0u ? 0.0 : (k == 3u ? ext * max(u_fx_miter, 1.0) : ext);
}
void main() {
  vec2 A = a_seg.xy, B = a_seg.zw;
  vec2 d = B - A;
  float len = length(d);
  d = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  float hw = 0.5 * max(mix(a_w.x, a_w.y, u_fx_zt.x), 0.0);
  float blur = max(mix(a_w.z, a_w.w, u_fx_zt.y), 0.0);
  float outset = hw > 0.0 ? hw + 0.5 / u_fx_dpr : 0.0;
  float ext = outset * u_fx_tpp;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  bool atB = gl_VertexID >= 2;
  vec2 pos = (atB ? B + d * fx_end_ext(a_kind.y, ext) : A - d * fx_end_ext(a_kind.x, ext)) + n * side * ext;
  fx_v_pos = pos;
  fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, 0.0);
  fx_v_seg = a_seg;
  fx_v_join = a_join;
  fx_v_kind = a_kind;
  fx_v_line = vec4(hw * u_fx_tpp, ext, blur, a_al + a_off);
${t}
  gl_Position = u_fx_matrix * vec4(pos, 0.0, 1.0);
}`}function me(f,e,n,t,s,i,m){let u=Array.from({length:s},(h,v)=>`flat in vec4 fx_v_t${v};`).join(`
`),l="xyzw",d=(t?.slots??[]).map(h=>{let v=`fx_v_t${1+(h.channel>>2)}`,y=h.size===4?v:`${v}.${l[h.channel&3]}`;return `  i.attr.${h.name} = ${y};
  i.has.${h.name} = (fx_presence & ${1<<h.bit}) != 0;`}).join(`
`),a=[...e.map(m),...n.map(h=>`uniform sampler2D ${h};`)].join(`
`),p=/\.screen\b/.test(f);return `#version 300 es
precision highp float;
precision highp int;
in vec2 fx_v_pos;
in vec3 fx_v_world;
flat in vec4 fx_v_seg;
flat in vec4 fx_v_join;
flat in uvec2 fx_v_kind;
flat in vec4 fx_v_line;
${u}
uniform float u_fx_time;
uniform vec3 u_fx_sun;
uniform vec3 u_fx_camera;
uniform float u_fx_block;
uniform float u_fx_mpu;
uniform float u_fx_tpp;
uniform float u_fx_dpr;
uniform float u_fx_extent;
uniform mat4 u_fx_matrix;
uniform vec2 u_fx_viewport;
${a}
${i(t)}
out vec4 fx_fragColor;
vec4 effect_color(EffectInput i);
void main() {
  vec2 Q = fx_v_pos;
  vec2 A = fx_v_seg.xy, B = fx_v_seg.zw;
  vec2 d = B - A;
  float len = length(d);
  d = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  vec2 qa = Q - A, qb = Q - B;
  float t = dot(qa, d), s = dot(qa, n);
  // tile units per device pixel across the stroke: MapLibre's gamma scale
  float gs = length(vec2(dFdx(s), dFdy(s)));
  float hw = fx_v_line.x, outset = fx_v_line.y;
  uint kA = fx_v_kind.x, kB = fx_v_kind.y;
  // MapLibre's stencil clip: each tile draws only its own square
  bool keep = Q.x >= 0.0 && Q.y >= 0.0 && Q.x < u_fx_extent && Q.y < u_fx_extent;
  // A joint's bisector splits the plane between its two segments. Both
  // decide from the same position \u2014 the pixel's own, unprojected onto the
  // ground from gl_FragCoord (not the interpolated varying, which differs
  // in the last bits between the two quads) \u2014 so exactly one keeps it.
  vec2 ndc = gl_FragCoord.xy / u_fx_viewport * 2.0 - 1.0;
  mat4 M = u_fx_matrix;
  float a11 = M[0][0] - ndc.x * M[0][3], a12 = M[1][0] - ndc.x * M[1][3], b1 = M[3][0] - ndc.x * M[3][3];
  float a21 = M[0][1] - ndc.y * M[0][3], a22 = M[1][1] - ndc.y * M[1][3], b2 = M[3][1] - ndc.y * M[3][3];
  vec2 P = vec2(a12 * b2 - b1 * a22, a21 * b1 - a11 * b2) / (a11 * a22 - a12 * a21);
  if (kA >= 3u) keep = keep && dot(P - A, fx_v_join.xy) >= 0.0;
  if (kB >= 3u) keep = keep && dot(P - B, fx_v_join.zw) < 0.0;
  float dist = abs(s);
  if (t < 0.0) {
    if (kA == 0u) keep = false;
    else if (kA == 1u) keep = keep && t >= -outset;
    else if (kA == 2u || kA == 5u) dist = length(qa);
    else if (kA == 4u) keep = keep && abs(dot(qa, vec2(-fx_v_join.y, fx_v_join.x))) <= outset * dot(fx_v_join.xy, d);
  } else if (t > len) {
    float tb = t - len;
    if (kB == 0u) keep = false;
    else if (kB == 1u) keep = keep && tb <= outset;
    else if (kB == 2u || kB == 5u) dist = length(qb);
    else if (kB == 4u) keep = keep && abs(dot(qb, vec2(-fx_v_join.w, fx_v_join.z))) <= outset * dot(fx_v_join.zw, d);
  }
  float tpp = u_fx_tpp;
  float gamma = max(gs / tpp * u_fx_dpr, 1e-3);
  float blur2 = (fx_v_line.z + 1.0 / u_fx_dpr) * gamma;
  float alpha = clamp((outset - dist) / tpp / blur2, 0.0, 1.0);
  keep = keep && alpha > 0.0;

  EffectInput i;
  i.uv = vec2(len > 0.0 ? clamp(t / len, 0.0, 1.0) : 0.0, hw > 0.0 ? clamp(0.5 + 0.5 * s / hw, 0.0, 1.0) : 0.5);
  i.faceSize = vec2(len * u_fx_mpu, 2.0 * hw * u_fx_mpu);
  i.normal = vec3(0.0, 0.0, 1.0);
  i.diffuse = 0.9196919;
  i.height = 0.0;
  i.isRoof = true;
  i.screen = ${p?"gl_FragCoord.xy":"vec2(0.0)"};
  i.time = u_fx_time;
  i.world = fx_v_world;
  i.sun = u_fx_sun;
  i.lit = max(u_fx_sun.z, 0.0);
  i.feature = fx_v_t0.x;
  i.camera = u_fx_camera;
  i.edge = 1024.0;
  i.along = (fx_v_line.w + clamp(t, 0.0, len)) * u_fx_mpu;
  // tile y points south: the left of the direction of travel is -n in the world
  i.across = hw > 0.0 ? clamp(-sign(s) * dist / hw, -1.0, 1.0) : 0.0;
  i.width = 2.0 * hw / tpp;
  i.block = max(u_fx_block, 1.0);
${d?`  int fx_presence = int(fx_v_t0.y);
${d}
`:""}  fx_fragColor = effect_color(i) * alpha;
  if (!keep) discard;
}
#line 1
${f}
`}var be=Math.cos(8*Math.PI/180),$=256,z=8,S=class{constructor(e){this.patch=e;}meshes=new Map;buckets=new Map;stale=false;matched=0;patchedPieces=0;stitchRuns=0;add(e,n,t,s,i,m,u=2){this.remove(e);let l=[];for(let a=0;a<s;a++)l.push({key:`${n.level}/${n.x}/${n.y}#${String(a).padStart(6,"0")}`,meshKey:e,piece:a,applied:0,hash:m[a]??0});let d=[];for(let a=0;a+C<=i.length;a+=C){let p=i[a],h=i[a+1],v=i[a+2],y=l[p];if(!y)continue;let x=h<2?0:1,k=h===1||h===3,r=x===0?n.x+(k?1:0):n.y+(k?1:0),o={node:y,axis:x,line:r,pos:(x===0?n.y:n.x)*t+v,along:i[a+3],dx:i[a+4],dy:i[a+5],outbound:i[a+6]===1,side:k?0:1,home:"",filed:[]};d.push(o),o.home=this.bucketKey(n.level,x,r,o.pos);for(let b of this.bucketKeys(n.level,x,r,o.pos)){let w=this.buckets.get(b);w||this.buckets.set(b,w=new Set),w.add(o),o.filed.push(b);}}this.meshes.set(e,{level:n.level,nodes:l,crossings:d,tol:u}),this.stale=true;}remove(e){let n=this.meshes.get(e);if(n){for(let t of n.crossings)for(let s of t.filed){let i=this.buckets.get(s);i?.delete(t),i?.size===0&&this.buckets.delete(s);}this.meshes.delete(e),this.stale=true;}}clear(){this.meshes.clear(),this.buckets.clear(),this.stale=false;}bucketKey(e,n,t,s){return `${e}|${n}|${t}|${Math.floor(s/$)}`}bucketKeys(e,n,t,s){let i=Math.floor(s/$),m=s-i*$,u=[`${e}|${n}|${t}|${i}`];return m<z&&u.push(`${e}|${n}|${t}|${i-1}`),m>$-z&&u.push(`${e}|${n}|${t}|${i+1}`),u}offsets(){let e={};for(let n of this.meshes.values())for(let t of n.nodes)t.applied!==0&&(e[t.key]=t.applied);return e}stitch(){if(!this.stale)return;this.stale=false,this.stitchRuns++;let e=new Map,n=(u,l,d)=>{let a=e.get(u);a||e.set(u,a=[]),a.push([l,d]);let p=e.get(l);p||e.set(l,p=[]),p.push([u,-d]);},t=0,s=new Set;for(let u of this.meshes.values())for(let l of u.crossings){if(!l.outbound)continue;let d=this.buckets.get(l.home);if(!d)continue;let a,p=1/0;for(let h of d){if(h.outbound||h.side===l.side||s.has(h)||h.node.meshKey===l.node.meshKey)continue;let v=Math.max(u.tol,this.meshes.get(h.node.meshKey)?.tol??0),y=Math.abs(h.pos-l.pos);if(y>v)continue;let x=h.dx*l.dx+h.dy*l.dy;if(x<be)continue;let k=y+(1-x)*50+(h.node.hash===l.node.hash?0:.5);k<p&&(p=k,a=h);}a&&(s.add(a),t++,n(l.node,a.node,l.along-a.along));}this.matched=t;let i=[];for(let u of this.meshes.values())i.push(...u.nodes);i.sort((u,l)=>u.key<l.key?-1:u.key>l.key?1:0);let m=new Map;for(let u of i){if(m.has(u))continue;m.set(u,0);let l=[u];for(;l.length;){let d=l.shift(),a=m.get(d);for(let[p,h]of e.get(d)??[])m.has(p)||(m.set(p,a+h),l.push(p));}}for(let u of i){let l=m.get(u)??0;Math.abs(l-u.applied)<1e-6||(u.applied=l,this.patchedPieces++,this.patch(u.meshKey,u.piece,l));}}};var c,ye=[["line-dasharray",f=>f!=null,"the static dash shows"],["line-pattern",f=>f!=null&&f!=="","the static pattern shows"],["line-gradient",f=>f!=null,"the static gradient shows"],["line-gap-width",f=>f!=null&&f!==0,"the static casing shows"],["line-offset",f=>f!=null&&f!==0,"the static offset line shows"],["line-translate",f=>Array.isArray(f)&&(f[0]!==0||f[1]!==0),"the static translated line shows"]],T=class{status="pending";reason;customLayerId;get beforeId(){return this.slot.beforeId}stats={tilesDrawn:0,meshes:0,builds:0,buildMs:0,meshBytes:0,segments:0,lines:0,fallbackDraws:0,maxFrameUploadMs:0,placementOk:0,overlapSkipped:0,seamMatches:0,seamPatches:0};map;layerId;def;params;bindings;budget;workerUrl;dedupe;refuseUrl;blend;sourceId="";tiles;sourceLayer="";promoteId;layout=null;texels=1;exprs={};exprsKey="";miterLimit=2;gen=0;minzoom=0;maxzoom=24;uniforms=[];textures=[];pool=null;slot;anchor={merc:[0,0],metresPerMerc:1};camera=[0,0,0];viewHeight=0;gate=null;sun=new c.SunTracker;seams;gl=null;program=null;loc={};meshes=new Map;byCanonical=new Map;building=new Map;meshGen=new Map;ready=new Map;lastDrawn=[];frame=0;pendingWork=0;noRawFrames=0;M=new Float64Array(16);T=new Float64Array(16);listeners=[];custom;constructor(e){this.map=e.map,this.layerId=e.layerId,this.def=e.definition,this.params=e.params,this.bindings=e.bindings??{},this.budget=e.options.buildBudgetMs??12,this.workerUrl=e.options.workerUrl,this.dedupe=e.options.dedupeTiles??true,this.refuseUrl=e.options.refuseUrl,this.blend=e.definition.blend??"opaque",this.customLayerId=`${e.layerId}::fx-${e.definition.type}`,this.custom={id:this.customLayerId,type:"custom",renderingMode:"2d",onAdd:(n,t)=>{this.gl=t;},render:(n,t)=>this.render(n,t),onRemove:()=>this.freeGl()},this.slot=new c.StaticLayer(this.map,this.layerId,this.custom,"line-opacity",`${this.def.type} on "${this.layerId}"`,n=>this.stats.placementOk=n?1:0),this.seams=new S((n,t,s)=>this.patchOffset(n,t,s));}start(){let e=this.check();if(e){this.absent(e);return}this.startAsync().catch(n=>this.absent(n instanceof Error?n.message:String(n)));}check(){let e=this.map,n=e.getLayer(this.layerId);if(!n)return `layer "${this.layerId}" is not in the map`;if(n.type!=="line")return `the line backend enhances line layers; "${this.layerId}" is ${n.type}`;let t=n.source,s=t?e.getStyle()?.sources?.[t]:void 0;if(!s||s.type!=="vector"&&s.type!=="geojson")return `"${this.layerId}" must draw from a vector or geojson source`;if(s.encoding&&s.encoding!=="mvt")return `source "${t}" uses ${s.encoding} tiles; the backend decodes Mapbox Vector Tiles only`;if(this.sourceId=t,this.sourceLayer=n.sourceLayer??(s.type==="geojson"?"_geojsonTileLayer":""),!this.sourceLayer)return `"${this.layerId}" has no source-layer`;let i=s.promoteId;this.promoteId=typeof i=="string"?i:i?.[this.sourceLayer];let m=this.undrawn();if(m)return m;if(!c.isMercator(e))return "the map uses a non-mercator projection (globe); effects are mercator-only";if(c.hasTerrain(e))return "3D terrain is enabled; effects do not drape onto terrain";if(!(e.getCanvas().getContext("webgl2")instanceof WebGL2RenderingContext))return "the map is not rendering with WebGL2";let l=c.probeTiles(e,this.sourceId);if(!l.ok)return l.reason;this.tiles=l.value,this.minzoom=n.minzoom??0,this.maxzoom=n.maxzoom??24,this.layout=this.def.attributes?c.attributeLayout(this.def.attributes):null,this.texels=Math.max(1,this.layout?.texels??1),this.readLayer();try{let d=this.def.uniforms?.(this.params)??{};this.uniforms=Object.entries(d).map(([a,p])=>c.resolveUniform(this.def.type,a,p));for(let a of Object.keys(this.def.textures?.(this.params)??{}))c.checkUniformName(this.def.type,a);}catch(d){return d instanceof Error?d.message:String(d)}}undrawn(){for(let[e,n,t]of ye){let s;try{s=this.map.getPaintProperty(this.layerId,e);}catch{continue}if(n(s))return `${e} is not drawn by the line backend; ${t}`}}readLayer(){let e=this.map;if(!e.getLayer(this.layerId))return  false;let n=u=>e.getPaintProperty(this.layerId,u)??void 0,t=u=>e.getLayoutProperty(this.layerId,u)??void 0,s={filter:e.getFilter(this.layerId)??void 0,width:n("line-width"),blur:n("line-blur"),join:t("line-join"),cap:t("line-cap"),miterLimit:t("line-miter-limit"),roundLimit:t("line-round-limit")},i=JSON.stringify(s);if(i===this.exprsKey)return  false;this.exprs=s,this.exprsKey=i;let m=s.miterLimit;return this.miterLimit=m===void 0?2:typeof m=="number"?m:10,true}async startAsync(){let e=this.map;e.isStyleLoaded()||await new Promise(t=>{let s=()=>{e.isStyleLoaded()&&(e.off("idle",s),t());};e.on("idle",s),e.triggerRepaint();});let n=this.def.textures?.(this.params)??{};for(let[t,s]of Object.entries(n))this.textures.push({name:t,source:await c.resolveTexture(e,t,s,this.refuseUrl),tex:null});this.status==="pending"&&(this.pool=c.acquirePool(this.workerUrl),this.anchor=c.worldAnchor(e),this.viewHeight=c.viewHeight(e),this.on("resize",()=>this.viewHeight=c.viewHeight(e)),this.def.animated&&(this.gate=new c.AnimationGate(e.getContainer(),()=>{this.status==="active"&&e.triggerRepaint();})),this.on("webglcontextlost",()=>this.onContextLost()),this.on("webglcontextrestored",()=>this.slot.restored(()=>this.status,()=>this.reprobe(),t=>this.absent(t))),this.on("styledata",()=>this.onStyleData()),this.on("projectiontransition",()=>this.onEnvironmentChange()),this.on("terrain",()=>this.onEnvironmentChange()),this.status="active",this.slot.install());}on(e,n){this.map.on(e,n),this.listeners.push([e,n]);}absent(e){this.status==="absent"||this.status==="detached"||(this.reason=e,c.warnOnce(`[effects] ${this.def.type} on "${this.layerId}" is not drawn (${e}); the static layer renders instead \u2014 its declared fallback.`),this.status="absent",this.teardown());}onEnvironmentChange(){let e=!c.isMercator(this.map)||c.hasTerrain(this.map);e&&this.status==="active"?(this.status="suspended",this.slot.uninstall()):!e&&this.status==="suspended"&&(this.status="active",this.slot.install());}onStyleData(){if(this.status!=="active"&&this.status!=="suspended"||!this.map.getLayer(this.layerId))return;let e=this.undrawn();if(e){this.absent(e);return}let n=this.slot.sync();this.readLayer()?(this.gen++,this.ready.clear(),this.map.triggerRepaint()):n&&this.map.triggerRepaint();}onContextLost(){this.program=null;for(let e of this.textures)e.tex=null;this.meshes.clear(),this.meshGen.clear(),this.byCanonical.clear(),this.ready.clear(),this.seams.clear(),this.noRawFrames=0;}reprobe(){let e=c.probeTiles(this.map,this.sourceId);if(!e.ok)return e.reason;this.tiles=e.value;}initGl(e){let n=me(this.def.fragment,this.uniforms,this.textures.map(t=>t.name),this.layout,this.texels,c.fragmentPrelude,c.uniformDeclaration);this.program=c.link(e,he(this.texels),n,`effect "${this.def.type}"`),this.loc={};for(let t of ["u_fx_matrix","u_fx_mpu","u_fx_origin","u_fx_tpp","u_fx_dpr","u_fx_zt","u_fx_miter","u_fx_extent","u_fx_time","u_fx_sun","u_fx_viewport","u_fx_block","u_fx_camera"])this.loc[t]=e.getUniformLocation(this.program,t);for(let t of this.uniforms)this.loc[t.name]=e.getUniformLocation(this.program,t.name);for(let t of this.textures)this.loc[t.name]=e.getUniformLocation(this.program,t.name),t.tex=c.uploadTexture(e,t.source);}upload(e,n,t,s,i,m){let u=e.createVertexArray();e.bindVertexArray(u);let l=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,l),e.bufferData(e.ARRAY_BUFFER,t.instances,e.STATIC_DRAW);let d=t.stride,a=o=>{e.enableVertexAttribArray(o),e.vertexAttribDivisor(o,1);};a(0),e.vertexAttribPointer(0,4,e.FLOAT,false,d,M.seg),a(1),e.vertexAttribPointer(1,4,e.SHORT,true,d,M.join),a(2),e.vertexAttribIPointer(2,2,e.UNSIGNED_BYTE,d,M.kind),a(3),e.vertexAttribPointer(3,4,e.FLOAT,false,d,M.w),a(4),e.vertexAttribPointer(4,1,e.FLOAT,false,d,M.along);for(let o=0;o<t.texels;o++)a(6+o),e.vertexAttribPointer(6+o,4,e.FLOAT,false,d,M.t0+16*o);let p=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,p),e.bufferData(e.ARRAY_BUFFER,new Float32Array(t.count),e.DYNAMIC_DRAW),a(5),e.vertexAttribPointer(5,1,e.FLOAT,false,4,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),this.stats.segments+=t.count,this.stats.lines+=t.lines;for(let o of t.warnings)c.warnOnce(`[effects] ${this.def.type} on "${this.layerId}": ${o}`);let h={key:n,vao:u,vbo:l,off:p,count:t.count,extent:t.extent,zoom:i.overscaledZ,rawLen:s,lastUsed:this.frame,pieces:t.pieces,interp:t.interp,bytes:t.instances.byteLength+t.count*4},v=new DataView(t.instances),y=new Float32Array(t.pieces.length/2);for(let o=0;o<y.length;o++)y[o]=v.getFloat32(t.pieces[2*o]*d+M.t0,true);let{z:x,x:k,y:r}=i.canonical;return this.seams.add(n,{z:x,x:k,y:r,level:`${i.overscaledZ}/${x}`},t.extent,y.length,t.crossings,y,m?z:2),h}patchOffset(e,n,t){let s=this.gl,i=this.meshes.get(e);if(!s||!i)return;let m=i.pieces[2*n],u=i.pieces[2*n+1];s.bindBuffer(s.ARRAY_BUFFER,i.off),s.bufferSubData(s.ARRAY_BUFFER,m*4,new Float32Array(u).fill(t)),s.bindBuffer(s.ARRAY_BUFFER,null),this.stats.seamPatches++;}free(e,n){n&&this.seams.remove(n);let t=this.gl;!e||!t||(t.deleteVertexArray(e.vao),t.deleteBuffer(e.vbo),t.deleteBuffer(e.off));}freeGl(){let e=this.gl;if(e){for(let n of this.meshes.values())this.free(n);this.program&&e.deleteProgram(this.program);for(let n of this.textures)n.tex&&e.deleteTexture(n.tex);}for(let n of this.textures)n.tex=null;this.meshes.clear(),this.meshGen.clear(),this.byCanonical.clear(),this.seams.clear(),this.program=null;}render(e,n){if(this.frame++,this.stats.tilesDrawn=0,this.stats.overlapSkipped=0,this.lastDrawn=[],this.status!=="active"||!this.slot.visible)return;let t=this.map,s=c.probeMainMatrix(n);if(!s){setTimeout(()=>this.absent("the custom-layer render arguments carry no defaultProjectionData (maplibre-gl 5 required)"));return}let i=t.getZoom();if(i<this.minzoom||i>=this.maxzoom)return;if(this.gl=e,!this.program)try{this.initGl(e);}catch(r){let o=r instanceof Error?r.message:String(r);setTimeout(()=>this.absent(o));return}let m=performance.now(),u=0;for(let[r,o]of this.ready){if(performance.now()-m>this.budget){u++;break}this.free(this.meshes.get(r),r);let{z:b,x:w,y:g}=o.coord.canonical,_=o.data?this.upload(e,r,o.data,o.rawLen,o.coord,o.reencoded):null;this.meshes.set(r,_),this.meshGen.set(r,o.gen),_&&this.byCanonical.set(`${b}/${w}/${g}`,_),this.ready.delete(r),this.stats.builds++,this.stats.buildMs+=o.ms;}let l=[],d=new Set,a=(r,o,b,w,g)=>{let _=`${r.key}@${g}`;d.has(_)||(d.add(_),r.lastUsed=this.frame,l.push({mesh:r,z:o,x:b,y:w,wrap:g,overscaledZ:r.zoom}));},p=r=>this.byCanonical.get(r),h=0,v=0;for(let r of this.tiles.coords()){let{z:o,x:b,y:w}=r.canonical,g=`${r.overscaledZ}/${o}/${b}/${w}`,_=this.tiles.raw(r);this.tiles.loaded(r)&&(v++,_||h++);let L=this.meshes.get(g),pe=L!==void 0&&(this.meshGen.get(g)!==this.gen||L!==null&&_!==null&&L.rawLen!==_.byteLength),R=this.gen;if(_&&(L===void 0||pe)&&this.building.get(g)!==R&&!this.ready.has(g)&&this.pool){this.building.set(g,R);let B=_.byteLength,F=this.tiles.reencoded(r);this.pool.build({kind:"line",raw:_.slice(0),sourceLayer:this.sourceLayer,...this.exprs,rootKey:`layers.${this.layerId}`,...this.promoteId?{promoteId:this.promoteId}:{},...this.layout?.slots.length?{attributes:this.def.attributes,bindings:this.bindings}:{},z:o,x:b,y:w,zoom:r.overscaledZ}).then(A=>{R===this.gen&&this.ready.set(g,{data:A.mesh,rawLen:B,ms:A.ms,coord:r,gen:R,reencoded:F});}).catch(A=>{let I=A instanceof Error?A.message:String(A);A instanceof c.WorkerUnavailableError?this.absent(I):this.absent(`the static layer's expressions could not be evaluated: ${I}`);}).finally(()=>{this.building.get(g)===R&&this.building.delete(g),this.status==="active"&&t.triggerRepaint();});}L=this.meshes.get(g),L?a(L,o,b,w,r.wrap):L===void 0&&c.drawFallback(p,o,b,w,(B,F,A,I)=>a(B,F,A,I,r.wrap))&&this.stats.fallbackDraws++;}if(v>0&&h===v){if(++this.noRawFrames>30){setTimeout(()=>this.absent("MapLibre's tiles expose no raw bytes (tile.latestRawTileData)"));return}}else this.noRawFrames=0;for(let r of c.meshEvictions(this.meshes,this.frame)){let o=this.meshes.get(r);if(this.free(o,r),this.meshes.delete(r),this.meshGen.delete(r),o){let b=r.split("/").slice(1).join("/");this.byCanonical.get(b)===o&&this.byCanonical.delete(b);}}this.seams.stitch(),this.stats.seamMatches=this.seams.matched,this.stats.maxFrameUploadMs=Math.max(this.stats.maxFrameUploadMs,performance.now()-m);let y=this.dedupe?c.selectTiles(l):l;this.stats.overlapSkipped=l.length-y.length,this.lastDrawn=y,e.disable(e.CULL_FACE),e.enable(e.BLEND),e.blendFunc(e.ONE,this.blend==="additive"?e.ONE:e.ONE_MINUS_SRC_ALPHA),e.useProgram(this.program),e.uniform1f(this.loc.u_fx_time,this.gate?this.gate.time():0);let x=this.sun.read(t);e.uniform3f(this.loc.u_fx_sun,x[0],x[1],x[2]),e.uniform1f(this.loc.u_fx_block,c.sceneBlock(t)),this.loc.u_fx_camera&&(this.camera=c.cameraMetres(t,this.anchor,this.viewHeight||(this.viewHeight=c.viewHeight(t)))??this.camera,e.uniform3f(this.loc.u_fx_camera,this.camera[0],this.camera[1],this.camera[2]));let k=t.getPixelRatio?.()??globalThis.devicePixelRatio??1;e.uniform1f(this.loc.u_fx_dpr,k),e.uniform1f(this.loc.u_fx_miter,this.miterLimit),e.uniform2f(this.loc.u_fx_viewport,e.drawingBufferWidth,e.drawingBufferHeight),c.setUniforms(e,this.loc,this.uniforms),this.textures.forEach((r,o)=>{e.activeTexture(e.TEXTURE0+o),e.bindTexture(e.TEXTURE_2D,r.tex);let b=this.loc[r.name];b&&e.uniform1i(b,o);});for(let r of y){let o=c.placeTile(s,r,r.mesh.extent,1,this.anchor,this.T,this.M);e.uniformMatrix4fv(this.loc.u_fx_matrix,false,o.matrix),e.uniform1f(this.loc.u_fx_mpu,o.mpu),e.uniform2f(this.loc.u_fx_origin,o.origin[0],o.origin[1]),e.uniform1f(this.loc.u_fx_tpp,r.mesh.extent*2**r.z/(512*2**i)),e.uniform1f(this.loc.u_fx_extent,r.mesh.extent),e.uniform2f(this.loc.u_fx_zt,c.zoomFactor(r.mesh.interp.width,i,r.mesh.zoom),c.zoomFactor(r.mesh.interp.blur,i,r.mesh.zoom)),e.bindVertexArray(r.mesh.vao),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,4,r.mesh.count);}this.stats.tilesDrawn=y.length,e.bindVertexArray(null),e.activeTexture(e.TEXTURE0),e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),this.pendingWork=u+this.building.size+this.ready.size,(u>0||this.ready.size>0||this.gate?.running)&&t.triggerRepaint(),this.stats.meshes=this.meshes.size,this.stats.meshBytes=c.cachedBytes(this.meshes);}drawnTiles(){return this.lastDrawn.map(({z:e,x:n,y:t,wrap:s,overscaledZ:i})=>({z:e,x:n,y:t,wrap:s,overscaledZ:i}))}sunVector(){return this.sun.current}cameraVector(){return this.camera}animation(){return this.gate?.snapshot()??null}seamState(){return {matched:this.seams.matched,patchedPieces:this.seams.patchedPieces,stitchRuns:this.seams.stitchRuns,offsets:Object.keys(this.seams.offsets()).length}}readyPromise(){return new Promise(e=>{let n=()=>{if(this.status==="absent"||this.status==="detached"||this.status==="suspended")return e();let t=this.map,s=t.getZoom();this.status==="active"&&this.pendingWork===0&&this.ready.size===0&&this.building.size===0&&t.loaded()&&(this.stats.builds>0||!this.slot.visible||s<this.minzoom||s>=this.maxzoom)?e():(t.once("idle",n),t.triggerRepaint());};n();})}teardown(){this.gate?.dispose(),this.gate=null;for(let[e,n]of this.listeners)this.map.off(e,n);this.listeners.length=0,this.slot.uninstall(),this.pool&&c.releasePool(this.pool),this.pool=null;}detach(){if(this.status==="detached")return;let e=this.status==="absent";this.status="detached",e||this.teardown();}};function Ve(f,e=de){c=e;let n=new T(f);return n.start(),{get active(){return n.status==="active"||n.status==="pending"},get reason(){return n.reason},get stats(){return n.stats},get customLayerId(){return n.customLayerId},get beforeId(){return n.beforeId},debug:{drawnTiles:()=>n.drawnTiles(),sun:()=>[...n.sunVector()],camera:()=>[...n.cameraVector()],animation:()=>n.animation(),seams:()=>n.seamState()},ready:()=>n.readyPromise(),detach:()=>n.detach()}}export{Ve as attachLine};
