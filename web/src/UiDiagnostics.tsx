import { useEffect, useState } from 'react';

type Reading={heapMiB:number|null;frames:number;p95FrameMs:number|null;longTasks:number;longTaskMs:number};
const initial:Reading={heapMiB:null,frames:0,p95FrameMs:null,longTasks:0,longTaskMs:0};
export default function UiDiagnostics(){
  const [reading,setReading]=useState(initial);
  useEffect(()=>{
    const frameGaps:number[]=[];let lastFrame=0,frame=0,longTasks=0,longTaskMs=0;
    const tick=(now:number)=>{if(lastFrame){frameGaps.push(now-lastFrame);if(frameGaps.length>300)frameGaps.shift();}
      lastFrame=now;frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);
    let observer:PerformanceObserver|null=null;
    if(PerformanceObserver.supportedEntryTypes?.includes('longtask')){
      observer=new PerformanceObserver(list=>{for(const entry of list.getEntries()){
        longTasks++;longTaskMs+=entry.duration;}});
      observer.observe({entryTypes:['longtask']});
    }
    const interval=window.setInterval(()=>{
      const memory=(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory;
      const sorted=frameGaps.slice().sort((a,b)=>a-b);
      setReading({heapMiB:memory?Math.round(memory.usedJSHeapSize/1048576):null,
        frames:frameGaps.length,p95FrameMs:sorted.length?Math.round(sorted[Math.ceil(sorted.length*.95)-1]):null,
        longTasks,longTaskMs:Math.round(longTaskMs)});
    },1000);
    return()=>{cancelAnimationFrame(frame);clearInterval(interval);observer?.disconnect();};
  },[]);
  return <output className="ui-diagnostics" aria-label="UI diagnostics">
    UI fixture · JS heap {reading.heapMiB===null?'unavailable':`${reading.heapMiB} MiB`}
    {' · '}frame p95 {reading.p95FrameMs===null?'unavailable':`${reading.p95FrameMs} ms`}
    {' · '}long tasks {reading.longTasks} ({reading.longTaskMs} ms)
    {' · '}sampled frames {reading.frames}
  </output>;
}
