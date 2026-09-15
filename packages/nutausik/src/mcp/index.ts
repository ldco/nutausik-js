import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { NUTAUSIK_VERSION } from '../version.js'

export interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export { TOOLS } from './tools.js'
export { toolHandler } from './handlers.js'
export { PROMPTS, promptHandler } from './prompts.js'

export async function startMcpServer(): Promise<void> {
  const server = new Server(
    { name: 'nutausik', version: NUTAUSIK_VERSION },
    { capabilities: { tools: {}, prompts: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { TOOLS } = await import('./tools.js')
    return { tools: TOOLS.map(t => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }))}
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { toolHandler } = await import('./handlers.js')
    const { name, arguments: args } = request.params
    try {
      const result = await toolHandler(name, args ?? {})
      return {
        content: [{ type: 'text', text: String(result) }],
      }
    } catch (e: unknown) {
      return {
        content: [{ type: 'text', text: `Error: ${(e as Error).message}` }],
        isError: true,
      }
    }
  })

  // ── Prompt capability ──────────────────────────────────────────
  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    const { PROMPTS } = await import('./prompts.js')
    return { prompts: PROMPTS }
  })

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { promptHandler } = await import('./prompts.js')
    const { name, arguments: args } = request.params
    const result = await promptHandler(name, args ?? {})
    return result
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}
