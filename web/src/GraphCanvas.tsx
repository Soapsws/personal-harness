import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ReactFlow, Background, Controls, useNodesInitialized, type Node, type Edge, type ReactFlowInstance } from '@xyflow/react';

type GraphItem={nodeKey:string;kind:string;state:string;dependenciesJson:string};
type TaskItem={id:string;phase:string;state:string;parentId:string|null};
const dependencies=(item:GraphItem):string[]=>{try{const value:unknown=JSON.parse(item.dependenciesJson);
  return Array.isArray(value)?value.filter((key):key is string=>typeof key==='string'):[];
}catch{return [];}};
function FitMeasuredNodes({scheduleFit}:{scheduleFit:()=>void}) {
  const ready=useNodesInitialized();
  useEffect(()=>{if(ready)scheduleFit();},[ready,scheduleFit]);
  return null;
}
export default function GraphCanvas({tasks,graph,runId,runState,selectedKey,onSelect}:{tasks:TaskItem[];graph:GraphItem[];
  runId:string|null;runState:string|null;
  selectedKey:string|null;onSelect:(key:string)=>void}) {
  const container=useRef<HTMLDivElement>(null),flow=useRef<ReactFlowInstance<Node,Edge>|null>(null);
  const fitFrame=useRef(0);
  const scheduleFit=useCallback(()=>{cancelAnimationFrame(fitFrame.current);
    fitFrame.current=requestAnimationFrame(()=>{fitFrame.current=requestAnimationFrame(()=>{
      void flow.current?.fitView({duration:0});});});},[]);
  useEffect(()=>{if(!container.current)return;
    const observer=new ResizeObserver(scheduleFit);observer.observe(container.current);
    return()=>{observer.disconnect();cancelAnimationFrame(fitFrame.current);};},[scheduleFit]);
  const {nodes,edges}=useMemo(()=>{
    if(graph.length){
      const byKey=new Map(graph.map(item=>[item.nodeKey,item]));
      const depths=new Map<string,number>(),visiting=new Set<string>();
      const depth=(key:string):number=>{if(depths.has(key))return depths.get(key)!;
        if(visiting.has(key))return 0;visiting.add(key);
        const level=Math.max(0,...dependencies(byKey.get(key)!).filter(dep=>byKey.has(dep)).map(dep=>depth(dep)+1));
        visiting.delete(key);depths.set(key,level);return level;};
      graph.forEach(item=>depth(item.nodeKey));
      const layerIndex=new Map<number,number>();
      const nodes:Node[]=graph.map(item=>{const layer=depths.get(item.nodeKey)??0;
        const index=layerIndex.get(layer)??0;layerIndex.set(layer,index+1);return {id:item.nodeKey,
        position:{x:260+layer*260,y:40+index*130},
        data:{label:`${item.nodeKey} · ${item.kind} · ${item.state}`},
        className:`graph-node ${item.state.toLowerCase()} ${selectedKey===item.nodeKey?'selected':''}`};});
      const edges:Edge[]=graph.flatMap(item=>dependencies(item).filter(dep=>byKey.has(dep)).map(dep=>({
        id:`dependency:${dep}:${item.nodeKey}`,source:dep,target:item.nodeKey,type:'smoothstep',
        style:{stroke:'#5ac1ca',strokeWidth:2}})));
      if(runId){const rootId=`run:${runId}`;nodes.unshift({id:rootId,position:{x:20,y:40},
        data:{label:`Run ${runId.slice(0,8)} · ${runState??'unknown'}`},className:'graph-node graph-root'});
        for(const item of graph)if(!dependencies(item).some(dep=>byKey.has(dep)))edges.push({
          id:`hierarchy:${item.nodeKey}`,source:rootId,target:item.nodeKey,type:'smoothstep',
          style:{stroke:'#829bab',strokeDasharray:'5 4'}});}
      return {nodes,edges};
    }
    const nodes:Node[]=tasks.map((task,index)=>({id:task.id,
      position:{x:30+(index%3)*220,y:40+Math.floor(index/3)*130},
      data:{label:`${task.phase} · ${task.state}`},
      className:`graph-node ${task.state.toLowerCase()} ${selectedKey===task.id?'selected':''}`}));
    const edges:Edge[]=tasks.filter(task=>task.parentId).map(task=>({
      id:`${task.parentId}-${task.id}`,source:task.parentId!,target:task.id}));
    return {nodes,edges};
  },[tasks,graph,runId,runState,selectedKey]);
  return nodes.length?<div ref={container} className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView
    onInit={instance=>{flow.current=instance;scheduleFit();}}
    nodesDraggable={false} nodesConnectable={false} onNodeClick={(_,node)=>onSelect(node.id)}>
    <FitMeasuredNodes scheduleFit={scheduleFit}/><Background color="#223347" gap={20}/><Controls/></ReactFlow></div>:
    <div className="empty">Select a run to view its execution graph.</div>;
}
