export class McpNotAvailableException extends Error {
  constructor() {
    super('MCP OAuth sign-in is only available on desktop Obsidian')
    this.name = 'McpNotAvailableException'
  }
}
export class InvalidToolNameException extends Error {
  constructor(name: string) {
    super(`Invalid tool name: ${name}`)
    this.name = 'InvalidToolNameException'
  }
}
