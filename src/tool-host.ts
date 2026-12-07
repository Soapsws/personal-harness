import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_IDS = ['browser', 'studio', 'mac'] as const;
export type ToolId = typeof TOOL_IDS[number];
export type LocalTool = { id: ToolId; name: string; installed: boolean; detail: string };
type McpServerConfig = { command: string; args?: string[]; enabled?: boolean };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runnable = (path: string) => {
  try { accessSync(path, constants.X_OK); return true; } catch { return false; }
};
const studioPath = () => [
  '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP',
  join(process.env.HOME ?? '', 'Applications/RobloxStudio.app/Contents/MacOS/StudioMCP')
].find(runnable);
const browserPath = () => join(root, 'node_modules/.bin/playwright-mcp');
// Keep the native app outside Personal Harness.app. macOS attributes Screen
// Recording requests from a nested app to the containing launcher.
const standaloneMacPath = () => join(process.env.HOME ?? '', 'Applications',
  'Open Computer Use.app', 'Contents', 'MacOS', 'OpenComputerUse');
const macPath = standaloneMacPath;

export function macPermissionStatus(): { accessibility: boolean | null; screenRecording: boolean | null } {
  const unknown={accessibility:null,screenRecording:null};
  if(process.platform!=='darwin'||!runnable(macPath()))return unknown;
  const result=spawnSync(macPath(),['doctor','--no-ui'],{encoding:'utf8',timeout:15000,maxBuffer:65536});
  if(result.error||result.status!==0)return unknown;
  try{
    const permissions=JSON.parse(result.stdout)?.permissions;
    return {accessibility:typeof permissions?.accessibility==='boolean'?permissions.accessibility:null,
      screenRecording:typeof permissions?.screen_recording==='boolean'?permissions.screen_recording:null};
  }catch{return unknown;}
}

export function localToolCatalog(): LocalTool[] {
  return [
    { id: 'browser', name: 'Isolated browser', installed: runnable(browserPath()),
      detail: 'Playwright MCP 0.0.86; separate headless Chrome session, not your signed-in tabs' },
    { id: 'studio', name: 'Roblox Studio', installed: !!studioPath(),
      detail: 'Studio MCP; Studio must be open with its MCP server enabled' },
    { id: 'mac', name: 'Mac apps', installed: process.platform === 'darwin' && runnable(macPath()),
      detail: 'Open Computer Use 1.3.0; Accessibility and Screen Recording consent required' }
  ];
}

export function validateToolIds(value: unknown): ToolId[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > TOOL_IDS.length ||
      value.some(id => typeof id !== 'string' || !TOOL_IDS.includes(id as ToolId)) ||
      new Set(value).size !== value.length) throw new Error('invalid external tools');
  const unavailable = localToolCatalog().filter(tool => value.includes(tool.id) && !tool.installed);
  if (unavailable.length) throw new Error(`${unavailable.map(tool => tool.name).join(', ')} not installed`);
  return value as ToolId[];
}

export function threadToolConfig(ids: readonly ToolId[], disableUnselected = false): { mcp_servers: Record<string,McpServerConfig> } | undefined {
  if (!ids.length && !disableUnselected) return undefined;
  const selected = new Set(ids);
  const mcp_servers: Record<string,McpServerConfig> = {};
  if (selected.has('browser')) mcp_servers.harness_browser = {
    command: browserPath(), args: ['--isolated', '--browser', 'chrome', '--headless', '--no-webmcp']
  };
  if (selected.has('studio')) mcp_servers.harness_studio = { command: studioPath()! };
  if (selected.has('mac')) mcp_servers.harness_mac = { command: macPath(), args: ['mcp'] };
  if (disableUnselected) for (const name of Object.keys(mcp_servers)) mcp_servers[name].enabled = true;
  if (disableUnselected) for (const name of ['harness_browser','harness_studio','harness_mac'])
    if (!mcp_servers[name]) mcp_servers[name] = { command: '/usr/bin/false', enabled: false };
  return { mcp_servers };
}

// Codex config overrides merge with user config. Replacing each inherited entry with a
// disabled, valid transport keeps its tools out of every harness role by default.
// Only selected worker/Ask threads receive thread-scoped entries above.
export function isolatedCodexArgs(executable = 'codex', options: { withApps?: boolean } = {}): string[] {
  const result = spawnSync(executable, ['mcp', 'list', '--json'], { encoding: 'utf8', timeout: 10000,
    maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`cannot audit inherited MCP servers: ${result.error?.message ?? result.stderr?.trim() ?? result.status}`);
  let rows: unknown;
  try { rows = JSON.parse(result.stdout); } catch { throw new Error('invalid inherited MCP inventory'); }
  if (!Array.isArray(rows)) throw new Error('invalid inherited MCP inventory');
  const args: string[] = [];
  for (const row of rows) {
    const name = (row as {name?:unknown})?.name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(name))
      throw new Error('unsupported inherited MCP server name');
    args.push('-c', `mcp_servers.${name}={command="/usr/bin/false",enabled=false}`);
  }
  if (!options.withApps) args.push('--disable','apps','--disable','plugins');
  // These Desktop host features do not work through our separate process and
  // must never leak into the blind/reviewer default tool catalog.
  args.push('--disable','computer_use','--disable','in_app_browser');
  return [...args, 'app-server'];
}
