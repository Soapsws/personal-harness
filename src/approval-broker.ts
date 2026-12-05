import { randomUUID } from 'node:crypto';
import type { ApprovalRequest, ApprovalDecision } from './spike.ts';

type Pending = {id:string;runId:string;method:string;params:Record<string,unknown>;
  createdAt:string;resolve:(decision:ApprovalDecision)=>void;timer:NodeJS.Timeout};

export class ApprovalBroker {
  private pending=new Map<string,Pending>();
  request(runId:string,request:ApprovalRequest):Promise<ApprovalDecision> {
    return new Promise(resolve=>{
      const id=randomUUID(),createdAt=new Date().toISOString();
      const timer=setTimeout(()=>this.decide(id,'decline'),120_000);
      this.pending.set(id,{id,runId,method:request.method,params:request.params,createdAt,resolve,timer});
    });
  }
  list(runId?:string) {
    return [...this.pending.values()].filter(row=>!runId||row.runId===runId)
      .map(({id,runId,method,params,createdAt})=>({id,runId,method,params,createdAt}));
  }
  decide(id:string,decision:ApprovalDecision) {
    const row=this.pending.get(id);if(!row)return false;
    clearTimeout(row.timer);this.pending.delete(id);row.resolve(decision);return true;
  }
  declineRun(runId:string) {
    for(const row of this.list(runId))this.decide(row.id,'decline');
  }
  close() {for(const row of this.list())this.decide(row.id,'decline');}
}
