// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml
var b=8,s=4,c="#1a1f2e",A=.45,_="::fx-shadows";function D(a){let[m,u,r]=a;if(!(r>1e-6))return null;let n=-m/r,o=-u/r,e=Math.hypot(n,o);e>8&&(n*=8/e,o*=8/e);let t=Math.min(1,4/e);return {k:[n,o],length:e,coverage:t*t*(3-2*t)}}export{b as a,s as b,c,A as d,_ as e,D as f};
