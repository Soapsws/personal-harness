import { AppServer } from '../src/spike.ts';
import { localToolCatalog, type ToolId } from '../src/tool-host.ts';

// No model turns. This checks the same thread-scoped MCP configuration that
// Personal Harness uses, then makes only small read-only discovery calls.
const selected = process.argv.slice(2).filter((value): value is ToolId =>
  value === 'browser' || value === 'studio' || value === 'mac');
const ids = selected.length ? selected : localToolCatalog().filter(tool => tool.installed).map(tool => tool.id);
const names: Record<ToolId,string> = {browser:'harness_browser',studio:'harness_studio',mac:'harness_mac'};

const server = new AppServer();
try {
  await server.initialize();
  const unselected = await server.request('thread/start', {
    cwd:process.cwd(),sandbox:'read-only',approvalPolicy:'never'
  });
  const inventory = await server.request('mcpServerStatus/list', {
    threadId:unselected.thread.id,detail:'toolsAndAuthOnly',limit:100
  },30000);
  const exposed = (inventory?.data??[]).filter((row:any)=>Object.keys(row.tools??{}).length > 0)
    .map((row:any)=>row.name);
  console.log(JSON.stringify({id:'unselected-role',exposed}));
  if (exposed.length) throw new Error('unselected role has MCP tools');
  for (const id of ids) {
    const tool = localToolCatalog().find(row => row.id === id)!;
    if (!tool.installed) { console.log(JSON.stringify({id,status:'not installed'})); continue; }
    server.configure({toolIds:[id]});
    const thread = await server.request('thread/start', {
      cwd: process.cwd(), sandbox:'read-only', approvalPolicy:'never', allowHarnessTools:true
    });
    const threadId = thread.thread.id as string;
    const status = await server.request('mcpServerStatus/list', {
      serverName:names[id],threadId
    },30000);
    const entry = status?.data?.find((row:any)=>row.name===names[id]);
    const report:Record<string,unknown> = {id,status:entry?.runtimeStatus??'missing',
      toolCount:Object.keys(entry?.tools??{}).length};
    if (entry?.runtimeStatus === 'connected' && id !== 'mac') {
      const toolName = id === 'browser' ? 'browser_tabs' : 'list_roblox_studios';
      try {
        const result = await server.request('mcpServer/tool/call', {
          server:names[id],threadId,tool:toolName,arguments:id==='browser'?{action:'list'}:{}
        },30000);
        report.discovery = result?.isError ? 'tool error' : 'returned';
      } catch (error) { report.discovery = `failed: ${String(error)}`; }
    }
    console.log(JSON.stringify(report));
  }
  const after = await server.request('thread/start', {
    cwd:process.cwd(),sandbox:'read-only',approvalPolicy:'never'
  });
  const afterInventory = await server.request('mcpServerStatus/list', {
    threadId:after.thread.id,detail:'toolsAndAuthOnly',limit:100
  },30000);
  const leaked = (afterInventory?.data??[]).filter((row:any)=>Object.keys(row.tools??{}).length > 0)
    .map((row:any)=>row.name);
  console.log(JSON.stringify({id:'later-unselected-role',exposed:leaked}));
  if (leaked.length) throw new Error('tool leaked between threads');
} finally { await server.close(); }
