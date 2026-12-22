// Rota scheduler: fair rotation of doubles games across rounds, blocks and courts.
function rng(seed){var s=(seed>>>0)||1;return function(){s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};}
function shuffle(a,rand){for(var i=a.length-1;i>0;i--){var j=Math.floor(rand()*(i+1));var t=a[i];a[i]=a[j];a[j]=t;}return a;}
function pk(a,b){return a<b?a+"\u0001"+b:b+"\u0001"+a;}
function inc(m,k){m[k]=(m[k]||0)+1;}
export function cmpName(a,b){return a.localeCompare(b);}
export function slotList(st){var out=[],t=0;st.blocks.forEach(function(b,bi){var n=Math.floor(b.minutes/st.gameMin);for(var i=0;i<n;i++)out.push({block:bi,num:i,startMin:t+i*st.gameMin});t+=b.minutes;});return out;}
export function cleanNames(list){var seen={},out=[];list.forEach(function(n){n=String(n).replace(/\s+/g," ").trim();if(!n)return;var k=n.toLowerCase();if(seen[k])return;seen[k]=1;out.push(n);});return out;}
export function newStats(){return {games:{},expected:{},last:{},sits:{},present:{},partner:{},opp:{}};}
var OPP=[[0,2],[0,3],[1,2],[1,3]];
function addRound(S,r,idx){
  var playing=[].concat.apply([],r.courts),present=playing.concat(r.sit);
  var share=present.length?playing.length/present.length:0;
  present.forEach(function(p){S.expected[p]=(S.expected[p]||0)+share;inc(S.present,p);});
  playing.forEach(function(p){inc(S.games,p);S.last[p]=idx;});
  r.sit.forEach(function(p){inc(S.sits,p);});
  r.courts.forEach(function(c){inc(S.partner,pk(c[0],c[1]));inc(S.partner,pk(c[2],c[3]));OPP.forEach(function(x){inc(S.opp,pk(c[x[0]],c[x[1]]));});});
}
function courtCost(S,c){
  var cost=0,n;
  n=S.partner[pk(c[0],c[1])]||0;cost+=3*n*(n+1);
  n=S.partner[pk(c[2],c[3])]||0;cost+=3*n*(n+1);
  OPP.forEach(function(x){var m=S.opp[pk(c[x[0]],c[x[1]])]||0;cost+=m*(m+1)/2;});
  return cost;
}
var SPLITS=[[0,1,2,3],[0,2,1,3],[0,3,1,2]];
function makeRound(S,avail,courts,idx,rand){
  var nC=Math.max(0,Math.min(courts,Math.floor(avail.length/4))),slots=nC*4;
  var share=avail.length?slots/avail.length:0;
  var ranked=avail.map(function(p){return {p:p,s:(S.expected[p]||0)+share-(S.games[p]||0),w:idx-(p in S.last?S.last[p]:-1),r:rand()};})
    .sort(function(a,b){var d=b.s-a.s;if(Math.abs(d)>1e-9)return d;if(b.w!==a.w)return b.w-a.w;return a.r-b.r;});
  var chosen=ranked.slice(0,slots).map(function(x){return x.p;});
  var sit=ranked.slice(slots).map(function(x){return x.p;}).sort(cmpName);
  var best=[],bestCost=Infinity;
  for(var t=0;t<(nC?500:0);t++){
    var a=shuffle(chosen.slice(),rand),cost=0,cs=[];
    for(var c=0;c<nC;c++){
      var g=a.slice(c*4,c*4+4),bc=Infinity,bg=null;
      SPLITS.forEach(function(sp){var q=sp.map(function(i){return g[i];});var k=courtCost(S,q);if(k<bc){bc=k;bg=q;}});
      cost+=bc;cs.push(bg);
    }
    if(cost<bestCost){bestCost=cost;best=cs;}
    if(bestCost===0)break;
  }
  return {courts:best,sit:sit};
}
// opts.avail(i), opts.courts(i) and opts.rest(i), when given, say who is available and how many courts there are for round i
// (used by live sessions where players check in and out); otherwise each block's player list and courts are used.
export function regenerate(st,from,opts){
  opts=opts||{};
  var slots=slotList(st);
  from=Math.max(from||0,st.doneThrough+1,0);
  var kept=st.rounds.slice(0,Math.min(from,slots.length));
  var S=newStats();kept.forEach(function(r,i){addRound(S,r,i);});
  var rand=rng((st.seed||1)+kept.length*7919);
  var away={};(st.away||[]).forEach(function(n){away[n]=1;});
  for(var i=kept.length;i<slots.length;i++){
    var b=st.blocks[slots[i].block];
    var avail=opts.avail?cleanNames(opts.avail(i)):cleanNames(b.players).filter(function(p){return !away[p];});
    var courts=opts.courts?opts.courts(i):b.courts;
    // Players who asked to rest this round leave it entirely: they are not "sitting out", so they earn no catch-up games.
    var asked=opts.rest?cleanNames(opts.rest(i)):[];
    var resting=avail.filter(function(p){return asked.indexOf(p)>=0;});
    avail=avail.filter(function(p){return resting.indexOf(p)<0;});
    var r=makeRound(S,avail,courts,i,rand);r.block=slots[i].block;
    if(resting.length)r.rest=resting.sort(cmpName);
    kept.push(r);addRound(S,r,i);
  }
  st.rounds=kept;st.doneThrough=Math.min(st.doneThrough,kept.length-1);
  return st;
}
export function statsOf(rounds,upto){var S=newStats();rounds.forEach(function(r,i){if(upto==null||i<=upto)addRound(S,r,i);});return S;}

export function allPlayers(st){var s={};st.blocks.forEach(function(b){b.players.forEach(function(p){s[p]=1;});});st.rounds.forEach(function(r){r.courts.forEach(function(c){c.forEach(function(p){s[p]=1;});});r.sit.forEach(function(p){s[p]=1;});});return Object.keys(s).sort(cmpName);}
