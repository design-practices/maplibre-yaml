import {b}from'../browser-chunk-BOLPVRQG.js';import {c,d,b as b$2,a}from'../browser-chunk-6G7CIPVL.js';import {e,n}from'../browser-chunk-SSZQ7XVN.js';import {c as c$1,d as d$1,e as e$1,g,f}from'../browser-chunk-GOG2SBLO.js';import {b as b$1}from'../browser-chunk-JA7XNK5X.js';// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml
var N=`#version 300 es
out vec2 fx_v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  fx_v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`,K=`struct ScreenInput {
  vec4 color;
  vec2 uv;
  vec2 pixel;
  vec2 texel;
  vec2 size;
  float time;
};

vec4 fx_frame(vec2 uv) { return texture(u_fx_frame, uv); }

float fx_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float fx_luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Ordered-dither threshold in [0, 1) from an n x n Bayer matrix (n = 2, 4
// or 8) at pixel p: the bit-interleave construction, row y, column x.
float fx_bayer(vec2 p, int n) {
  int bits = n >= 8 ? 3 : (n >= 4 ? 2 : 1);
  int size = 1 << bits;
  ivec2 q = ivec2(floor(p)) & ivec2(size - 1);
  int v = 0;
  for (int k = 0; k < 3; k++) {
    if (k >= bits) break;
    int s = 2 * (bits - 1 - k);
    v |= ((q.y >> k) & 1) << s;
    v |= (((q.x ^ q.y) >> k) & 1) << (s + 1);
  }
  return float(v) / float(size * size);
}
`;function q(r,e,t){return `#version 300 es
precision highp float;
precision highp int;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
${t?`uniform sampler2D u_fx_glow;
`:""}uniform vec2 u_fx_size;
uniform vec2 u_fx_pixel_scale;
uniform float u_fx_time;
uniform float u_fx_block;
${e.map(n).join(`
`)}
${K}
${t?`vec3 fx_glow(vec2 uv) { return texture(u_fx_glow, uv).rgb; }
`:""}out vec4 fx_fragColor;
vec4 screen_color(ScreenInput s);
void main() {
  ScreenInput s;
  vec2 fx_p = gl_FragCoord.xy * u_fx_pixel_scale;
  if (u_fx_block > 1.0) {
    // On a block grid: the frame pixel at the block's centre (floor(block / 2)
    // pixels into it), fetched exactly, and its uv.
    vec2 fx_at = min(floor(floor(fx_p) / u_fx_block) * u_fx_block + floor(u_fx_block * 0.5), u_fx_size - 1.0);
    s.uv = (fx_at + 0.5) / u_fx_size;
    s.color = texelFetch(u_fx_frame, ivec2(fx_at), 0);
  } else {
    s.uv = fx_v_uv;
    s.color = texture(u_fx_frame, fx_v_uv);
  }
  s.pixel = fx_p / max(u_fx_block, 1.0);
  s.size = u_fx_size / max(u_fx_block, 1.0);
  s.texel = 1.0 / s.size;
  s.time = u_fx_time;
  fx_fragColor = screen_color(s);
}
#line 1
${r}
`}var z=`#version 300 es
precision highp float;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
uniform vec2 u_fx_texel;
uniform float u_fx_threshold;
out vec4 fx_fragColor;
void main() {
  vec3 c = vec3(0.0);
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2(-1.0, -1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2( 1.0, -1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2(-1.0,  1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  fx_fragColor = vec4(c * smoothstep(u_fx_threshold, 1.0, l), 1.0);
}`,H=`#version 300 es
precision highp float;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
uniform vec2 u_fx_texel;
uniform vec2 u_fx_dir;
out vec4 fx_fragColor;
void main() {
  vec2 d = u_fx_dir * u_fx_texel;
  vec3 c = texture(u_fx_frame, fx_v_uv).rgb * 0.227027;
  c += (texture(u_fx_frame, fx_v_uv + d).rgb + texture(u_fx_frame, fx_v_uv - d).rgb) * 0.1945946;
  c += (texture(u_fx_frame, fx_v_uv + 2.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 2.0 * d).rgb) * 0.1216216;
  c += (texture(u_fx_frame, fx_v_uv + 3.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 3.0 * d).rgb) * 0.054054;
  c += (texture(u_fx_frame, fx_v_uv + 4.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 4.0 * d).rgb) * 0.016216;
  fx_fragColor = vec4(c, 1.0);
}`;var M=r=>r.usesGlow??r.glow!==null,J="::fx-screen",w=new WeakMap;function Q(r){let e=w.get(r);return e||(e={full:[],quarter:[],format:r.getContextAttributes?.()?.alpha===false?r.RGB8:r.RGBA8,copyChecked:false,users:new Set},w.set(r,e)),e}var V=1e4,ee=3,te=.99;function j(r,e,t,s){let n=r.createShader(e);if(!n)throw new Error(`${s}: could not create a shader`);if(r.shaderSource(n,t),r.compileShader(n),!r.getShaderParameter(n,r.COMPILE_STATUS)&&!r.isContextLost()){let o=r.getShaderInfoLog(n);throw r.deleteShader(n),new Error(`${s} failed to compile: ${o}`)}return n}function C(r,e,t){let s=j(r,r.VERTEX_SHADER,N,t),n=j(r,r.FRAGMENT_SHADER,e,t),o=r.createProgram();if(!o)throw new Error(`${t}: could not create a program`);if(r.attachShader(o,s),r.attachShader(o,n),r.linkProgram(o),r.deleteShader(s),r.deleteShader(n),!r.getProgramParameter(o,r.LINK_STATUS)&&!r.isContextLost())throw new Error(`${t} failed to link: ${r.getProgramInfoLog(o)}`);return {program:o,loc:new Map}}function l(r,e,t){return e.loc.has(t)||e.loc.set(t,r.getUniformLocation(e.program,t)),e.loc.get(t)}function Y(r){return Array.isArray(r)||r!==null&&typeof r=="object"?Symbol.for("expr"):r}function re(r){if(r===void 0)return  true;if(typeof r!="string")return  false;let e=r.trim().toLowerCase();if(e==="transparent")return  false;let t=/^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/.exec(e);if(t)return t[1]!==void 0?t[1]==="f":t[2]==="ff";let s=/^(?:rgba|hsla)\((.*)\)$/.exec(e);if(s){let n=s[1].split(/[\s,/]+/).filter(Boolean);return !(parseFloat(n[3]??"1")<1)}return  true}function se(r,e,t=()=>false){let s=e$1(r),n=s.indexOf(e);if(n<0)return [];let o=u=>{let d=r.getLayer(u);return d?typeof d.is3D=="function"?d.is3D():d.type==="fill-extrusion":false},c=s.findIndex(o);if(c<0&&(c=s.length),n>=c)return [];let f=[];for(let u of s.slice(n+1,c)){let i=r.getLayer(u)?.type;if(i!=="fill"&&i!=="background"||r.getLayoutProperty(u,"visibility")==="none"||t(u))continue;let a=Y(r.getPaintProperty(u,`${i}-opacity`)),m=r.getPaintProperty(u,`${i}-pattern`),p=Y(r.getPaintProperty(u,`${i}-color`));m==null&&(a!==void 0&&a!==1||re(p)&&f.push(u));}return f}var U=class{status="pending";reason;id;before;stats={frames:0,draws:0,copies:0,lastPassMs:0,fencedFrames:0,fencedMs:0,width:0,height:0,targetWidth:0,targetHeight:0,placementOk:0};fence=false;checkErrors=false;errors=[];opaqueAbove=[];map;passes;custom;onAbsent;drawnByEffect;gl=null;programs=[];bright=null;blur=null;vao=null;pool=null;restoredAt;gate=null;listeners=[];constructor(e,t,s){this.map=e,this.id=t.id,this.before=t.before,this.passes=t.passes,this.drawnByEffect=t.drawnByEffect,this.onAbsent=s,this.custom={id:this.id,type:"custom",renderingMode:"2d",onAdd:(n,o)=>{this.join(o);},render:(n,o)=>this.render(n,o),onRemove:()=>this.freeGl()};}start(){if(!c$1(this.map))return this.absent("the map uses the globe projection; screen passes are mercator-only");if(d$1(this.map))return this.absent("3D terrain is enabled; screen passes do not run over terrain");let e=()=>{if(this.status==="pending"&&(this.passes.some(t=>t.animated)&&(this.gate=new a(this.map.getContainer(),()=>{this.status==="active"&&this.map.triggerRepaint();})),this.on("styledata",()=>this.keepPlaced()),this.on("webglcontextlost",()=>this.onContextLost()),this.on("webglcontextrestored",()=>this.onContextRestored()),this.on("projectiontransition",()=>this.onEnvironmentChange()),this.on("terrain",()=>this.onEnvironmentChange()),this.status="active",this.install(),this.opaqueAbove=this.before?se(this.map,this.id,this.drawnByEffect):[],this.opaqueAbove.length>0)){let t=this.opaqueAbove.length;b$1(`[effects] screen pass before "${this.before}": ${this.opaqueAbove.map(s=>`"${s}"`).join(", ")} ${t===1?"is an opaque fill or background":"are opaque fills or backgrounds"} below the first 3D layer, which MapLibre draws before the pass whatever their order, so the pass processes ${t===1?"it":"them"} too. Name a layer below ${t===1?"it":"them"} as before:, or keep only translucent layers (symbols, lines, circles) above it.`);}};if(this.map.isStyleLoaded())e();else {let t=()=>{this.map.isStyleLoaded()&&(this.map.off("idle",t),e());};this.map.on("idle",t),this.map.triggerRepaint();}}on(e,t){this.map.on(e,t),this.listeners.push([e,t]);}install(){let e=this.map;e.getLayer(this.id)||e.addLayer(this.custom,this.before&&e.getLayer(this.before)?this.before:void 0),this.keepPlaced();}keepPlaced(){if(this.status!=="active")return;let e=this.map;if(!e.getLayer(this.id))return;let t=e$1(e),s=t.indexOf(this.id);this.before&&e.getLayer(this.before)?t[s+1]!==this.before&&e.moveLayer(this.id,this.before):t.slice(s+1).every(c=>c.startsWith(J))||e.moveLayer(this.id);let n=e$1(e),o=n.indexOf(this.id);this.stats.placementOk=o>=0&&(!(this.before&&e.getLayer(this.before))||n[o+1]===this.before)?1:0;}uninstall(){try{this.map.getLayer(this.id)&&this.map.removeLayer(this.id);}catch{}}absent(e){this.status==="absent"||this.status==="detached"||(this.reason=e,this.status="absent",this.teardown(),this.onAbsent(e));}onEnvironmentChange(){let e=!c$1(this.map)||d$1(this.map);e&&this.status==="active"?(this.status="suspended",this.uninstall()):!e&&this.status==="suspended"&&(this.status="active",this.install());}onContextLost(){this.dropHandles();let e=this.gl?w.get(this.gl):void 0;e&&(e.full=[],e.quarter=[],e.copyChecked=false),this.restoredAt!==void 0&&performance.now()-this.restoredAt<V&&this.absent(`the WebGL context was lost again within ${V/1e3} s of a restore; the passes stay off so they cannot lose it again`);}onContextRestored(){if(this.status==="absent"||this.status==="detached")return;this.restoredAt=performance.now();let e=()=>{if(!(this.status!=="active"||this.map.getLayer(this.id))){if(!this.map.isStyleLoaded()){this.map.once("idle",e),this.map.triggerRepaint();return}this.install();}};e();}initGl(e){this.programs=this.passes.map(t=>C(e,q(t.fragment,t.uniforms,M(t)),`screen effect "${t.type}"`)),this.passes.some(M)&&(this.bright=C(e,z,"screen glow (bright pass)"),this.blur=C(e,H,"screen glow (blur)")),this.vao=e.createVertexArray();}join(e){return this.pool&&this.gl===e?this.pool:(this.leave(),this.gl=e,this.pool=Q(e),this.pool.users.add(this),this.pool)}leave(){let e=this.pool,t=this.gl;if(this.pool=null,!(!e||!t)&&(e.users.delete(this),!(e.users.size>0))){if(!t.isContextLost())for(let s of [...e.full,...e.quarter])t.deleteTexture(s.tex),t.deleteFramebuffer(s.fbo);w.delete(t);}}target(e,t,s,n,o,c){let f=t[s];if(f&&f.w===n&&f.h===o)return f;f&&(e.deleteTexture(f.tex),e.deleteFramebuffer(f.fbo));let u=e.createTexture();e.bindTexture(e.TEXTURE_2D,u),e.texStorage2D(e.TEXTURE_2D,1,c,n,o),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE);let d=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,d),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,u,0);let i=e.checkFramebufferStatus(e.FRAMEBUFFER);if(i!==e.FRAMEBUFFER_COMPLETE&&!e.isContextLost())throw new Error(`the screen pass's framebuffer is incomplete (0x${i.toString(16)})`);let a={tex:u,fbo:d,w:n,h:o};return t[s]=a,a}draw(e,t,s,n){e.bindFramebuffer(e.FRAMEBUFFER,t),e.viewport(0,0,s,n),e.drawArrays(e.TRIANGLES,0,3),this.stats.draws++;}sweep(e,t){if(this.checkErrors)for(let s=e.getError(),n=0;s!==e.NO_ERROR&&n<8;s=e.getError(),n++)this.errors.push(`${t}: 0x${s.toString(16)}`);}setUniforms(e,t,s){for(let n of s){let o=l(e,t,n.name);o&&(n.type==="float"?e.uniform1f(o,n.value[0]):n.type==="bool"?e.uniform1i(o,n.value[0]):n.type==="vec2"?e.uniform2fv(o,n.value):n.type==="vec3"?e.uniform3fv(o,n.value):e.uniform4fv(o,n.value));}}glow(e,t,s,n){let o=Math.max(1,Math.ceil(s.w/4)),c=Math.max(1,Math.ceil(s.h/4)),f=this.target(e,t.quarter,0,o,c,e.RGBA8),u=this.target(e,t.quarter,1,o,c,e.RGBA8),d=Math.min(Math.max(n.threshold,0),te),i=Math.min(Math.max(n.radius,0),ee),a=this.bright;e.useProgram(a.program),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,s.tex),e.uniform1i(l(e,a,"u_fx_frame"),0),e.uniform2f(l(e,a,"u_fx_texel"),1/s.w,1/s.h),e.uniform1f(l(e,a,"u_fx_threshold"),d),this.draw(e,f.fbo,o,c);let m=this.blur;return e.useProgram(m.program),e.uniform1i(l(e,m,"u_fx_frame"),0),e.uniform2f(l(e,m,"u_fx_texel"),1/o,1/c),e.bindTexture(e.TEXTURE_2D,f.tex),e.uniform2f(l(e,m,"u_fx_dir"),i,0),this.draw(e,u.fbo,o,c),e.bindTexture(e.TEXTURE_2D,u.tex),e.uniform2f(l(e,m,"u_fx_dir"),0,i),this.draw(e,f.fbo,o,c),f}render(e,t){if(this.status!=="active")return;if(Array.isArray(t)||ArrayBuffer.isView(t)){setTimeout(()=>this.absent("maplibre-gl 5 or later is required"));return}let s=this.join(e);if(this.programs.length===0)try{this.initGl(e);}catch(h){let x=h instanceof Error?h.message:String(h);setTimeout(()=>this.absent(x));return}let n=this.fence?new Uint8Array(4):null;n&&e.readPixels(0,0,1,1,e.RGBA,e.UNSIGNED_BYTE,n);let o=performance.now();this.sweep(e,"entry (MapLibre's own)");let c=e.getParameter(e.FRAMEBUFFER_BINDING),f$1=e.getParameter(e.VIEWPORT),u=e.drawingBufferWidth,d=e.drawingBufferHeight,[i,a]=g(u,d,f(this.map));(i!==u||a!==d)&&this.multisampled(e,s,c)&&([i,a]=[u,d]);let m=i!==u||a!==d;this.stats.width=u,this.stats.height=d,this.stats.targetWidth=i,this.stats.targetHeight=a;let p,b;try{p=this.target(e,s.full,0,i,a,s.format),b=this.passes.length>1?this.target(e,s.full,1,i,a,s.format):null;}catch(h){e.bindFramebuffer(e.FRAMEBUFFER,c);let x=h instanceof Error?h.message:String(h);setTimeout(()=>this.absent(x));return}if(e.bindFramebuffer(e.FRAMEBUFFER,c),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,p.tex),!s.copyChecked)for(let h=0;h<8&&e.getError()!==e.NO_ERROR;h++);if(m?(e.disable(e.SCISSOR_TEST),e.colorMask(true,true,true,true),e.bindFramebuffer(e.READ_FRAMEBUFFER,c),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,p.fbo),e.blitFramebuffer(0,0,u,d,0,0,i,a,e.COLOR_BUFFER_BIT,e.LINEAR),e.bindFramebuffer(e.FRAMEBUFFER,c)):e.copyTexSubImage2D(e.TEXTURE_2D,0,0,0,0,0,u,d),!s.copyChecked){let h=e.getError();if(h!==e.NO_ERROR&&!e.isContextLost()){e.bindTexture(e.TEXTURE_2D,null),e.bindFramebuffer(e.FRAMEBUFFER,c);let x=`the screen pass could not copy the drawn frame (GL error 0x${h.toString(16)})`;setTimeout(()=>this.absent(x));return}s.copyChecked=true;}this.stats.copies++,this.sweep(e,"copy"),e.disable(e.DEPTH_TEST),e.depthMask(false),e.disable(e.STENCIL_TEST),e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.SCISSOR_TEST),e.colorMask(true,true,true,true),e.bindVertexArray(this.vao);let g$1=this.gate?this.gate.time():0;this.follow();let y=(this.map.getPixelRatio?.()??1)*(i/u),T=1,v=p;this.passes.forEach((h,x)=>{let S=x===this.passes.length-1,A=S?null:v===p?b:p;h.block>0&&(T=b$2(h.block,y));let G=h.glow&&M(h)?this.glow(e,s,v,h.glow):null,_=this.programs[x];e.useProgram(_.program),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,v.tex),e.uniform1i(l(e,_,"u_fx_frame"),0),G&&(e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,G.tex),e.uniform1i(l(e,_,"u_fx_glow"),1),e.activeTexture(e.TEXTURE0)),e.uniform2f(l(e,_,"u_fx_size"),i,a),e.uniform2f(l(e,_,"u_fx_pixel_scale"),S?i/u:1,S?a/d:1),e.uniform1f(l(e,_,"u_fx_time"),g$1),e.uniform1f(l(e,_,"u_fx_block"),T),this.setUniforms(e,_,h.uniforms),S?this.draw(e,c,u,d):this.draw(e,A.fbo,i,a),this.sweep(e,`pass ${h.type}`),A&&(v=A);}),e.bindVertexArray(null),e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,null),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,null),e.bindFramebuffer(e.FRAMEBUFFER,c),e.viewport(f$1[0],f$1[1],f$1[2],f$1[3]),this.stats.frames++,n&&(e.readPixels(0,0,1,1,e.RGBA,e.UNSIGNED_BYTE,n),this.stats.fencedFrames++),this.stats.lastPassMs=performance.now()-o,n&&(this.stats.fencedMs+=this.stats.lastPassMs),this.sweep(e,"exit"),this.gate?.running&&this.map.triggerRepaint();}multisampled(e,t,s){return s!==null?Number(e.getParameter(e.SAMPLES)??0)>0:(t.samples??=Number(e.getParameter(e.SAMPLES)??0),t.samples>0)}dropHandles(){this.programs=[],this.bright=null,this.blur=null,this.vao=null;}freeGl(){let e=this.gl;if(e&&!e.isContextLost()){for(let t of [...this.programs,this.bright,this.blur])t&&e.deleteProgram(t.program);this.vao&&e.deleteVertexArray(this.vao);}this.dropHandles(),this.leave();}follow(){let e;for(let t of this.passes)if(t.at){e??=c(this.map);try{let s=t.at(e);t.uniforms=s.uniforms,t.glow=s.glow,t.block=s.block;}catch(s){b$1(`[effects] screen pass "${t.type}" keeps its last params at zoom ${e.toFixed(2)} (${s instanceof Error?s.message:String(s)}).`);}}}blockAt(e){let t=0;for(let s of this.passes){let n=s.block;if(s.at)try{n=s.at(e).block;}catch{}n>0&&(t=n);}return t}get types(){return this.passes.map(e=>e.type)}animation(){return this.gate?.snapshot()??null}teardown(){this.gate?.dispose(),this.gate=null;for(let[e,t]of this.listeners)this.map.off(e,t);this.listeners.length=0,this.uninstall();}detach(){if(this.status==="detached")return;let e=this.status==="absent";this.status="detached",e||this.teardown();}};function Z(r,e,t){let s=new U(r,e,t);return s.start(),s}var ne=0;function oe(r){let e=NaN,t;return s=>(s!==e&&(t=r(s),e=s),t)}function ie(r,e$1,t,s=0){let n=r.type,o=t.getScreen(n);if(!o)return null;let{type:c,before:f,...u}=r;try{let d=b(o.params,u),i=b=>{let g=Object.entries(o.uniforms?.(b)??{}).map(([T,v])=>e(n,T,v)),y=o.block?.(b);return {uniforms:g,glow:o.glow?.(b)??null,block:typeof y=="number"&&y>0?y:0}},a=d.at(s),m=typeof o.animated=="function"?o.animated(a):o.animated===!0,p=i(a);return {before:typeof f=="string"?f:void 0,pass:{type:n,fragment:o.fragment,...p,usesGlow:d.dynamic?!!o.glow:p.glow!==null,animated:m===!0,...d.dynamic?{at:oe(b=>i(d.at(b)))}:{}}}}catch(d){return b$1(`[effects] screen pass ${e$1} ("${n}") is not drawn (${d instanceof Error?d.message:String(d)}).`),null}}function ae(r,e){let t=new Map;for(let{before:s,pass:n}of r){let o=s;o!==void 0&&!e(o)&&(b$1(`[effects] screen pass "${n.type}": before layer "${o}" is not in the map; the pass runs over the whole frame.`),o=void 0);let c=o??"",f=t.get(c)??{before:o,passes:[]};f.passes.push(n),t.set(c,f);}return [...t.values()]}function fe(r){return {id:r.id,before:r.before,types:r.types,get active(){return r.status==="active"||r.status==="pending"},get reason(){return r.reason},stats:r.stats,get opaqueAbove(){return r.opaqueAbove},debug:{fence:e=>{r.fence=e;},checkErrors:e=>{r.checkErrors=e;},errors:()=>[...r.errors],animation:()=>r.animation()}}}function Te(r,e,t,s,n){let o=c(r),c$1=e.map(({block:i,index:a})=>ie(i,a,t,o)).filter(i=>i!==null),f=[],u=false,d$1=new Promise(i=>{let a=()=>{r.isStyleLoaded()&&(r.off("idle",a),i());};if(r.isStyleLoaded())return i();r.on("idle",a),r.triggerRepaint();}).then(()=>{u||(f=ae(c$1,i=>!!r.getLayer(i)).map(i=>Z(r,{id:`::fx-screen-${ne++}`,...i,drawnByEffect:n},s)),d(r,()=>{let i=c(r),a=0;for(let m of f){if(m.status!=="active"&&m.status!=="pending")continue;let p=m.blockAt(i);p>0&&(a=p);}return a}),r.triggerRepaint());});return {passes:c$1.length,get layers(){return f},get screen(){return f.map(fe)},ready:()=>d$1.then(()=>new Promise(i=>{let a=()=>{if(u||f.every(m=>m.status!=="pending"))return i();r.once("idle",a),r.triggerRepaint();};a();})),detach(){if(!u){u=true;for(let i of f)i.detach();f=[],d(r,null);}}}}export{Te as attachScreen,ae as groupPasses,ie as resolvePass};
