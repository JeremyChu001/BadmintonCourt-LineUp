// Player pieces: a coloured pawn with a hat and glasses, one distinct look per player.
import {allPlayers} from "./scheduler.js";
export var COLS=["#e5484d","#2f6fed","#f5c400","#8e4ec6","#f76b15","#4cc3ff","#e93d82","#f4f4f4","#1f2a44","#8d5a3b"];
export const NLOOKS=210;
function lum(hex){var n=parseInt(hex.slice(1),16);return (0.299*(n>>16)+0.587*((n>>8)&255)+0.114*(n&255))/255;}
export function ensureLooks(st){var L=st.looks||(st.looks={}),used={};Object.keys(L).forEach(function(k){used[L[k]]=1;});
  allPlayers(st).forEach(function(p){if(L[p]==null){var i=0;while(used[i])i++;L[p]=i;used[i]=1;}});return st;}
// A look is stored as one number. Below 1000: an automatic look (colour, hat and glasses cycle together).
// 1000 and up: a look someone made themselves, any colour, hat, hat colour and eyes.
export var HATS=["No hat","Cap","Beanie","Top hat","Sweatband","Bucket hat","Crown"];
export var EYES=["Dots","Round glasses","Sunglasses"];
export function decodeLook(i){i=+i||0;if(i>=1000){var v=i-1000;return {c:v%10,hat:Math.floor(v/10)%7,gl:Math.floor(v/70)%3,hc:Math.floor(v/210)%10,own:true};}
  return {c:i%10,hat:i%7,gl:i%3,hc:(i+3)%10,own:false};}
export function encodeLook(k){return 1000+(k.c%10)+10*(k.hat%7)+70*(k.gl%3)+210*(k.hc%10);}
function lookOf(n,looks){var L=looks||{},k=decodeLook(L[n]!=null?L[n]:0);return {c:COLS[k.c],hat:k.hat,gl:k.gl,hc:COLS[k.hc],own:k.own};}
export function piece(n,size,looks){
  var k=lookOf(n,looks),c=k.c,dark=lum(c)<0.45,line=dark?"#ffffff":"#1b1b1b",out="#1d1a33",hc=(k.hc===c&&!k.own)?"#1b1b1b":k.hc;
  var s='<svg class="pc" width="'+Math.round(size*24/28)+'" height="'+size+'" viewBox="0 0 24 28" aria-hidden="true">';
  s+='<path d="M4.5 27.5c0-6.5 3.2-9.5 7.5-9.5s7.5 3 7.5 9.5z" fill="'+c+'" stroke="'+out+'" stroke-width="1.1"/>';
  s+='<circle cx="12" cy="11.5" r="6.2" fill="'+c+'" stroke="'+out+'" stroke-width="1.1"/>';
  if(k.gl===0)s+='<circle cx="9.6" cy="11.6" r=".95" fill="'+line+'"/><circle cx="14.4" cy="11.6" r=".95" fill="'+line+'"/>';
  else if(k.gl===1)s+='<g fill="none" stroke="'+line+'" stroke-width="1.1"><circle cx="9.4" cy="11.6" r="2.1"/><circle cx="14.6" cy="11.6" r="2.1"/><path d="M11.5 11.4h1"/></g><circle cx="9.4" cy="11.6" r=".7" fill="'+line+'"/><circle cx="14.6" cy="11.6" r=".7" fill="'+line+'"/>';
  else s+='<g fill="#111"><rect x="6.9" y="10.2" width="4.5" height="3" rx="1.2"/><rect x="12.6" y="10.2" width="4.5" height="3" rx="1.2"/></g><path d="M11.4 11h1.2" stroke="#111" stroke-width="1"/>';
  s+='<path d="M10.2 14.5q1.8 1.3 3.6 0" fill="none" stroke="'+line+'" stroke-width=".9" stroke-linecap="round"/>';
  var hs='fill="'+hc+'" stroke="'+out+'" stroke-width=".6"';
  if(k.hat===1)s+='<path d="M5.8 10a6.2 6.2 0 0 1 12.4 0z" '+hs+'/><rect x="12" y="8.8" width="9.5" height="2.2" rx="1.1" '+hs+'/>';
  else if(k.hat===2)s+='<path d="M5.8 9.6a6.2 6.2 0 0 1 12.4 0z" '+hs+'/><rect x="5.4" y="8" width="13.2" height="2.6" rx="1" '+hs+'/><circle cx="12" cy="3.4" r="1.9" '+hs+'/>';
  else if(k.hat===3)s+='<rect x="8" y=".6" width="8" height="6.4" rx=".5" fill="#1b1b1b" stroke="'+out+'" stroke-width=".6"/><rect x="4.6" y="6" width="14.8" height="2" rx="1" fill="#1b1b1b"/><rect x="8" y="4.6" width="8" height="1.3" fill="'+hc+'"/>';
  else if(k.hat===4)s+='<rect x="5.7" y="6.4" width="12.6" height="2.3" rx=".8" '+hs+'/><path d="M18 7.2l2.6-1.4M18 8.1l2.8.4" stroke="'+hc+'" stroke-width="1.2" stroke-linecap="round"/>';
  else if(k.hat===5)s+='<path d="M8.4 3.4h7.2l1.6 4.6H6.8z" '+hs+'/><rect x="3.8" y="7.3" width="16.4" height="2" rx="1" '+hs+'/>';
  else if(k.hat===6)s+='<path d="M6.9 8.2l.8-5.2 2.5 2.7L12 2l1.8 3.7 2.5-2.7.8 5.2z" fill="#f5c400" stroke="#8a6d00" stroke-width=".6"/>';
  return s+'</svg>';
}
// The next look not used by anyone else, starting after `after` (or from the first look).
export function freeLook(used, after) {
  var start = after == null ? -1 : after, i = start;
  do { i = (i + 1) % NLOOKS; } while (used[i] && i !== start);
  return i;
}

// A piece drawn straight from a look number (for the character maker).
export function pieceOf(look,size){return piece("\u0000",size,{"\u0000":look});}
