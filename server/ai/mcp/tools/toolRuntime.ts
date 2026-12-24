/** What a server-resolved MCP tool knows beyond its `ToolContext`. */
export interface McpToolRuntime {
  connectorId: string
  /** Unset when the host runs without a published-files directory. */
  uploadsDir?: string
}

/** Marks an audit entry as made by a connection, and which one. */
export function mcpAuditMetadata(runtime: McpToolRuntime | undefined): Record<string, string> {
  return runtime ? { source: 'mcp', connectorId: runtime.connectorId } : { source: 'mcp' }
}
