import "server-only";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StreamableHTTPClientTransport,StreamableHTTPError} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {mcpResource,ConnectionError} from "./redbooth-mcp-auth";

export type RedboothTools = {client:Client;catalog:Awaited<ReturnType<typeof listOfficialTools>>};

export async function withRedboothClient<T>(access:string,run:(tools:RedboothTools)=>Promise<T>,onUnavailable?:()=>Promise<T>) {
  const client=new Client({name:"IntegraQ Root2Cause",version:"1.0"});
  const transport=new StreamableHTTPClientTransport(new URL(mcpResource),{
    requestInit:{headers:{Authorization:"Bearer "+access},cache:"no-store",redirect:"error"},
    fetch:(url,init)=>{
      if(String(url)!==mcpResource) throw new ConnectionError("Destino MCP no autorizado.",502);
      return fetch(url,{...init,redirect:"error",cache:"no-store"});
    },
  });
  const signal=AbortSignal.timeout(15000);
  try {
    let catalog:RedboothTools["catalog"];
    try {
      await client.connect(transport,{signal});
      catalog=await listOfficialTools(client);
    } catch(error) {
      if(onUnavailable) return await onUnavailable();
      if(error instanceof StreamableHTTPError && error.code) throw new ConnectionError("El servidor MCP de Redbooth respondió HTTP "+error.code+".",error.code===403||error.code===401?error.code:502);
      throw error;
    }
    // Once an operation starts, a transport error can mean the write already succeeded.
    return await run({client,catalog});
  } finally {
    await client.close();
  }
}

export async function listOfficialTools(client:Client) {
  const signal=AbortSignal.timeout(15000);
    const tools=[];
    const seen=new Set<string>();
    let cursor:string|undefined;
    do {
      const page=await client.listTools(cursor?{cursor}:undefined,{signal});
      for(const tool of page.tools) tools.push({name:tool.name,inputSchema:tool.inputSchema,outputSchema:tool.outputSchema,annotations:tool.annotations});
      cursor=page.nextCursor;
      if(cursor && (seen.has(cursor)||seen.size>=50)) throw new ConnectionError("Catálogo MCP incompleto.",502);
      if(cursor) seen.add(cursor);
    } while(cursor);
    return tools;
}

export function discoverRedboothTools(access:string) {
  return withRedboothClient(access,async ({catalog})=>catalog);
}
