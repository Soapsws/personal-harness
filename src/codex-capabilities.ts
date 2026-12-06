import { AppServer } from './spike.ts';
import { isolatedCodexArgs, localToolCatalog, type LocalTool } from './tool-host.ts';

type CatalogModel = { model: string; displayName?: string; isDefault?: boolean;
  supportedReasoningEfforts?: Array<{reasoningEffort:string;description?:string}>;
  inputModalities?: string[] };
type CatalogApp = {id:string;name:string;isAccessible?:boolean;isEnabled?:boolean};

export type CodexCapabilities = {
  models: CatalogModel[]; apps: Array<CatalogApp & {callable:boolean}>;
  localTools: LocalTool[]; rateLimits: unknown; usage: unknown; errors: Record<string,string>;
};

export async function readCodexCapabilities(open:()=>Promise<AppServer> = async()=>{
  const server=new AppServer('codex',isolatedCodexArgs('codex',{withApps:true}));
  await server.initialize();return server;
}): Promise<CodexCapabilities> {
  const server=await open();
  try {
    const calls=[['models','model/list',{limit:100}],
      ['installed','app/installed',{}],['rateLimits','account/rateLimits/read',
        {excludeResetCreditDetails:true}],['usage','account/usage/read',{}]] as const;
    const responses=await Promise.allSettled(calls.map(([,method,params])=>server.request(method,params,15000)));
    const values:Record<string,any>={};const errors:Record<string,string>={};
    responses.forEach((response,index)=>{
      const name=calls[index][0];
      if(response.status==='fulfilled')values[name]=response.value;
      else errors[name]=String(response.reason);
    });
    const models=(Array.isArray(values.models?.data)?values.models.data:[])
      .filter((item:any)=>typeof item.model==='string')
      .map((item:any)=>({model:item.model,displayName:item.displayName,
        isDefault:item.isDefault===true,
        supportedReasoningEfforts:Array.isArray(item.supportedReasoningEfforts)?
          item.supportedReasoningEfforts.map((effort:any)=>({reasoningEffort:String(effort.reasoningEffort),
            description:effort.description})):[],
        inputModalities:Array.isArray(item.inputModalities)?item.inputModalities:[]}));
    const apps=(Array.isArray(values.installed?.apps)?values.installed.apps:[])
      .filter((item:any)=>typeof item.id==='string')
      .map((item:any)=>({id:item.id,name:item.runtimeName||item.id,
        isAccessible:true,isEnabled:item.enabled===true,callable:item.callable===true}));
    return {models,apps,localTools:localToolCatalog(),rateLimits:values.rateLimits?.rateLimits??null,
      usage:values.usage??null,errors};
  } finally {await server.close();}
}
