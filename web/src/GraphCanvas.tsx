import { useMemo } from 'react';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';

type GraphItem={nodeKey:string;kind:string;state:string;dependenciesJson:string};
type TaskItem={id:string;phase:string;state:string;parentId:string|null};
export default function GraphCanvas({tasks,graph,selectedKey,onSelect}:{tasks:TaskItem[];graph:GraphItem[];
  selectedKey:string|null;onSelect:(key:string)=>void}) {
  const {nodes,edges}=useMemo(()=>{
    if(graph.length){
      const nodes:Node[]=graph.map((item,index)=>({id:item.nodeKey,
        position:{x:30+(index%3)*220,y:40+Math.floor(index/3)*130},
        data:{label:`${item.nodeKey} · ${item.kind} · ${item.state}`},
        className:`graph-node ${item.state.toLowerCase()} ${selectedKey===item.nodeKey?'selected':''}`}));
      const edges:Edge[]=graph.flatMap(item=>(JSON.parse(item.dependenciesJson) as string[]).map(dep=>({
        id:`${dep}-${item.nodeKey}`,source:dep,target:item.nodeKey})));
      return {nodes,edges};
    }
    const nodes:Node[]=tasks.map((task,index)=>({id:task.id,
      position:{x:30+(index%3)*220,y:40+Math.floor(index/3)*130},
      data:{label:`${task.phase} · ${task.state}`},
      className:`graph-node ${task.state.toLowerCase()} ${selectedKey===task.id?'selected':''}`}));
    const edges:Edge[]=tasks.filter(task=>task.parentId).map(task=>({
      id:`${task.parentId}-${task.id}`,source:task.parentId!,target:task.id}));
    return {nodes,edges};
  },[tasks,graph,selectedKey]);
  return nodes.length?<ReactFlow nodes={nodes} edges={edges} fitView nodesDraggable={false} nodesConnectable={false}
    onNodeClick={(_,node)=>onSelect(node.id)}>
    <Background color="#223347" gap={20}/><Controls/></ReactFlow>:
    <div className="empty">Select a run to view its execution graph.</div>;
}
