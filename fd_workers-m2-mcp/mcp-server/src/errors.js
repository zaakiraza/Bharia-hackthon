// A failure a tool reports to the MCP client. The text always starts with the error code (m2-errors).
export class ToolError extends Error {
  constructor(code, message, extra = {}) {
    super(message ?? code);
    this.code = code;
    Object.assign(this, extra);
  }
}
