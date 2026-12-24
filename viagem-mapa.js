// Mapa colorido usado em /viagem e /viagem-ao-vivo (precisa do Leaflet carregado antes)
// dados: tr [[lat,lon,km/h]] (km/h -1 = trecho sem registro), rs [[lat,lon]] caminho que falta,
//        pr [{p,i,f}] paradas, ln [{p,i,f}] reducoes, et [{n,h,p}] proximas, ok [{n,h,p}] ja passadas, p posicao
const FAIXAS=[[20,'#d0021b','até 20 km/h'],[50,'#e87500','20 a 50'],[80,'#8e24aa','50 a 80'],[1e9,'#0057d9','acima de 80']];
const corVel=v=>FAIXAS.find(f=>v<f[0])[1];
const horaCurta=t=>new Date(t).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
const duracao=ms=>{const s=Math.round(ms/1000),m=Math.round(s/60);return s<60?s+' s':m>=60?Math.floor(m/60)+'h '+String(m%60).padStart(2,'0')+'min':m+' min'};
function legendaMapa(el){
  for(const [,c,t] of FAIXAS){const s=document.createElement('span'),i=document.createElement('i');i.style.cssText='display:inline-block;width:22px;height:6px;border-radius:3px;margin-right:5px;vertical-align:middle;box-shadow:0 0 0 1px #fff;background:'+c;s.style.whiteSpace='nowrap';s.append(i,t);el.append(s)}
}
function criaMapa(el,segue){
  const m=L.map(el,{preferCanvas:true,zoomSnap:.5}),cam=L.layerGroup().addTo(m);let modo=segue?'segue':'tudo',limites=null,pos=null,pronto=false;
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© colaboradores do OpenStreetMap'}).addTo(m);
  m.on('dragstart',()=>modo='livre');el.addEventListener('wheel',()=>modo='livre',{passive:true});el.addEventListener('touchmove',e=>{if(e.touches.length>1)modo='livre'},{passive:true});
  const txt=s=>{const d=document.createElement('div');d.textContent=s;return d};
  const bola=(p,r,cor,borda,t)=>{const c=L.circleMarker(p,{radius:r,color:borda,weight:3,fillColor:cor,fillOpacity:1}).addTo(cam);if(t)c.bindPopup(txt(t));return c};
  function enquadra(){
    if(modo==='tudo'&&limites&&limites.isValid())m.fitBounds(limites,{paddingTopLeft:[40,52],paddingBottomRight:[40,52],maxZoom:15,animate:false});
    else if(modo==='segue'&&pos)m.setView(pos,pronto?Math.max(m.getZoom(),12):14,{animate:false});
    pronto=true;
  }
  return{
    mostra(d){
      if(!d.p)return;pos=d.p;const aberto=cam.getLayers().some(l=>l.isPopupOpen&&l.isPopupOpen());
      if(aberto)return; // nao fecha o balao que a pessoa esta lendo
      cam.clearLayers();limites=L.latLngBounds([d.p]);
      const rs=d.rs||[],tr=d.tr||[];
      if(rs.length>1){L.polyline(rs,{color:'#444',weight:4,dashArray:'2 8'}).addTo(cam);limites.extend(rs)}
      if(tr.length>1){
        L.polyline(tr.map(q=>[q[0],q[1]]),{color:'#fff',weight:9}).addTo(cam);
        for(let i=1;i<tr.length;){
          const c=tr[i][2]<0?'':corVel(tr[i][2]),l=[tr[i-1].slice(0,2)];
          while(i<tr.length&&(tr[i][2]<0?'':corVel(tr[i][2]))===c)l.push(tr[i++].slice(0,2));
          L.polyline(l,c?{color:c,weight:6}:{color:'#777',weight:4,dashArray:'6 8'}).addTo(cam);
        }
        limites.extend(tr.map(q=>[q[0],q[1]]));
      }
      for(const k of d.ln||[])bola(k.p,5,'#ffd200','#1b1b1b','Redução às '+horaCurta(k.i)+', '+duracao(k.f-k.i));
      for(const k of d.pr||[])bola(k.p,9,'#d0021b','#fff','Parada das '+horaCurta(k.i)+' às '+horaCurta(k.f)+', '+duracao(k.f-k.i));
      for(const k of d.ok||[])if(k.p)bola(k.p,8,'#00583a','#fff',k.n+', passou às '+horaCurta(k.h));
      (d.et||[]).forEach((k,i)=>{if(!k.p)return;limites.extend(k.p);bola(k.p,8,'#fff','#00583a',k.n+', previsão '+horaCurta(k.h)).bindTooltip(txt(horaCurta(k.h)),{permanent:true,direction:i%2?'bottom':'top',offset:[0,i%2?8:-8]})});
      bola(d.p,11,'#00a3ff','#fff','Posição atual');
      if(modo!=='livre')enquadra();
    },
    tudo(){modo='tudo';enquadra()},segue(){modo='segue';pronto=false;enquadra()},ajusta(){m.invalidateSize();if(modo!=='livre')enquadra()}
  };
}
