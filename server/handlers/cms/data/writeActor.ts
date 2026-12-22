/**
 * Who makes a data write, for the row's owner columns and the audit log. The
 * HTTP routes fill `audit` from the request; an MCP tool has no request and
 * names its connection in the metadata instead.
 */
export interface DataWriteActor {
  userId: string
  audit: {
    ipAddress?: string | null
    userAgent?: string | null
    metadata?: Record<string, string>
  }
}
