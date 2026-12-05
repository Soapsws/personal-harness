import { useEffect,useMemo,useRef } from 'react';
import uPlot from 'uplot';

export default function QuotaPlot({samples}:{samples:Array<{at:string;sampleJson:string}>}) {
  const host=useRef<HTMLDivElement>(null);
  const series=useMemo(()=>{
    const reported=samples.map(row=>({at:Date.parse(row.at)/1000,sample:JSON.parse(row.sampleJson)}))
      .filter(row=>row.sample.kind==='account_quota' && row.sample.windows?.length);
    const id=reported[0]?.sample.windows[0].id as string | undefined;
    return {id,points:reported.reverse().flatMap(row=>{
      const window=row.sample.windows.find((item:{id:string})=>item.id===id);
      return window?[{at:row.at,used:window.usedPercent as number}]:[];
    })};
  },[samples]);
  useEffect(()=>{
    if(!host.current || series.points.length<2)return;
    const element=host.current;
    const chart=new uPlot({width:Math.max(200,element.clientWidth),height:130,
      scales:{x:{time:true},y:{range:[0,100]}},axes:[{stroke:'#829caf',grid:{stroke:'#263a4a'}},
        {stroke:'#829caf',grid:{stroke:'#263a4a'},values:(_u,values)=>values.map(value=>`${value}%`)}],
      series:[{}, {label:`${series.id} used`,stroke:'#4dc4cf',width:2,fill:'rgba(77,196,207,.08)'}]},
      [series.points.map(row=>row.at),series.points.map(row=>row.used)],element);
    const resize=new ResizeObserver(()=>chart.setSize({width:Math.max(200,element.clientWidth),height:130}));
    resize.observe(element);
    return ()=>{resize.disconnect();chart.destroy();};
  },[series]);
  return series.points.length>=2?<div className="quota-plot" ref={host} aria-label={`Reported ${series.id} quota use over time`}/>:
    <p className="muted">Quota trend unavailable; at least two reported samples are needed.</p>;
}
