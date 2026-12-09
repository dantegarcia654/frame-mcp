import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'FRAME demo MCP client', version: '1.0.0' });
const $ = (id) => document.getElementById(id);
const status = $('result');
const frame = $('panel');
const button = $('agentEdit');
const hostInfo = { name: 'FRAME demo host', version: '1.0.0' };
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const displayModes = ['inline', 'fullscreen'];
let displayMode = 'inline';

try {
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', location.href)));
  const { tools } = await client.listTools();
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const editor = byName.get('frame_open_editor');
  const { contents } = await client.readResource({ uri: editor._meta.ui.resourceUri });
  const bridge = new AppBridge(client, hostInfo, {
    serverTools: {}, updateModelContext: { text: {}, structuredContent: {} },
    experimental: { 'openai/modelContext': {} }
  }, { hostContext: { displayMode, availableDisplayModes: displayModes } });

  bridge.oncalltool = (params) => {
    if (!byName.get(params.name)?._meta?.ui?.visibility?.includes('app')) {
      return { isError: true, content: [{ type: 'text', text: 'This tool is unavailable to the editor iframe.' }] };
    }
    return client.callTool(params);
  };
  bridge.onupdatemodelcontext = ({ structuredContent }) => {
    $('context').textContent = JSON.stringify(structuredContent, null, 2);
    return {};
  };
  bridge.onrequestdisplaymode = ({ mode }) => {
    if (displayModes.includes(mode)) {
      displayMode = mode;
      frame.classList.toggle('fullscreen', mode === 'fullscreen');
      bridge.setHostContext({ displayMode, availableDisplayModes: displayModes });
    }
    return { mode: displayMode };
  };
  bridge.oninitialized = async () => {
    try {
      await bridge.sendToolInput({ arguments: {} });
      await bridge.sendToolResult(await call('frame_open_editor'));
      button.disabled = false;
    } catch (error) {
      status.textContent = error.message;
    }
  };
  await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
  frame.srcdoc = contents[0].text;

  button.onclick = async () => {
    button.disabled = true;
    status.textContent = '';
    try {
      const inspected = await call('frame_inspect');
      if (inspected.isError) throw new Error(inspected.content[0].text);
      const { version, clips } = inspected.structuredContent;
      const clip = clips.find(c => c.kind === 'video' && (c.out - c.in) / c.speed > 0.65);
      if (!clip) throw new Error('No video clip has room for another demo trim.');
      const result = await call('frame_edit_clip', { expected_version: version,
        operation: { op: 'trim_clip', id: clip.id, edge: 'end', by: 0.5 } });
      if (result.isError) throw new Error(result.content[0].text);
      status.textContent = `MCP trim saved · ${result.structuredContent.duration.toFixed(2)} s`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
} catch (error) {
  status.textContent = error.message;
}
