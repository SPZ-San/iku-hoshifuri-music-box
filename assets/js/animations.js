(function(){
  if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const layer=document.querySelector(".constellation-layer");
  if(!layer)return;
  const designs={
    sagittarius:'<svg viewBox="0 0 260 170" role="presentation"><g class="constellation-lines"><path d="M22 94 L66 58 L112 72 L151 35 L204 56 L232 100 L184 128 L145 94 L96 132 L66 91 L22 94"/><path d="M112 72 L145 94 L184 128"/><path d="M151 35 L176 13 L204 56"/></g><g class="constellation-stars"><circle cx="22" cy="94" r="3.2"/><circle cx="66" cy="58" r="2.8"/><circle cx="112" cy="72" r="3.5"/><circle cx="151" cy="35" r="3.1"/><circle cx="204" cy="56" r="3.4"/><circle cx="232" cy="100" r="2.8"/><circle cx="184" cy="128" r="3.2"/><circle cx="145" cy="94" r="2.6"/><circle cx="96" cy="132" r="3"/><circle cx="66" cy="91" r="2.5"/><circle cx="176" cy="13" r="2.4"/></g></svg>',
    aquarius:'<svg viewBox="0 0 260 170" role="presentation"><g class="constellation-lines"><path d="M18 48 L56 30 L91 57 L128 39 L165 65 L205 45 L239 73"/><path d="M56 30 L72 91 L112 111 L150 91 L190 116 L225 103"/><path d="M91 57 L112 111"/><path d="M165 65 L150 91 L205 45"/></g><g class="constellation-stars"><circle cx="18" cy="48" r="2.7"/><circle cx="56" cy="30" r="3.1"/><circle cx="91" cy="57" r="3.4"/><circle cx="128" cy="39" r="2.8"/><circle cx="165" cy="65" r="3.3"/><circle cx="205" cy="45" r="3"/><circle cx="239" cy="73" r="2.7"/><circle cx="72" cy="91" r="2.6"/><circle cx="112" cy="111" r="3.2"/><circle cx="150" cy="91" r="2.9"/><circle cx="190" cy="116" r="3.1"/><circle cx="225" cy="103" r="2.5"/></g></svg>'
  };
  const slots=[{x:5,y:13},{x:68,y:12},{x:7,y:66},{x:68,y:67},{x:37,y:8},{x:37,y:72},{x:5,y:39},{x:70,y:39}];
  function distance(a,b){return Math.hypot((a.x-b.x)*innerWidth/100,(a.y-b.y)*innerHeight/100)}
  function chooseSlots(count){
    const shuffled=slots.slice().sort(()=>Math.random()-.5);
    if(count<2)return shuffled.slice(0,count);
    for(let i=0;i<shuffled.length;i++)for(let j=i+1;j<shuffled.length;j++){
      if(distance(shuffled[i],shuffled[j])>Math.min(innerWidth,innerHeight)*.48)return [shuffled[i],shuffled[j]];
    }
    return [slots[0],slots[3]];
  }
  function makeFigure(kind,slot){
    const figure=document.createElement("div");
    figure.className="constellation-figure";
    figure.style.left=slot.x+"%";figure.style.top=slot.y+"%";
    figure.innerHTML=designs[kind];layer.appendChild(figure);
    requestAnimationFrame(()=>figure.classList.add("is-visible"));
    window.setTimeout(()=>figure.remove(),9000);
  }
  function cycle(){
    layer.replaceChildren();
    const roll=Math.random();
    const count=roll<.34?0:roll<.67?1:2;
    const kinds=count===2?["sagittarius","aquarius"]:count===1?[Math.random()<.5?"sagittarius":"aquarius"]:[];
    const chosen=chooseSlots(count);
    kinds.forEach((kind,index)=>makeFigure(kind,chosen[index]));
    window.setTimeout(cycle,15000+Math.random()*17000);
  }
  window.setTimeout(cycle,5000+Math.random()*7000);
})();
