// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml
function C(e){let t=Object.entries(e??{}),o=t.filter(([,a])=>a.type==="color").length,r=0,n=o*4;return {slots:t.map(([a,s],c)=>{let l=s.type==="color"?4:1,i=l===4?4*r++:n++;return {name:a,type:s.type,channel:i,size:l,bit:c,...s.type==="category"?{values:s.values}:{}}}),channels:n,texels:1+Math.ceil(n/4)}}var _=class{constructor(t,o){this.data=t;this.texels=o;}tex=null;dirtyRows=null;get rows(){return this.data.length/(4*256)}get pending(){return this.dirtyRows!==null}hash(t){return this.data[t*this.texels*4]}promoted(t){return this.data[t*this.texels*4+2]===1}setHash(t,o){let r=t*this.texels*4;if(r>=this.data.length||this.data[r]===o)return;this.data[r]=o;let n=Math.floor(r/(4*256));this.dirtyRows=this.dirtyRows?[Math.min(this.dirtyRows[0],n),Math.max(this.dirtyRows[1],n)]:[n,n];}upload(t){this.tex=t.createTexture(),t.bindTexture(t.TEXTURE_2D,this.tex),x(t),t.texImage2D(t.TEXTURE_2D,0,t.RGBA32F,256,this.rows,0,t.RGBA,t.FLOAT,this.data),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,t.NEAREST),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.NEAREST),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),this.dirtyRows=null;}flush(t){if(!this.dirtyRows||!this.tex)return  false;let[o,r]=this.dirtyRows;return t.bindTexture(t.TEXTURE_2D,this.tex),x(t),t.texSubImage2D(t.TEXTURE_2D,0,0,o,256,r-o+1,t.RGBA,t.FLOAT,this.data,o*256*4),this.dirtyRows=null,true}free(t){t&&this.tex&&t.deleteTexture(this.tex),this.tex=null;}};function x(e){e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,false),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false),e.pixelStorei(e.UNPACK_ALIGNMENT,4);}var p=[["vec2","uv"],["vec2","faceSize"],["vec3","normal"],["float","diffuse"],["float","height"],["bool","isRoof"],["vec2","screen"],["float","time"],["vec3","world"],["vec3","sun"],["float","lit"],["float","feature"],["vec3","camera"],["float","edge"],["float","along"],["float","across"],["float","width"],["float","block"]],m=[["EffectAttributes","attr"],["EffectPresence","has"]];var g=/^[A-Za-z_][A-Za-z0-9_]*$/,E=/^(gl_|fx_|u_fx_)/,R=new RegExp("^(?:[ibuhdf]?vec[234]|mat[234](?:x[234])?|[iu]?image(?:[123]D|Cube|Buffer|[12]DArray)|[iu]?sampler(?:[123]D|Cube|2DRect|Buffer|2DMS|[12]DArray|2DMSArray)|sampler(?:[12]D|Cube|2DRect|[12]DArray)Shadow|sampler3DRect|const|uniform|layout|centroid|flat|smooth|break|continue|do|for|while|switch|case|default|if|else|in|out|inout|float|int|void|bool|true|false|invariant|discard|return|uint|lowp|mediump|highp|precision|struct|attribute|varying|coherent|volatile|restrict|readonly|writeonly|resource|atomic_uint|noperspective|patch|sample|subroutine|common|partition|active|asm|class|union|enum|typedef|template|this|goto|inline|noinline|public|static|extern|external|interface|long|short|double|half|fixed|unsigned|superp|input|output|filter|sizeof|cast|namespace|using)$|__");function h(e){let t=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(e.trim());if(!t)return null;let o=t[1];o.length===3&&(o=o.replace(/./g,n=>n+n));let r=parseInt(o,16);return [(r>>16&255)/255,(r>>8&255)/255,(r&255)/255]}function w(e,t){if(!g.test(t))throw new Error(`[effects] ${e}: "${t}" is not a valid GLSL identifier.`);if(E.test(t))throw new Error(`[effects] ${e}: "${t}" uses a reserved prefix (gl_, fx_, u_fx_ belong to the library).`);if(R.test(t))throw new Error(`[effects] ${e}: "${t}" is a reserved word in GLSL ES 3.00 (names containing "__" are too); the shader would not compile \u2014 choose another name.`)}var d=64;function F(e,t,o){if(w(e,t),typeof o=="number")return {name:t,type:"float",value:[o]};if(typeof o=="boolean")return {name:t,type:"bool",value:[o?1:0]};if(typeof o=="string"){let r=h(o);if(!r)throw new Error(`[effects] ${e}: uniform "${t}" is the string ${JSON.stringify(o)}; only hex colors (#rgb, #rrggbb) convert to a uniform.`);return {name:t,type:"vec3",value:r}}if(Array.isArray(o)&&o.length>=2&&o.length<=4&&o.every(r=>typeof r=="number"))return {name:t,type:`vec${o.length}`,value:[...o]};if(Array.isArray(o)&&o.length>=1&&o.every(r=>typeof r=="string")){if(o.length>d)throw new Error(`[effects] ${e}: uniform "${t}" lists ${o.length} colors; a list uniform takes at most ${d} colors.`);let r=o.map(h),n=r.indexOf(null);if(n>=0)throw new Error(`[effects] ${e}: uniform "${t}" entry ${n} is ${JSON.stringify(o[n])}; a list uniform takes hex colors (#rgb, #rrggbb).`);return {name:t,type:"vec3",value:r.flatMap(f=>f),length:r.length}}throw new Error(`[effects] ${e}: uniform "${t}" has an unsupported value ${JSON.stringify(o)} (use a number, boolean, hex color, a 2\u20134 number array, or a list of hex colors).`)}function A(e,t){return t&&t.slots.length?t.texels:/\.(feature|attr|has)\b/.test(e)?1:0}function S(e,t){if(!e)return {inputs:"",outputs:"",body:""};let o=Array.from({length:e},(r,n)=>n);return {inputs:`layout(location = ${t}) in uint a_fidx;
uniform highp sampler2D u_fx_table;
`,outputs:o.map(r=>`flat out vec4 fx_v_t${r};`).join(`
`),body:`  int fx_row = int(a_fidx) * ${e};
`+o.map(r=>`  fx_v_t${r} = texelFetch(u_fx_table, ivec2((fx_row + ${r}) % ${256}, (fx_row + ${r}) / ${256}), 0);
`).join("")}}function $(e=0){let{inputs:t,outputs:o,body:r}=S(e,5);return `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_posz;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec2 a_fh;
layout(location = 3) in vec2 a_nrm;
layout(location = 4) in float a_facew;
${t}uniform mat4 u_fx_matrix;   // tile units (x, y) + metres (z) -> clip
uniform float u_fx_unit;    // tile units per position unit (1 / posScale)
uniform float u_fx_zt;      // zoom interpolation factor between the two heights
uniform float u_fx_zex;     // heightScale
uniform float u_fx_mpu;     // metres per tile unit
uniform vec2 u_fx_origin;   // tile's north-west corner, metres from the anchor (x east, y north)
invariant gl_Position;      // the depth prepass and the colour pass must agree exactly
out vec2 fx_v_uv;
out vec2 fx_v_face;
out vec3 fx_v_normal;
out float fx_v_diffuse;
out vec3 fx_v_world;
out float fx_v_roof;
out vec3 fx_v_edge;
${o}
// Tangram crosshatch's lights, fixed in a north-up world frame: a
// directional light (-0.2, -0.7, 0.5) and a point light south of and above
// the scene (0, -1, 1), both pre-normalized.
const vec3 FX_LD = vec3(-0.2264554, -0.7925939, 0.5661385);
const vec3 FX_LP = vec3(0.0, -0.7071068, 0.7071068);
void main() {
  vec2 pos = a_posz.xy * u_fx_unit;
  float z = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  bool roof = a_nrm.x == 0.0 && a_nrm.y == 0.0;
  vec3 n = roof ? vec3(0.0, 0.0, 1.0) : vec3(normalize(a_nrm), 0.0);
  fx_v_normal = n;
  fx_v_diffuse = max(0.0, dot(n, FX_LD)) + 0.5 * max(0.0, dot(n, FX_LP));
  fx_v_uv = roof ? vec2(0.5) : a_uv;
  fx_v_face = vec2(roof ? 0.0 : a_facew, mix(a_fh.x, a_fh.y, u_fx_zt) * u_fx_zex);
  fx_v_roof = roof ? 1.0 : 0.0;
  // roofs: distances to the triangle's three edge lines, metres (walls: 0)
  fx_v_edge = roof ? vec3(a_uv * 1024.0, a_facew) : vec3(0.0);
  fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, z);
${r}  gl_Position = u_fx_matrix * vec4(pos, z, 1.0);
}`}var M=$(0),O=`#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posz;
uniform mat4 u_fx_matrix;
uniform float u_fx_unit;
uniform float u_fx_zt;
uniform float u_fx_zex;
invariant gl_Position;
void main() {
  vec2 pos = a_posz.xy * u_fx_unit;
  float z = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  gl_Position = u_fx_matrix * vec4(pos, z, 1.0);
}`,B=`#version 300 es
precision highp float;
out vec4 fx_fragColor;
void main() { fx_fragColor = vec4(0.0); }`,L={number:"float",category:"float",color:"vec4"};function D(e){if(!e||e.slots.length===0)return "";let t=e.slots.map(r=>`  ${L[r.type]} ${r.name};`).join(`
`),o=e.slots.map(r=>`  bool ${r.name};`).join(`
`);return `struct EffectAttributes {
${t}
};
struct EffectPresence {
${o}
};
`}var v=([e,t])=>`  ${e} ${t};
`,N=p.map(v).join(""),U=m.map(v).join("");function b(e){let t=!!e&&e.slots.length>0;return `${D(e)}struct EffectInput {
${N}${t?U:""}};

float fx_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Smooth value noise in [0, 1].
float fx_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fx_hash(i), fx_hash(i + vec2(1.0, 0.0)), u.x),
             mix(fx_hash(i + vec2(0.0, 1.0)), fx_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fx_tonal_cell(sampler2D atlas, float b, vec2 st, vec2 dx, vec2 dy) {
  vec2 p = fract(vec2(floor(b * 9.0) / 3.0, floor(b * 3.0) / 3.0) + st);
  return textureGrad(atlas, vec2(p.x, 1.0 - p.y), dx, dy).a;
}

// Tonal lookup in a 3x3 atlas of 9 ink densities (Tangram's hatch atlas):
// the ink coverage (0 = paper, 1 = ink) for a brightness in [0, 1], blended
// between the two nearest tones. The mip level follows the MINOR derivative
// axis, so strokes on long thin faces don't smear (cheap anti-aliasing;
// hardware anisotropy costs ~3x in software GL).
float fx_tonal(sampler2D atlas, vec2 uv, float brightness) {
  vec2 st = fract(uv) / 3.0;
  vec2 dx = dFdx(uv / 3.0), dy = dFdy(uv / 3.0);
  float lx = length(dx), ly = length(dy);
  float k = min(lx, ly) / max(max(lx, ly), 1e-8);
  dx *= k; dy *= k;
  brightness = clamp(brightness, 0.0, 0.9999999);
  float lower = clamp(brightness - 0.111111111, 0.0, 1.0);
  return mix(fx_tonal_cell(atlas, brightness, st, dx, dy),
             fx_tonal_cell(atlas, lower, st, dx, dy),
             1.0 - fract(brightness * 9.0));
}

// Distance in pixels to the nearest face edge: left, right and top always;
// the bottom edge too when \`bottom\` is true.
float fx_edge_px(vec2 uv, bool bottom) {
  vec2 fw = max(fwidth(uv), vec2(1e-5));
  float d = min(min(uv.x, 1.0 - uv.x) / fw.x, (1.0 - uv.y) / fw.y);
  return bottom ? min(d, uv.y / fw.y) : d;
}

// Anti-aliased face outline of about \`widthPx\` pixels (1 = on the line).
float fx_outline(vec2 uv, float widthPx) {
  return 1.0 - smoothstep(widthPx - 0.4, widthPx + 0.4, fx_edge_px(uv, false));
}
`}var X=b(null);function I(e){return `uniform ${e.type} ${e.name}${e.length!==void 0?`[${e.length}]`:""};`}function k(e,t,o,r){let n=A(e,r),f=Array.from({length:n},(i,u)=>`flat in vec4 fx_v_t${u};`).join(`
`),a="xyzw",s=(r?.slots??[]).map(i=>{let u=`fx_v_t${1+(i.channel>>2)}`,y=i.size===4?u:`${u}.${a[i.channel&3]}`;return `  i.attr.${i.name} = ${y};
  i.has.${i.name} = (fx_presence & ${1<<i.bit}) != 0;`}).join(`
`),c=[...t.map(I),...o.map(i=>`uniform sampler2D ${i};`)].join(`
`),l=/\.screen\b/.test(e);return `#version 300 es
precision highp float;
precision highp int;
in vec2 fx_v_uv;
in vec2 fx_v_face;
in vec3 fx_v_normal;
in float fx_v_diffuse;
in vec3 fx_v_world;
in float fx_v_roof;
in vec3 fx_v_edge;
${f}
uniform float u_fx_time;
uniform vec3 u_fx_sun;
uniform vec3 u_fx_camera;
uniform float u_fx_block;
${c}
${b(r)}
out vec4 fx_fragColor;
vec4 effect_color(EffectInput i);
void main() {
  EffectInput i;
  i.uv = fx_v_uv;
  i.faceSize = fx_v_face;
  i.normal = fx_v_normal;
  i.diffuse = fx_v_diffuse;
  i.height = fx_v_world.z;
  i.isRoof = fx_v_roof > 0.5;
  i.screen = ${l?"gl_FragCoord.xy":"vec2(0.0)"};
  i.time = u_fx_time;
  i.world = fx_v_world;
  i.sun = u_fx_sun;
  i.lit = max(dot(fx_v_normal, u_fx_sun), 0.0);
  i.feature = ${n?"fx_v_t0.x":"0.0"};
  i.camera = u_fx_camera;
  i.edge = fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : 0.0;
  i.along = 0.0;
  i.across = 0.0;
  i.width = 0.0;
  i.block = max(u_fx_block, 1.0);
${s?`  int fx_presence = int(fx_v_t0.y);
${s}
`:""}  fx_fragColor = effect_color(i);
}
#line 1
${e}
`}export{C as a,_ as b,h as c,w as d,F as e,A as f,S as g,$ as h,M as i,O as j,B as k,b as l,X as m,I as n,k as o};
