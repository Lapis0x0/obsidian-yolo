import type { SerializedEditorState } from 'lexical'
import { TFile, TFolder } from 'obsidian'

jest.mock('../../database/json/chat/promptSnapshotStore', () => ({
  readPromptSnapshotEntries: jest.fn(async () => ({})),
}))

jest.mock('../../core/memory/memoryStore', () => ({
  readMemoryIndexes: jest.fn(async () => ({
    global: null,
    assistant: null,
    project: null,
  })),
  resolveMemoryIndexPaths: jest.fn(() => ({
    global: 'YOLO/memory/global/MEMORY.md',
    assistant: null,
    project: null,
  })),
  resolveMemoryDirPaths: jest.fn(() => ({
    global: 'YOLO/memory/global',
    assistant: null,
    project: null,
  })),
}))

jest.mock('../llm/image', () => ({
  isImageTFile: jest.fn(() => false),
  tFileToImageDataUrl: jest.fn(async () => 'data:image/png;base64,fake'),
}))

jest.mock('../../core/skills/liteSkills', () => ({
  ...jest.requireActual('../../core/skills/liteSkills'),
  getLiteSkillDocument: jest.fn(),
  listLiteSkillEntries: jest.fn(async () => []),
}))

import { createDefaultAssistant } from '../../core/agent/default-assistant'
import {
  type AgentRunKind,
  CHAT_RUN,
  HEADLESS_RUN,
} from '../../core/agent/run-kind'
import { SystemPromptSnapshotStore } from '../../core/agent/systemPromptSnapshotStore'
import {
  readMemoryIndexes,
  resolveMemoryDirPaths,
} from '../../core/memory/memoryStore'
import {
  getLiteSkillDocument,
  listLiteSkillEntries,
} from '../../core/skills/liteSkills'
import { readPromptSnapshotEntries } from '../../database/json/chat/promptSnapshotStore'
import type { YoloSettings } from '../../settings/schema/setting.types'
import type { Assistant } from '../../types/assistant.types'
import type { ChatUserMessage } from '../../types/chat'
import type { ChatModel } from '../../types/chat-model.types'
import type { ContentPart, RequestMessage } from '../../types/llm/request'
import type { ChatProject } from '../../types/project.types'
import { ToolCallResponseStatus } from '../../types/tool-call.types'
import { createCompleteToolCallArguments } from '../../types/tool-call.types'

import {
  RequestContextBuilder,
  extractMarkdownAtxHeadings,
  stripUnsupportedImages,
} from './requestContextBuilder'

/**
 * The assistant a builder runs as in these tests: the one `settings` selects,
 * or a blank default assistant (no instructions, no preferences).
 */
function assistantFor(settings?: YoloSettings): Assistant {
  return (
    settings?.assistants?.find(
      (assistant) => assistant.id === settings.currentAssistantId,
    ) ?? { ...createDefaultAssistant(), systemPrompt: '' }
  )
}

const mockGetLiteSkillDocument = getLiteSkillDocument as jest.MockedFunction<
  typeof getLiteSkillDocument
>
const mockListLiteSkillEntries = listLiteSkillEntries as jest.MockedFunction<
  typeof listLiteSkillEntries
>
const mockReadPromptSnapshotEntries = jest.mocked(readPromptSnapshotEntries)

const MODULE_SKILL_FIXTURE_PATH =
  // eslint-disable-next-line obsidianmd/hardcoded-config-path -- Fixture literal mirroring a module-shipped skill path; no live vault to read configDir from.
  '.obsidian/plugins/yolo/modules/learning/1.0.0/outline.md'

function createMockFile(path: string): InstanceType<typeof TFile> {
  const extension = path.split('.').pop() ?? ''
  return Object.assign(new TFile(), {
    path,
    extension,
  })
}

function createMockFolder(
  path: string,
  children: Array<InstanceType<typeof TFile> | InstanceType<typeof TFolder>>,
): InstanceType<typeof TFolder> {
  return Object.assign(new TFolder(), {
    path,
    children,
  })
}

function createUserMessage(
  mentionables: ChatUserMessage['mentionables'],
): ChatUserMessage {
  return {
    role: 'user',
    id: 'message-1',
    content: null,
    promptContent: null,
    mentionables,
  }
}

function createTextEditorState(text: string): SerializedEditorState {
  return {
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text,
              type: 'text',
              version: 1,
            },
          ],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'paragraph',
          version: 1,
          textFormat: 0,
          textStyle: '',
        },
      ],
      direction: 'ltr',
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  } as unknown as SerializedEditorState
}

function getTextContent(
  promptContent: ChatUserMessage['promptContent'],
): string {
  if (!promptContent) {
    throw new Error('Expected prompt content to be present')
  }

  if (typeof promptContent === 'string') {
    return promptContent
  }

  const textPart = promptContent.find((part) => part.type === 'text')
  if (!textPart || textPart.type !== 'text') {
    throw new Error('Expected text content part')
  }

  return textPart.text
}

function createMockApp({
  files,
  folders,
  fileContents,
  frontmatters,
}: {
  files: InstanceType<typeof TFile>[]
  folders?: InstanceType<typeof TFolder>[]
  fileContents: Map<string, string>
  frontmatters?: Map<string, Record<string, unknown>>
}) {
  const folderEntries = folders ?? []
  const fileFrontmatters = frontmatters ?? new Map()

  return {
    metadataCache: {
      getFileCache: jest.fn((file: { path: string }) => {
        const frontmatter = fileFrontmatters.get(file.path)
        return frontmatter ? { frontmatter } : null
      }),
    },
    vault: {
      cachedRead: jest.fn(async (file: { path: string }) => {
        return fileContents.get(file.path) ?? ''
      }),
      getFileByPath: jest.fn((path: string) => {
        return files.find((file) => file.path === path) ?? null
      }),
      getFolderByPath: jest.fn((path: string) => {
        return folderEntries.find((folder) => folder.path === path) ?? null
      }),
    },
  }
}

beforeEach(() => {
  mockGetLiteSkillDocument.mockReset()
  mockGetLiteSkillDocument.mockResolvedValue(null)
})

describe('extractMarkdownAtxHeadings', () => {
  it('extracts ATX headings and ignores fenced code blocks', () => {
    const content = [
      '# Intro',
      '',
      '```ts',
      '# not-a-heading',
      '```',
      '## Details ###',
      'text',
      '~~~md',
      '### still-not-a-heading',
      '~~~',
      '#### Final',
    ].join('\n')

    expect(extractMarkdownAtxHeadings(content)).toEqual([
      { level: 1, line: 1, text: 'Intro' },
      { level: 2, line: 6, text: 'Details' },
      { level: 4, line: 11, text: 'Final' },
    ])
  })
})

describe('RequestContextBuilder compileUserMessagePrompt', () => {
  const settings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: true,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  it('does not auto-fetch URL mention content into the prompt', async () => {
    const app = createMockApp({
      files: [],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: {
        ...createUserMessage([{ type: 'url', url: 'https://example.com' }]),
        content: createTextEditorState('Please check https://example.com'),
      },
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain('Please check https://example.com')
    expect(textContent).not.toContain('Potentially Relevant Websearch Results')
    expect(textContent).not.toContain('Website Content:')
  })

  it('compiles plain prompts without constructing editor state', async () => {
    const app = createMockApp({
      files: [],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'Explain this note',
      mentionables: [],
    })

    expect(getTextContent(result.promptContent)).toBe(
      '\n\nExplain this note\n\n',
    )
  })

  it('marks selected vault text with its source range', async () => {
    const file = createMockFile('notes/selected.md')
    const app = createMockApp({
      files: [file],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: {
        ...createUserMessage([
          {
            type: 'block',
            file,
            content: 'Alpha\nBeta',
            startLine: 12,
            endLine: 13,
          },
        ]),
        content: createTextEditorState('Explain this selection'),
      },
    })

    expect(getTextContent(result.promptContent)).toContain(
      [
        '<user_selected_content path="notes/selected.md" startLine="12" endLine="13">',
        '```notes/selected.md',
        '12|Alpha',
        '13|Beta',
        '```',
        '</user_selected_content>',
      ].join('\n'),
    )
  })

  it('keeps assistant reply quotes paired with their comments', async () => {
    const app = createMockApp({
      files: [],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: '',
      mentionables: [
        {
          type: 'assistant-quote',
          id: 'annotation-1',
          annotationNumber: 4,
          conversationId: 'conversation-1',
          messageId: 'assistant-1',
          content: 'Quoted answer',
          comment: 'Make this more concrete.',
        },
      ],
    })

    expect(getTextContent(result.promptContent)).toContain(
      [
        '<assistant_quote index="4" conversationId="conversation-1" messageId="assistant-1">',
        '<quote>',
        'Quoted answer',
        '</quote>',
        '<comment>',
        'Make this more concrete.',
        '</comment>',
        '</assistant_quote>',
      ].join('\n'),
    )
  })

  it('marks PDF and table selections with source-specific metadata', async () => {
    const pdf = createMockFile('docs/paper.pdf')
    const table = createMockFile('notes/table.md')
    const app = createMockApp({
      files: [pdf, table],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'Compare these selections',
      mentionables: [
        {
          type: 'block',
          file: pdf,
          content: 'Selected PDF text',
          startLine: 0,
          endLine: 0,
          pageNumber: 3,
        },
        {
          type: 'block',
          file: table,
          content: '| A | B |\n| - | - |',
          startLine: 20,
          endLine: 21,
          contentFormat: 'markdown-table',
        },
      ],
    })

    const textContent = getTextContent(result.promptContent)
    expect(textContent).toContain(
      '<user_selected_content path="docs/paper.pdf" page="3">',
    )
    expect(textContent).toContain(
      '<user_selected_content path="notes/table.md" startLine="20" endLine="21" format="markdown-table">',
    )
  })

  it('adds index and <comment> to a PDF selection carrying a batch annotation', async () => {
    const pdf = createMockFile('docs/paper.pdf')
    const app = createMockApp({
      files: [pdf],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'What does annotation 1 mean?',
      mentionables: [
        {
          type: 'block',
          file: pdf,
          content: 'Selected PDF text',
          startLine: 0,
          endLine: 0,
          pageNumber: 3,
          source: 'selection-pinned',
          comment: 'Explain this clause.',
          annotationNumber: 1,
        },
      ],
    })

    expect(getTextContent(result.promptContent)).toContain(
      [
        '<user_selected_content path="docs/paper.pdf" page="3" index="1">',
        '```docs/paper.pdf (page 3)',
        'Selected PDF text',
        '```',
        '<comment>',
        'Explain this clause.',
        '</comment>',
        '</user_selected_content>',
      ].join('\n'),
    )
  })

  it('omits index and <comment> for a PDF selection without a comment (byte-identical to the pre-annotation format)', async () => {
    const pdf = createMockFile('docs/paper.pdf')
    const app = createMockApp({
      files: [pdf],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'Summarize this page',
      mentionables: [
        {
          type: 'block',
          file: pdf,
          content: 'Selected PDF text',
          startLine: 0,
          endLine: 0,
          pageNumber: 3,
        },
      ],
    })

    expect(getTextContent(result.promptContent)).toContain(
      [
        '<user_selected_content path="docs/paper.pdf" page="3">',
        '```docs/paper.pdf (page 3)',
        'Selected PDF text',
        '```',
        '</user_selected_content>',
      ].join('\n'),
    )
  })

  it('reuses file mention compilation for plain prompts', async () => {
    const explicitFile = createMockFile('notes/explicit.md')
    const app = createMockApp({
      files: [explicitFile],
      fileContents: new Map([[explicitFile.path, '# Explicit\nBody']]),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'Summarize this file',
      mentionables: [{ type: 'file', file: explicitFile }],
    })

    const textContent = getTextContent(result.promptContent)
    expect(textContent).toContain('## Mentioned Vault Files (outline only)')
    expect(textContent).toContain('- `notes/explicit.md`\n  - L1 # Explicit')
    expect(textContent).toContain('Summarize this file')
  })

  it('adds selected skill content for plain prompts', async () => {
    mockGetLiteSkillDocument.mockResolvedValueOnce({
      entry: {
        name: 'skill-creator',
        description: 'Create skills',
        mode: 'lazy',
        path: 'builtin://skills/skill-creator',
        isReadOnly: true,
      },
      content: '# skill body',
    })

    const app = createMockApp({
      files: [],
      fileContents: new Map(),
    })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compilePlainUserMessagePrompt({
      prompt: 'Use the skill',
      mentionables: [],
      selectedSkills: [
        {
          name: 'skill-creator',
          description: 'Create skills',
          path: 'builtin://skills/skill-creator',
        },
      ],
    })

    expect(getTextContent(result.promptContent)).toContain(
      '<user_selected_skills>',
    )
    expect(getTextContent(result.promptContent)).toContain('# skill body')
    expect(getTextContent(result.promptContent)).toContain('Use the skill')
  })

  it('threads an explicit scope through to getLiteSkillDocument for selected skills (compilePlainUserMessagePrompt)', async () => {
    mockGetLiteSkillDocument.mockResolvedValueOnce({
      entry: {
        name: 'outline-skill',
        description: 'Outline conventions',
        mode: 'lazy',
        path: MODULE_SKILL_FIXTURE_PATH,
        isReadOnly: true,
      },
      content: '# outline body',
    })

    const app = createMockApp({ files: [], fileContents: new Map() })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    await builder.compilePlainUserMessagePrompt({
      prompt: 'Plan a course',
      mentionables: [],
      selectedSkills: [
        {
          name: 'outline-skill',
          description: 'Outline conventions',
          path: MODULE_SKILL_FIXTURE_PATH,
        },
      ],
      scope: { moduleChatModeId: 'module:learning:chat' },
    })

    expect(mockGetLiteSkillDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'outline-skill',
        scope: { moduleChatModeId: 'module:learning:chat' },
      }),
    )
  })

  it('threads an explicit scope through to getLiteSkillDocument for selected skills (compileUserMessagePrompt)', async () => {
    mockGetLiteSkillDocument.mockResolvedValueOnce({
      entry: {
        name: 'outline-skill',
        description: 'Outline conventions',
        mode: 'lazy',
        path: MODULE_SKILL_FIXTURE_PATH,
        isReadOnly: true,
      },
      content: '# outline body',
    })

    const app = createMockApp({ files: [], fileContents: new Map() })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    await builder.compileUserMessagePrompt({
      message: {
        ...createUserMessage([]),
        content: createTextEditorState('Plan a course'),
        selectedSkills: [
          {
            name: 'outline-skill',
            description: 'Outline conventions',
            path: MODULE_SKILL_FIXTURE_PATH,
          },
        ],
      },
      scope: { moduleChatModeId: 'module:learning:chat' },
    })

    expect(mockGetLiteSkillDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'outline-skill',
        scope: { moduleChatModeId: 'module:learning:chat' },
      }),
    )
  })

  it('omits scope by default so ordinary (non-module) calls are unaffected', async () => {
    mockGetLiteSkillDocument.mockResolvedValueOnce({
      entry: {
        name: 'skill-creator',
        description: 'Create skills',
        mode: 'lazy',
        path: 'builtin://skills/skill-creator',
        isReadOnly: true,
      },
      content: '# skill body',
    })

    const app = createMockApp({ files: [], fileContents: new Map() })
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    await builder.compilePlainUserMessagePrompt({
      prompt: 'Use the skill',
      mentionables: [],
      selectedSkills: [
        {
          name: 'skill-creator',
          description: 'Create skills',
          path: 'builtin://skills/skill-creator',
        },
      ],
    })

    expect(mockGetLiteSkillDocument).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'skill-creator', scope: undefined }),
    )
  })

  it('builds unified mentioned file context with outlines for files, current file, and folder files', async () => {
    const explicitFile = createMockFile('notes/explicit.md')
    const currentFile = createMockFile('notes/current.md')
    const folderFile = createMockFile('docs/from-folder.md')
    const textFile = createMockFile('docs/plain.txt')
    const folder = createMockFolder('docs', [folderFile, textFile])

    const fileContents = new Map<string, string>([
      [explicitFile.path, '# Explicit\n## Part A'],
      [currentFile.path, '# Current'],
      [folderFile.path, '## Folder Heading'],
      [textFile.path, 'plain text content'],
    ])
    const frontmatters = new Map<string, Record<string, unknown>>([
      [
        explicitFile.path,
        {
          title: 'Explicit Title',
          tags: ['alpha', 'beta'],
        },
      ],
      [
        folderFile.path,
        {
          exported_from: 'YOLO',
        },
      ],
    ])

    const app = createMockApp({
      files: [explicitFile, currentFile, folderFile, textFile],
      folders: [folder],
      fileContents,
      frontmatters,
    })

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([
        { type: 'file', file: explicitFile },
        { type: 'folder', folder },
      ]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain('## Mentioned Vault Files (outline only)')
    expect(textContent).toContain(
      [
        '- `notes/explicit.md`',
        '  - Properties:',
        '    - `title`: `Explicit Title`',
        '    - `tags`: `["alpha","beta"]`',
        '  - L1 # Explicit',
        '  - L2 ## Part A',
      ].join('\n'),
    )
    // current-file is no longer surfaced via the mention path.
    expect(textContent).not.toContain('notes/current.md')
    expect(textContent).toContain(
      [
        '- `docs/from-folder.md`',
        '  - Properties:',
        '    - `exported_from`: `YOLO`',
        '  - L1 ## Folder Heading',
      ].join('\n'),
    )
    expect(textContent).toContain('- `docs/plain.txt`')
    expect(textContent).toContain('## Mentioned Vault Folders\n- `docs`')
    expect(textContent).toContain(
      'This section provides only paths and outlines. Use file tools only if you need the full contents or a specific line range.',
    )
  })

  it('caps markdown outlines and reports omitted files', async () => {
    const explicitFile = createMockFile('notes/explicit.md')
    const folderFiles = Array.from({ length: 11 }, (_, index) =>
      createMockFile(`docs/file-${index + 1}.md`),
    )
    const folder = createMockFolder('docs', folderFiles)

    const fileContents = new Map<string, string>([
      [explicitFile.path, '# Explicit'],
      ...folderFiles.map(
        (file, index) => [file.path, `# Folder ${index + 1}`] as const,
      ),
    ])

    const app = createMockApp({
      files: [explicitFile, ...folderFiles],
      folders: [folder],
      fileContents,
    })

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([
        { type: 'file', file: explicitFile },
        { type: 'folder', folder },
      ]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent.match(/- L1 # /g)?.length).toBe(10)
    expect(textContent).toContain(
      'Additional mentioned markdown files omitted from outline due to limit: 2',
    )
  })

  it('uses light mode by default for mentioned files even without tool-read preference', async () => {
    const explicitFile = createMockFile('notes/explicit.md')
    const currentFile = createMockFile('notes/current.md')

    const fileContents = new Map<string, string>([
      [explicitFile.path, '# Explicit\nBody'],
      [currentFile.path, '# Current\nMore'],
    ])

    const app = createMockApp({
      files: [explicitFile, currentFile],
      fileContents,
    })

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([{ type: 'file', file: explicitFile }]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain('- `notes/explicit.md`\n  - L1 # Explicit')
    expect(textContent).not.toContain('Body')
    expect(textContent).not.toContain('More')
  })

  it('includes frontmatter properties without internal metadata fields', async () => {
    const explicitFile = createMockFile('notes/with-properties.md')

    const app = createMockApp({
      files: [explicitFile],
      fileContents: new Map([[explicitFile.path, '# Heading']]),
      frontmatters: new Map([
        [
          explicitFile.path,
          {
            title: '工具上下文管理详解',
            exported_at: '2026-04-09T12:10:14.480Z',
            draft: false,
            position: {
              start: { line: 0, col: 0, offset: 0 },
              end: { line: 4, col: 3, offset: 80 },
            },
          },
        ],
      ]),
    })

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([{ type: 'file', file: explicitFile }]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain('    - `title`: `工具上下文管理详解`')
    expect(textContent).toContain(
      '    - `exported_at`: `2026-04-09T12:10:14.480Z`',
    )
    expect(textContent).toContain('    - `draft`: `false`')
    expect(textContent).not.toContain('`position`')
  })

  it('uses full content for explicit files in full mode', async () => {
    const explicitFile = createMockFile('notes/explicit.md')
    const folderFile = createMockFile('docs/from-folder.md')
    const folder = createMockFolder('docs', [folderFile])

    const fileContents = new Map<string, string>([
      [explicitFile.path, '# Explicit\nBody'],
      [folderFile.path, '## Folder Heading\nFolder body'],
    ])

    const app = createMockApp({
      files: [explicitFile, folderFile],
      folders: [folder],
      fileContents,
    })

    const builder = new RequestContextBuilder(
      app as never,
      {
        ...settings,
        chatOptions: {
          includeCurrentFileContent: true,
          mentionContextMode: 'full',
        },
      } as unknown as YoloSettings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([
        { type: 'file', file: explicitFile },
        { type: 'folder', folder },
      ]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain(
      '## Mentioned Vault Files (full content already provided below)',
    )
    expect(textContent).toContain('- `notes/explicit.md` (2 lines)')
    expect(textContent).toContain(
      'Do NOT call any file-reading tool (e.g. read_file) to re-read them',
    )
    expect(textContent).toContain(
      '### `notes/explicit.md` (full content, 2 lines)',
    )
    expect(textContent).toContain(
      '```notes/explicit.md\n1|# Explicit\n2|Body\n```',
    )
    expect(textContent).toContain('## Mentioned Vault Folders\n- `docs`')
    expect(textContent).toContain(
      '- `docs/from-folder.md`\n  - L1 ## Folder Heading',
    )
    expect(textContent).not.toContain('Folder body')
  })

  it('omits the full-content section when all mentioned files fail to read', async () => {
    const explicitFile = createMockFile('notes/unreadable.md')

    const app = createMockApp({
      files: [explicitFile],
      fileContents: new Map(),
    })
    ;(app.vault.cachedRead as jest.Mock).mockImplementation(async () => {
      throw new Error('forced read failure')
    })

    const builder = new RequestContextBuilder(
      app as never,
      {
        ...settings,
        chatOptions: {
          includeCurrentFileContent: true,
          mentionContextMode: 'full',
        },
      } as unknown as YoloSettings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([{ type: 'file', file: explicitFile }]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).not.toContain(
      '## Mentioned Vault Files (full content already provided below)',
    )
    expect(textContent).not.toContain('### `notes/unreadable.md`')
  })

  it('reports zero lines for empty files in full mode', async () => {
    const emptyFile = createMockFile('notes/empty.md')

    const app = createMockApp({
      files: [emptyFile],
      fileContents: new Map([[emptyFile.path, '']]),
    })

    const builder = new RequestContextBuilder(
      app as never,
      {
        ...settings,
        chatOptions: {
          includeCurrentFileContent: true,
          mentionContextMode: 'full',
        },
      } as unknown as YoloSettings,
      assistantFor(settings),
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([{ type: 'file', file: emptyFile }]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(textContent).toContain('- `notes/empty.md` (0 lines)')
    expect(textContent).toContain(
      '### `notes/empty.md` (full content, 0 lines)',
    )
    expect(textContent).toContain('```notes/empty.md\n\n```')
  })

  // The @mention `full` mode dispatches a claimed extension to the module's renderer
  // instead of inlining raw bytes — same dispatch fs_read uses, threaded in
  // here as `resolveModuleFileTextRenderer`.
  it('renders a claimed extension through the module renderer in full mode instead of raw content', async () => {
    const boardFile = Object.assign(
      createMockFile('Boards/Reading Notes.yoloboard'),
      { stat: { size: 23, mtime: 1000, ctime: 1000 } },
    )

    const app = createMockApp({
      files: [boardFile],
      fileContents: new Map([[boardFile.path, '{"nodes":[],"edges":[]}']]),
    })

    const render = jest.fn().mockResolvedValue('3 cards, 1 edge')

    const builder = new RequestContextBuilder(
      app as never,
      {
        ...settings,
        chatOptions: {
          includeCurrentFileContent: true,
          mentionContextMode: 'full',
        },
      } as unknown as YoloSettings,
      assistantFor(settings),
      {
        resolveModuleFileTextRenderer: (extension) =>
          extension === 'yoloboard'
            ? { extensions: ['yoloboard'], render }
            : null,
      },
    )

    const result = await builder.compileUserMessagePrompt({
      message: createUserMessage([{ type: 'file', file: boardFile }]),
    })

    const textContent = getTextContent(result.promptContent)

    expect(render).toHaveBeenCalledWith({
      path: boardFile.path,
      content: '{"nodes":[],"edges":[]}',
    })
    expect(textContent).toContain(
      '### `Boards/Reading Notes.yoloboard` (full content, 1 lines)',
    )
    expect(textContent).toContain('1|3 cards, 1 edge')
    expect(textContent).not.toContain('"nodes"')
  })
})

describe('RequestContextBuilder generateRequestMessages', () => {
  const settings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    yolo: { baseDir: 'YOLO' },
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  const emptyArgs = createCompleteToolCallArguments({ value: {} })

  it('replays historical attachment/skill prompts from snapshots without recompiling them', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )
    const compileSpy = jest.spyOn(builder, 'compileUserMessagePrompt')
    mockReadPromptSnapshotEntries.mockResolvedValueOnce({
      'historical-hash': 'frozen historical skill prompt',
    })

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: [
        {
          role: 'user',
          id: 'historical',
          content: null,
          promptContent: null,
          snapshotRef: { hash: 'historical-hash' },
          mentionables: [],
          selectedSkills: [
            { name: 'old-skill', description: 'old', path: 'old/SKILL.md' },
          ],
        },
        {
          role: 'assistant',
          id: 'assistant',
          content: 'done',
        },
        {
          role: 'user',
          id: 'latest',
          content: null,
          promptContent: null,
          mentionables: [],
        },
      ],
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-snapshot',
      systemPromptSnapshotMode: 'create',
    })

    expect(compileSpy).toHaveBeenCalledTimes(1)
    expect(compileSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({ id: 'latest' }),
      }),
    )
    expect(requestMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          content: 'frozen historical skill prompt',
        }),
      ]),
    )
  })

  it('includes a rejection reason in the model tool result', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'read the file',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: '',
          toolCallRequests: [
            {
              id: 'read-1',
              name: 'yolo_local__fs_read',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-1',
          toolCalls: [
            {
              request: {
                id: 'read-1',
                name: 'yolo_local__fs_read',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Rejected,
                reason:
                  'Path "Private/secret.md" is outside this agent\'s workspace scope.',
              },
            },
          ],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      systemPromptSnapshotMode: 'create',
    })

    expect(
      requestMessages.find(
        (message) =>
          message.role === 'tool' && message.tool_call.id === 'read-1',
      ),
    ).toMatchObject({
      content:
        'Tool call read-1 was rejected: Path "Private/secret.md" is outside this agent\'s workspace scope.',
    })
  })

  it('replaces pruned tool results with a placeholder and keeps the call', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'first prompt',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-tool',
          content: '',
          toolCallRequests: [
            {
              id: 'edit-1',
              name: 'yolo_local__fs_edit',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-edit',
          toolCalls: [
            {
              request: {
                id: 'edit-1',
                name: 'yolo_local__fs_edit',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: JSON.stringify({
                    tool: 'fs_edit',
                    path: 'note.md',
                    status: 'ok',
                  }),
                },
              },
            },
          ],
        },
        {
          role: 'assistant',
          id: 'assistant-prune',
          content: '',
          toolCallRequests: [
            {
              id: 'prune-1',
              name: 'yolo_local__context_prune_tool_results',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-prune',
          toolCalls: [
            {
              request: {
                id: 'prune-1',
                name: 'yolo_local__context_prune_tool_results',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: JSON.stringify({
                    tool: 'context_prune_tool_results',
                    operation: 'prune_selected',
                    acceptedToolCallIds: ['edit-1'],
                    ignoredToolCallIds: [],
                  }),
                },
              },
            },
          ],
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: 'follow-up prompt',
          mentionables: [],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      systemPromptSnapshotMode: 'create',
    })

    expect(
      requestMessages.find(
        (message) =>
          message.role === 'tool' && message.tool_call.id === 'edit-1',
      )?.content,
    ).toBe('[Result pruned from context]')
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'assistant' &&
          (message.tool_calls ?? []).some(
            (toolCall) => toolCall.id === 'edit-1',
          ),
      ),
    ).toBe(true)
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'tool' && message.tool_call.id === 'prune-1',
      ),
    ).toBe(true)
  })

  it('injects compact summary and retains the latest assistant tool boundary', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'old prompt',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: 'old answer',
        },
        {
          role: 'assistant',
          id: 'assistant-tools',
          content: 'checking files',
          toolCallRequests: [
            {
              id: 'compact-1',
              name: 'yolo_local__context_compact',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-compact',
          toolCalls: [
            {
              request: {
                id: 'compact-1',
                name: 'yolo_local__context_compact',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: JSON.stringify({
                    tool: 'context_compact',
                    toolCallId: 'compact-1',
                    operation: 'compact_restart',
                  }),
                },
              },
            },
          ],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      compaction: {
        anchorMessageId: 'tool-compact',
        summary: 'Earlier history summary',
        compactedAt: 1,
        triggerToolCallId: 'compact-1',
      },
    })

    expect(requestMessages[1]).toEqual({
      role: 'user',
      content: expect.stringContaining('Earlier history summary'),
    })
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'assistant' && message.content === 'checking files',
      ),
    ).toBe(true)
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'tool' && message.tool_call.id === 'compact-1',
      ),
    ).toBe(true)
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'assistant' && message.content === 'old answer',
      ),
    ).toBe(false)
    expect(requestMessages.at(-1)).toEqual({
      role: 'user',
      content: expect.stringContaining(
        'Resume the task that was active immediately before compaction.',
      ),
    })
  })

  it('does not append compact resume instruction after a new user turn', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'assistant',
          id: 'assistant-tools',
          content: 'checking files',
          toolCallRequests: [
            {
              id: 'compact-1',
              name: 'yolo_local__context_compact',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-compact',
          toolCalls: [
            {
              request: {
                id: 'compact-1',
                name: 'yolo_local__context_compact',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: JSON.stringify({
                    tool: 'context_compact',
                    toolCallId: 'compact-1',
                    operation: 'compact_restart',
                  }),
                },
              },
            },
          ],
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: 'new turn after compact',
          mentionables: [],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      compaction: {
        anchorMessageId: 'tool-compact',
        summary: 'Earlier history summary',
        compactedAt: 1,
        triggerToolCallId: 'compact-1',
      },
    })

    expect(requestMessages.at(-1)).toEqual({
      role: 'user',
      content: 'new turn after compact',
    })
  })

  it('injects manual compaction summary even without a compact tool boundary', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'old prompt',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: 'old answer',
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      compaction: {
        anchorMessageId: 'assistant-1',
        summary: 'Earlier history summary',
        compactedAt: 1,
      },
    })

    expect(requestMessages[1]).toEqual({
      role: 'user',
      content: expect.stringContaining('Earlier history summary'),
    })
    expect(
      requestMessages.some(
        (message) =>
          message.role === 'assistant' && message.content === 'old answer',
      ),
    ).toBe(false)
    expect(requestMessages.at(-1)).toEqual({
      role: 'user',
      content: expect.stringContaining(
        'Resume the task that was active immediately before compaction.',
      ),
    })
  })

  it('uses the latest compaction entry when multiple compactions exist', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'old prompt',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: 'old answer',
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: 'new follow-up',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-2',
          content: 'new answer',
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      compaction: [
        {
          anchorMessageId: 'assistant-1',
          summary: 'Earlier history summary',
          compactedAt: 1,
        },
        {
          anchorMessageId: 'assistant-2',
          summary: 'Latest history summary',
          compactedAt: 2,
        },
      ],
    })

    expect(requestMessages[1]).toEqual({
      role: 'user',
      content: expect.stringContaining('Latest history summary'),
    })
    expect(requestMessages[1]).not.toEqual({
      role: 'user',
      content: expect.stringContaining('Earlier history summary'),
    })
  })

  it('does not reuse an older compact tool boundary after a newer manual compaction', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'old prompt',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: 'old answer',
        },
        {
          role: 'assistant',
          id: 'assistant-tools',
          content: '好的，我来帮您压缩上下文。',
          toolCallRequests: [
            {
              id: 'compact-1',
              name: 'yolo_local__context_compact',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-compact',
          toolCalls: [
            {
              request: {
                id: 'compact-1',
                name: 'yolo_local__context_compact',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: JSON.stringify({
                    tool: 'context_compact',
                    toolCallId: 'compact-1',
                    operation: 'compact_restart',
                  }),
                },
              },
            },
          ],
        },
        {
          role: 'assistant',
          id: 'assistant-after-compact',
          content: '上下文压缩已完成。现在我们可以继续工作了。',
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: '在吗',
          mentionables: [],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-1',
      compaction: [
        {
          anchorMessageId: 'tool-compact',
          summary: 'Earlier history summary',
          compactedAt: 1,
          triggerToolCallId: 'compact-1',
        },
        {
          anchorMessageId: 'assistant-after-compact',
          summary: 'Latest manual summary',
          compactedAt: 2,
        },
      ],
    })

    expect(requestMessages).toEqual([
      expect.objectContaining({ role: 'system' }),
      expect.objectContaining({
        role: 'user',
        content: expect.stringContaining('Latest manual summary'),
      }),
      {
        role: 'user',
        content: '在吗',
      },
    ])
  })

  it('preserves all messages when history exceeds 32', async () => {
    const app = {
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
      },
    } as unknown as ReturnType<typeof createMockApp>

    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )

    // Build 34 messages (17 user + 17 assistant alternating), first user is the one we track
    const historyMessages: Parameters<
      typeof builder.generateRequestMessages
    >[0]['messages'] = []
    for (let i = 0; i < 34; i++) {
      if (i % 2 === 0) {
        historyMessages.push({
          role: 'user',
          id: `user-${i}`,
          content: null,
          promptContent: i === 0 ? 'first user message' : `user message ${i}`,
          mentionables: [],
        })
      } else {
        historyMessages.push({
          role: 'assistant',
          id: `assistant-${i}`,
          content: `assistant reply ${i}`,
        })
      }
    }

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: historyMessages,
      hasTools: false,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conversation-truncation-regression',
    })

    const systemMessages = requestMessages.filter((m) => m.role === 'system')
    const nonSystemMessages = requestMessages.filter((m) => m.role !== 'system')

    // No truncation: total = system + all 34 history messages
    expect(requestMessages).toHaveLength(systemMessages.length + 34)

    // First non-system message must be the earliest user message
    expect(nonSystemMessages[0]).toEqual({
      role: 'user',
      content: 'first user message',
    })
  })
})

describe('RequestContextBuilder project instructions injection', () => {
  function makeApp(rootFiles: Map<string, string>) {
    return {
      metadataCache: { getFileCache: jest.fn(() => null) },
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
        cachedRead: jest.fn(async (file: { path: string }) => {
          return rootFiles.get(file.path) ?? ''
        }),
        getAbstractFileByPath: jest.fn((path: string) => {
          if (!rootFiles.has(path)) return null
          const file = Object.assign(new TFile(), { path })
          ;(
            file as unknown as { parent: InstanceType<typeof TFolder> }
          ).parent = Object.assign(new TFolder(), { path: '', parent: null })
          return file
        }),
        getRoot: jest.fn(() =>
          Object.assign(new TFolder(), { path: '', parent: null }),
        ),
        getFileByPath: jest.fn(() => null),
        getFolderByPath: jest.fn(() => null),
        getMarkdownFiles: jest.fn(() => []),
      },
    }
  }

  const baseSettings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: true,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  async function buildSystemContent(
    app: ReturnType<typeof makeApp>,
    settings: YoloSettings,
    project?: ChatProject,
  ): Promise<string> {
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
      {
        getProject: () => project ?? null,
      },
    )
    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conv-pi',
    })
    const system = requestMessages.find((m) => m.role === 'system')
    expect(system).toBeDefined()
    return typeof system!.content === 'string' ? system!.content : ''
  }

  it('does not inject project instructions by default (no assistant selected)', async () => {
    const app = makeApp(
      new Map([
        ['AGENTS.md', 'rule from agents'],
        ['CLAUDE.md', 'rule from claude'],
      ]),
    )
    const content = await buildSystemContent(app, baseSettings)
    expect(content).not.toContain('## Project instructions: AGENTS.md')
    expect(content).not.toContain('## Project instructions: CLAUDE.md')
  })

  it('injects AGENTS.md and CLAUDE.md when current assistant enables it explicitly', async () => {
    const app = makeApp(
      new Map([
        ['AGENTS.md', 'rule from agents'],
        ['CLAUDE.md', 'rule from claude'],
      ]),
    )
    const settings = {
      ...baseSettings,
      currentAssistantId: 'a-1',
      assistants: [
        {
          id: 'a-1',
          name: 'Enabled',
          systemPrompt: '',
          enableProjectInstructions: true,
        },
      ],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings)
    expect(content).toContain('## Project instructions: AGENTS.md')
    expect(content).toContain('rule from agents')
    expect(content).toContain('## Project instructions: CLAUDE.md')
    expect(content).toContain('rule from claude')
    // Project instructions should appear after the base behavior section,
    // not as the first thing in the system message.
    const projectIdx = content.indexOf('project instructions in the vault')
    expect(projectIdx).toBeGreaterThan(0)
  })

  it('inside a project, always reads project instructions even when the assistant disables them', async () => {
    const app = makeApp(new Map([['AGENTS.md', 'rule from agents']]))
    const settings = {
      ...baseSettings,
      currentAssistantId: 'a-1',
      assistants: [
        {
          id: 'a-1',
          name: 'Disabled',
          systemPrompt: '',
          enableProjectInstructions: false,
        },
      ],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings, {
      id: 'p-1',
      name: 'Thesis',
      workspaceScope: { enabled: false, include: [], exclude: [] },
      createdAt: 0,
      updatedAt: 0,
    })
    expect(content).toContain('## Project instructions: AGENTS.md')
    expect(content).toContain('rule from agents')
  })

  it("inside a project, the project's workspace scope replaces the assistant's", async () => {
    const app = makeApp(new Map())
    const settings = {
      ...baseSettings,
      currentAssistantId: 'a-1',
      assistants: [
        {
          id: 'a-1',
          name: 'Scoped',
          systemPrompt: '',
          workspaceScope: {
            enabled: true,
            include: ['assistant-only/'],
            exclude: [],
          },
        },
      ],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings, {
      id: 'p-1',
      name: 'Thesis',
      workspaceScope: { enabled: true, include: ['thesis/'], exclude: [] },
      createdAt: 0,
      updatedAt: 0,
    })
    expect(content).toContain('thesis/')
    expect(content).not.toContain('assistant-only/')
  })

  it('omits project instructions when current assistant disables it explicitly', async () => {
    const app = makeApp(new Map([['CLAUDE.md', 'rule from claude']]))
    const settings = {
      ...baseSettings,
      currentAssistantId: 'a-1',
      assistants: [
        {
          id: 'a-1',
          name: 'Disabled',
          systemPrompt: '',
          enableProjectInstructions: false,
        },
      ],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings)
    expect(content).not.toContain('## Project instructions: CLAUDE.md')
    expect(content).not.toContain('rule from claude')
  })

  it('defaults to disabled when currentAssistantId points to a non-existent assistant', async () => {
    const app = makeApp(new Map([['CLAUDE.md', 'rule from claude']]))
    const settings = {
      ...baseSettings,
      currentAssistantId: 'missing-id',
      assistants: [
        {
          id: 'other-id',
          name: 'Other',
          systemPrompt: '',
          enableProjectInstructions: true,
        },
      ],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings)
    expect(content).not.toContain('## Project instructions: CLAUDE.md')
    expect(content).not.toContain('rule from claude')
  })

  it('defaults to disabled when assistant exists but enableProjectInstructions is undefined', async () => {
    const app = makeApp(new Map([['CLAUDE.md', 'rule from claude']]))
    const settings = {
      ...baseSettings,
      currentAssistantId: 'a-1',
      assistants: [{ id: 'a-1', name: 'Default', systemPrompt: '' }],
    } as unknown as YoloSettings
    const content = await buildSystemContent(app, settings)
    expect(content).not.toContain('## Project instructions: CLAUDE.md')
  })

  it('omits project instructions section when neither file exists', async () => {
    const app = makeApp(new Map())
    const content = await buildSystemContent(app, baseSettings)
    expect(content).not.toContain('## Project instructions: AGENTS.md')
    expect(content).not.toContain('## Project instructions: CLAUDE.md')
    expect(content).not.toContain('project instructions in the vault')
  })
})

describe('RequestContextBuilder generateRequestMessages stamped context', () => {
  const baseSettings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: true,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  function makeApp() {
    return {
      metadataCache: { getFileCache: jest.fn(() => null) },
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
        cachedRead: jest.fn(async () => ''),
        getFileByPath: jest.fn(() => null),
        getFolderByPath: jest.fn(() => null),
      },
    }
  }

  const stampedContext = [
    { type: 'text' as const, text: '# Current Context\nFile: notes/focus.md' },
  ]
  const textOf = (content: unknown): string =>
    Array.isArray(content)
      ? (content as Array<{ type: string; text?: string }>)
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('')
      : String(content)

  it('sends the context stamped on a user message after its content', async () => {
    const builder = new RequestContextBuilder(
      makeApp() as never,
      baseSettings,
      assistantFor(baseSettings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'hello',
          mentionables: [],
          injectedContext: stampedContext,
        },
      ],
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conv-1',
    })

    const userMessages = requestMessages.filter((m) => m.role === 'user')
    expect(userMessages).toHaveLength(1)
    expect(userMessages[0].content).toEqual([
      { type: 'text', text: 'hello' },
      ...stampedContext,
    ])
  })

  // Mid tool loop the request must end with the tool result, not a context
  // message that the next request would drop.
  it('keeps stamped context on its own message during a tool loop', async () => {
    const emptyArgs = createCompleteToolCallArguments({ value: {} })
    const builder = new RequestContextBuilder(
      makeApp() as never,
      baseSettings,
      assistantFor(baseSettings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'do something',
          mentionables: [],
          injectedContext: stampedContext,
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: '',
          toolCallRequests: [
            {
              id: 'tool-call-1',
              name: 'yolo_local__fs_read',
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-1',
          toolCalls: [
            {
              request: {
                id: 'tool-call-1',
                name: 'yolo_local__fs_read',
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: { type: 'text', text: 'file content' },
              },
            },
          ],
        },
      ],
      hasTools: true,
      model: {
        provider: 'openai',
        model: 'gpt-test',
        name: 'gpt-test',
      } as never,
      conversationId: 'conv-2',
    })

    expect(requestMessages.at(-1)?.role).toBe('tool')
    const userMessages = requestMessages.filter((m) => m.role === 'user')
    expect(userMessages).toHaveLength(1)
    expect(textOf(userMessages[0].content)).toContain('notes/focus.md')
  })
})

describe('RequestContextBuilder native reply replay', () => {
  const nativeParts = { gemini: { parts: [{ text: 'native' }] } }
  const build = (requestModelId: string) =>
    new RequestContextBuilder(
      {
        metadataCache: { getFileCache: jest.fn(() => null) },
        vault: {
          adapter: {
            exists: jest.fn().mockResolvedValue(false),
            mkdir: jest.fn().mockResolvedValue(undefined),
            read: jest.fn().mockResolvedValue(''),
            write: jest.fn().mockResolvedValue(undefined),
          },
          cachedRead: jest.fn(async () => ''),
          getFileByPath: jest.fn(() => null),
          getFolderByPath: jest.fn(() => null),
        },
      } as never,
      {
        systemPrompt: '',
        assistants: [],
        chatOptions: {},
        skills: {},
      } as unknown as YoloSettings,
      assistantFor(),
    ).generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'assistant-1',
          content: 'hello',
          metadata: {
            model: { id: 'gemini-a' } as never,
            providerMetadata: nativeParts as never,
          },
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: 'again',
          mentionables: [],
        },
      ],
      model: { id: requestModelId, model: requestModelId } as never,
      conversationId: 'conv-replay',
    })

  const assistantOf = (messages: RequestMessage[]) =>
    messages.find((m) => m.role === 'assistant') as Extract<
      RequestMessage,
      { role: 'assistant' }
    >

  it('hands the native reply back to the model that wrote it', async () => {
    expect(assistantOf(await build('gemini-a')).providerMetadata).toEqual(
      nativeParts,
    )
  })

  it('rebuilds the reply for a different model', async () => {
    const assistant = assistantOf(await build('gemini-b'))
    expect(assistant.providerMetadata).toBeUndefined()
    expect(assistant.content).toBe('hello')
  })
})

describe('stripUnsupportedImages', () => {
  const visionModel = {
    id: 'v/vision',
    modalities: ['text', 'vision'],
  } as unknown as ChatModel

  const textOnlyModel = {
    id: 'v/text',
    modalities: ['text'],
  } as unknown as ChatModel

  const imageUrlPart: ContentPart = {
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,AAA' },
  }
  const textPart: ContentPart = { type: 'text', text: 'hello' }

  it('returns messages unchanged when model supports vision', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: [imageUrlPart, textPart] },
    ]
    expect(stripUnsupportedImages(messages, visionModel)).toBe(messages)
  })

  it('replaces image_url parts with placeholder text for text-only model', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: [imageUrlPart, textPart] },
    ]
    const result = stripUnsupportedImages(messages, textOnlyModel)
    expect(result).not.toBe(messages)
    const content = result[0]?.content as ContentPart[]
    expect(content).toHaveLength(2)
    expect(content[0]).toEqual({
      type: 'text',
      text: '[图片已省略：模型不支持视觉]',
    })
    expect(content[1]).toEqual(textPart)
  })

  it('handles user message that is all images — result has only placeholder text parts', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: [imageUrlPart, imageUrlPart] },
    ]
    const result = stripUnsupportedImages(messages, textOnlyModel)
    const content = result[0]?.content as ContentPart[]
    expect(content).toHaveLength(2)
    expect(content.every((p) => p.type === 'text')).toBe(true)
  })

  it('does not touch messages whose content is a string', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: 'plain text' },
      { role: 'system', content: 'system prompt' },
    ]
    const result = stripUnsupportedImages(messages, textOnlyModel)
    expect(result[0]?.content).toBe('plain text')
    expect(result[1]?.content).toBe('system prompt')
  })

  it('strips images from a user message appended after tool calls (tool image path)', () => {
    // Images from tool calls are appended as a user message with content array
    const messages: RequestMessage[] = [
      {
        role: 'tool',
        tool_call: {
          id: 'tc1',
          name: 'fs_read',
          arguments: createCompleteToolCallArguments({ value: {} }),
        },
        content: 'text result',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: '[Images from tool call: fs_read]' },
          imageUrlPart,
        ],
      },
    ]
    const result = stripUnsupportedImages(messages, textOnlyModel)
    // tool message untouched (string content)
    expect(result[0]?.content).toBe('text result')
    // user message: image replaced
    const userContent = result[1]?.content as ContentPart[]
    expect(userContent[1]).toEqual({
      type: 'text',
      text: '[图片已省略：模型不支持视觉]',
    })
  })

  it('strips images when model is null (conservative: unknown model treated as text-only)', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: [imageUrlPart] },
    ]
    // null model → chatModelSupportsVision returns false → images stripped
    const result = stripUnsupportedImages(messages, null)
    const content = result[0]?.content as ContentPart[]
    expect(content[0]).toEqual({
      type: 'text',
      text: '[图片已省略：模型不支持视觉]',
    })
  })
})

// ──────────────────────────────────────────────────────────────────────────────
// parseToolMessage document hoisting
// ──────────────────────────────────────────────────────────────────────────────

describe('parseToolMessage document hoisting', () => {
  const emptyArgs = createCompleteToolCallArguments({ value: {} })

  const mockApp = {
    vault: {
      adapter: {
        exists: jest.fn().mockResolvedValue(false),
        mkdir: jest.fn().mockResolvedValue(undefined),
        read: jest.fn().mockResolvedValue(''),
        write: jest.fn().mockResolvedValue(undefined),
      },
    },
  }

  const mockSettings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    yolo: { baseDir: 'YOLO' },
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
    // A PDF-capable model so prepareDocumentsForModel doesn't strip document parts.
    chatModels: [
      {
        id: 'pdf-provider/pdf-model',
        providerId: 'pdf-provider',
        model: 'pdf-model',
        modalities: ['text', 'vision', 'pdf'],
      },
    ],
  } as unknown as YoloSettings

  // Use this model ID when building request messages so the PDF modality gate passes.
  const PDF_MODEL_ID = 'pdf-provider/pdf-model'

  /**
   * Build a minimal conversation with one assistant turn (with tool calls),
   * one tool response turn carrying the given contentParts, and a final user
   * message. Returns the generated request messages.
   */
  const buildMessagesWithToolResponse = async (
    toolName: string,
    contentParts: ContentPart[],
  ) => {
    const builder = new RequestContextBuilder(
      mockApp as never,
      mockSettings,
      assistantFor(mockSettings),
    )
    return builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'user-1',
          content: null,
          promptContent: 'read some file',
          mentionables: [],
        },
        {
          role: 'assistant',
          id: 'asst-1',
          content: 'ok',
          toolCallRequests: [
            {
              id: 'tc-1',
              name: toolName,
              arguments: emptyArgs,
            },
          ],
        },
        {
          role: 'tool',
          id: 'tool-1',
          toolCalls: [
            {
              request: {
                id: 'tc-1',
                name: toolName,
                arguments: emptyArgs,
              },
              response: {
                status: ToolCallResponseStatus.Success,
                data: {
                  type: 'text',
                  text: 'tool result text',
                  contentParts,
                },
              },
            },
          ],
        },
        {
          role: 'user',
          id: 'user-2',
          content: null,
          promptContent: 'follow-up',
          mentionables: [],
        },
      ],
      hasTools: true,
      // Use a PDF-capable model so prepareDocumentsForModel passes document parts through.
      model: {
        id: PDF_MODEL_ID,
        providerId: 'pdf-provider',
        model: 'pdf-model',
        name: 'pdf-model',
        modalities: ['text', 'vision', 'pdf'],
      } as never,
      conversationId: 'conv-doc-hoist',
    })
  }

  it('hoists document part from tool response into follow-up user message', async () => {
    const documentPart: ContentPart = {
      type: 'document',
      mediaType: 'application/pdf',
      name: 'report.pdf (pages 1–3)',
      data: 'base64data',
      pageCount: 3,
    }

    const messages = await buildMessagesWithToolResponse(
      'yolo_local__fs_read',
      [documentPart],
    )

    // There should be a user message with the document part and a header label.
    const userMessages = messages.filter((m) => m.role === 'user')
    const hoistMsg = userMessages.find(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((p) => p.type === 'document'),
    )
    expect(hoistMsg).toBeDefined()
    const content = hoistMsg!.content as ContentPart[]
    const headerPart = content.find((p) => p.type === 'text')
    expect(headerPart?.type === 'text' && headerPart.text).toContain(
      'PDF attachments from tool call',
    )
    // Model-facing text, so the built-in is named the way the model knows it.
    expect(headerPart?.type === 'text' && headerPart.text).toContain('fs_read')
    expect(headerPart?.type === 'text' && headerPart.text).not.toContain(
      'yolo_local__',
    )
    const docPart = content.find((p) => p.type === 'document')
    expect(docPart).toEqual(documentPart)
  })

  it('replays a built-in tool call under its model-facing short name', async () => {
    // Messages persist the fully qualified name; the request must show the
    // model the same name its `tools` field registered, on both the call and
    // the result that answers it (Gemini pairs the two by name).
    const messages = await buildMessagesWithToolResponse(
      'yolo_local__fs_read',
      [],
    )

    const assistant = messages.find((m) => m.role === 'assistant')
    expect(
      assistant?.role === 'assistant' &&
        assistant.tool_calls?.map((call) => call.name),
    ).toEqual(['fs_read'])

    const toolMessage = messages.find((m) => m.role === 'tool')
    expect(toolMessage?.role === 'tool' && toolMessage.tool_call.name).toBe(
      'fs_read',
    )
  })

  it('keeps an MCP tool call fully qualified when replaying it', async () => {
    const messages = await buildMessagesWithToolResponse(
      'github__create_issue',
      [],
    )

    const assistant = messages.find((m) => m.role === 'assistant')
    expect(
      assistant?.role === 'assistant' &&
        assistant.tool_calls?.map((call) => call.name),
    ).toEqual(['github__create_issue'])

    const toolMessage = messages.find((m) => m.role === 'tool')
    expect(toolMessage?.role === 'tool' && toolMessage.tool_call.name).toBe(
      'github__create_issue',
    )
  })

  it('hoists image_url part alone → header is "Images from tool call"', async () => {
    const imagePart: ContentPart = {
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAA' },
    }

    const messages = await buildMessagesWithToolResponse(
      'yolo_local__fs_read',
      [imagePart],
    )

    const userMessages = messages.filter((m) => m.role === 'user')
    const hoistMsg = userMessages.find(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((p) => p.type === 'image_url'),
    )
    expect(hoistMsg).toBeDefined()
    const content = hoistMsg!.content as ContentPart[]
    const headerPart = content.find((p) => p.type === 'text')
    expect(headerPart?.type === 'text' && headerPart.text).toContain(
      'Images from tool call',
    )
  })

  it('tells the model about a history image whose cache:// ref did not resolve', async () => {
    const unresolvedPart: ContentPart = {
      type: 'image_url',
      image_url: { url: 'cache://abc123', cacheKey: 'abc123' },
    }

    const messages = await buildMessagesWithToolResponse(
      'yolo_local__fs_read',
      [unresolvedPart],
    )

    const sentParts = messages
      .filter((m) => m.role === 'user' && Array.isArray(m.content))
      .flatMap((m) => m.content as ContentPart[])
    expect(
      sentParts.some(
        (p) => p.type === 'image_url' && p.image_url.url.startsWith('cache://'),
      ),
    ).toBe(false)
    expect(sentParts).toContainEqual({
      type: 'text',
      text: expect.stringContaining('Image unavailable'),
    })
    // The conversation keeps the ref for devices that can still resolve it.
    expect(unresolvedPart.image_url.url).toBe('cache://abc123')
  })

  it('mixed image + document → header is "Attachments from tool call"', async () => {
    const imagePart: ContentPart = {
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,BBB' },
    }
    const documentPart: ContentPart = {
      type: 'document',
      mediaType: 'application/pdf',
      name: 'file.pdf',
      data: 'base64',
    }

    const messages = await buildMessagesWithToolResponse(
      'yolo_local__fs_read',
      [imagePart, documentPart],
    )

    const userMessages = messages.filter((m) => m.role === 'user')
    const hoistMsg = userMessages.find(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((p) => p.type === 'image_url' || p.type === 'document'),
    )
    expect(hoistMsg).toBeDefined()
    const content = hoistMsg!.content as ContentPart[]
    const headerPart = content.find((p) => p.type === 'text')
    expect(headerPart?.type === 'text' && headerPart.text).toContain(
      'Attachments from tool call',
    )
  })
})

describe('RequestContextBuilder system prompt freezing', () => {
  const baseSettings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    yolo: { baseDir: 'YOLO' },
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  const model = {
    provider: 'openai',
    model: 'gpt-test',
    name: 'gpt-test',
  } as never

  const userMessages: ChatUserMessage[] = [
    {
      role: 'user',
      id: 'u1',
      content: null,
      promptContent: 'hello',
      mentionables: [],
    },
  ]

  const memMock = jest.mocked(readMemoryIndexes)

  const makeApp = () =>
    createMockApp({ files: [], fileContents: new Map() }) as never

  const getSystemContent = (messages: RequestMessage[]): string => {
    const system = messages.find((message) => message.role === 'system')
    if (!system || typeof system.content !== 'string') {
      throw new Error('Expected a string system message')
    }
    return system.content
  }

  afterAll(() => {
    memMock.mockResolvedValue({ global: null, assistant: null, project: null })
  })

  it('does not include skill loading guidance in generic tool instructions', async () => {
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
    )

    memMock.mockResolvedValue({ global: null, assistant: null, project: null })

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-no-skills',
      hasTools: true,
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain('shows the user every tool call')
    expect(systemContent).toContain(
      'Before calling file-reading tools, use relevant content already present in the conversation, especially <user_selected_content> and prior tool results.',
    )
    expect(systemContent).toContain(
      'Do not re-read the same or an overlapping range; if more context is necessary, read only the smallest missing range.',
    )
    expect(systemContent).not.toContain(
      'If available skills are listed, use yolo_local__fs_read',
    )
  })

  it('requires Obsidian-compatible math delimiters', async () => {
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
    )

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-math-format',
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain(
      'use Obsidian-compatible LaTeX delimiters: $...$ for inline math and $$...$$ for display math',
    )
    expect(systemContent).toContain(
      'Put opening and closing $$ delimiters on separate lines.',
    )
    expect(systemContent).toContain('Do not use \\(...\\) or \\[...\\].')
  })

  it('describes the active workspace scope in the system prompt', async () => {
    const settings = {
      ...baseSettings,
      currentAssistantId: 'agent-1',
      assistants: [
        {
          id: 'agent-1',
          name: 'Scoped agent',
          systemPrompt: '',
          workspaceScope: {
            enabled: true,
            include: ['Notes', 'Projects'],
            exclude: ['Notes/Private'],
          },
        },
      ],
    } as unknown as YoloSettings
    const builder = new RequestContextBuilder(
      makeApp(),
      settings,
      assistantFor(settings),
    )

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-workspace-scope',
      hasTools: true,
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain(`<workspace_scope>
- Included paths: Notes, Projects`)
    expect(systemContent).toContain(
      'If the task requires an out-of-scope path, tell the user about the workspace restriction.',
    )
    // #577: exclude paths must never be surfaced to the model — the tool
    // layer enforces them regardless of what the prompt says.
    expect(systemContent).not.toContain('Notes/Private')
    expect(systemContent).not.toContain('Excluded paths')
  })

  it('describes exclude-only scope without leaking the excluded paths', async () => {
    const settings = {
      ...baseSettings,
      currentAssistantId: 'agent-1',
      assistants: [
        {
          id: 'agent-1',
          name: 'Scoped agent',
          systemPrompt: '',
          workspaceScope: {
            enabled: true,
            include: [],
            exclude: ['Private'],
          },
        },
      ],
    } as unknown as YoloSettings
    const builder = new RequestContextBuilder(
      makeApp(),
      settings,
      assistantFor(settings),
    )

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-workspace-exclude-only',
      hasTools: true,
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain('<workspace_scope>')
    expect(systemContent).toContain(
      'Some vault paths are outside your working range.',
    )
    // #577: exclude paths must never be surfaced to the model — the tool
    // layer enforces them regardless of what the prompt says.
    expect(systemContent).not.toContain('Private')
    expect(systemContent).not.toContain('Included paths')
    expect(systemContent).not.toContain('Excluded paths')
  })

  it('omits an enabled but unrestricted workspace scope', async () => {
    const settings = {
      ...baseSettings,
      currentAssistantId: 'agent-1',
      assistants: [
        {
          id: 'agent-1',
          name: 'Unrestricted agent',
          systemPrompt: '',
          workspaceScope: {
            enabled: true,
            include: [],
            exclude: [],
          },
        },
      ],
    } as unknown as YoloSettings
    const builder = new RequestContextBuilder(
      makeApp(),
      settings,
      assistantFor(settings),
    )

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-workspace-unrestricted',
      hasTools: true,
      systemPromptSnapshotMode: 'create',
    })

    expect(getSystemContent(messages)).not.toContain('<workspace_scope>')
  })

  it('refreshes the frozen prompt when on-demand tool availability changes', async () => {
    const store = new SystemPromptSnapshotStore()
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )

    memMock.mockResolvedValue({ global: null, assistant: null, project: null })

    const withoutOnDemand = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-on-demand',
      hasTools: true,
      hasOnDemandTools: false,
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(withoutOnDemand)).not.toContain('ON-DEMAND')

    const withOnDemand = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-on-demand',
      hasTools: true,
      hasOnDemandTools: true,
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(withOnDemand)).toContain(
      'Tools listed in <tool_catalog>',
    )
  })

  it('always includes the authoritative tool policy', async () => {
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
    )

    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-tool-policy',
      hasTools: false,
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain('Only use tools exposed in this request')
    expect(systemContent).toContain(
      'Never simulate unavailable tool calls or claim an action succeeded without a successful tool result',
    )
  })

  it('injects memory rules unconditionally, naming the resolved memory directories', async () => {
    const pathsMock = jest.mocked(resolveMemoryDirPaths)
    pathsMock.mockReturnValue({
      global: 'Custom/memory/global',
      assistant: 'Custom/memory/Scoped agent',
      project: null,
    })
    memMock.mockResolvedValue({ global: null, assistant: null, project: null })

    try {
      const builder = new RequestContextBuilder(
        makeApp(),
        baseSettings,
        assistantFor(baseSettings),
      )
      const messages = await builder.generateRequestMessages({
        runKind: CHAT_RUN,
        messages: userMessages,
        model,
        conversationId: 'conv-memory-rules',
        // No memory tools, no memory content: the rules still ship, otherwise a
        // first-time user's model would never learn memory exists.
        systemPromptSnapshotMode: 'create',
      })

      const systemContent = getSystemContent(messages)
      expect(systemContent).toContain('<memory_rules>')
      expect(systemContent).toContain('`Custom/memory/global/`')
      expect(systemContent).toContain('`Custom/memory/Scoped agent/`')
      // No index content anywhere -> the <memory> block itself is omitted.
      expect(systemContent).not.toContain('<memory>')
    } finally {
      pathsMock.mockReturnValue({
        global: 'YOLO/memory/global',
        assistant: null,
        project: null,
      })
    }
  })

  it('names the project memory directory and injects its index inside a project', async () => {
    const pathsMock = jest.mocked(resolveMemoryDirPaths)
    pathsMock.mockReturnValue({
      global: 'YOLO/memory/global',
      assistant: 'YOLO/memory/Scoped agent',
      project: 'YOLO/memory/projects/Thesis',
    })
    memMock.mockResolvedValue({
      global: null,
      assistant: null,
      project: 'PROJECT_MEMORY',
    })

    try {
      const builder = new RequestContextBuilder(
        makeApp(),
        baseSettings,
        assistantFor(baseSettings),
      )
      const messages = await builder.generateRequestMessages({
        runKind: CHAT_RUN,
        messages: userMessages,
        model,
        conversationId: 'conv-memory-project',
        systemPromptSnapshotMode: 'create',
      })

      const systemContent = getSystemContent(messages)
      expect(systemContent).toContain('<project>\nPROJECT_MEMORY\n</project>')
      expect(systemContent).toContain(
        '`YOLO/memory/projects/Thesis/` only to this project',
      )
    } finally {
      pathsMock.mockReturnValue({
        global: 'YOLO/memory/global',
        assistant: null,
        project: null,
      })
      memMock.mockResolvedValue({
        global: null,
        assistant: null,
        project: null,
      })
    }
  })

  it('omits the assistant location from memory rules when no assistant is active', async () => {
    memMock.mockResolvedValue({ global: null, assistant: null, project: null })
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
    )
    const messages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-memory-rules-global-only',
      systemPromptSnapshotMode: 'create',
    })

    const systemContent = getSystemContent(messages)
    expect(systemContent).toContain(
      '- Location: `YOLO/memory/global/` applies to every assistant.',
    )
    expect(systemContent).not.toContain('only to this one')
  })

  it('freezes memory in the system prompt for the conversation lifetime (create mode)', async () => {
    const store = new SystemPromptSnapshotStore()
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )

    memMock.mockResolvedValue({
      global: 'MEM_V1',
      assistant: null,
      project: null,
    })
    memMock.mockClear()

    const first = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(first)).toContain('MEM_V1')

    // MEMORY.md is rewritten mid-conversation (e.g. an fs_write tool call).
    memMock.mockResolvedValue({
      global: 'MEM_V2',
      assistant: null,
      project: null,
    })

    const second = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    // Frozen: still V1, and memory was not re-read for the second iteration.
    expect(getSystemContent(second)).toContain('MEM_V1')
    expect(getSystemContent(second)).not.toContain('MEM_V2')
    expect(memMock).toHaveBeenCalledTimes(1)

    // A fresh conversation picks up the latest memory.
    const other = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-2',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(other)).toContain('MEM_V2')
  })

  it('refreshes on the next real request after an external prompt source change', async () => {
    const store = new SystemPromptSnapshotStore()
    let revision = 0
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
        getPromptSourceRevision: () => revision,
      },
    )

    memMock.mockResolvedValue({
      global: 'MEM_V1',
      assistant: null,
      project: null,
    })
    memMock.mockClear()

    const first = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(first)).toContain('MEM_V1')

    revision += 1
    memMock.mockResolvedValue({
      global: 'MEM_EXTERNAL',
      assistant: null,
      project: null,
    })

    const second = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })

    expect(getSystemContent(second)).toContain('MEM_EXTERNAL')
    expect(memMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes memory in the system prompt after conversation compaction', async () => {
    const store = new SystemPromptSnapshotStore()
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )

    memMock.mockResolvedValue({
      global: 'MEM_BEFORE_COMPACT',
      assistant: null,
      project: null,
    })
    memMock.mockClear()

    const beforeCompact = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(beforeCompact)).toContain('MEM_BEFORE_COMPACT')

    memMock.mockResolvedValue({
      global: 'MEM_AFTER_COMPACT',
      assistant: null,
      project: null,
    })

    const afterMemoryWrite = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(afterMemoryWrite)).toContain('MEM_BEFORE_COMPACT')
    expect(getSystemContent(afterMemoryWrite)).not.toContain(
      'MEM_AFTER_COMPACT',
    )

    const afterCompact = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      compaction: {
        anchorMessageId: 'tool-compact',
        summary: 'Earlier context summary',
        compactedAt: 1,
        triggerToolCallId: 'compact-1',
      },
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(afterCompact)).toContain('MEM_AFTER_COMPACT')
    expect(memMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes the snapshot when a prompt-relevant setting changes', async () => {
    const store = new SystemPromptSnapshotStore()
    memMock.mockResolvedValue({ global: 'MEM', assistant: null, project: null })

    const builderA = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )
    const a = await builderA.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(a)).not.toContain('CUSTOM_SP')

    // settings.systemPrompt changes -> fingerprint changes -> snapshot refreshes
    // even within the same conversationId (a new RCB instance, shared store).
    const builderB = new RequestContextBuilder(
      makeApp(),
      { ...baseSettings, systemPrompt: 'CUSTOM_SP' } as unknown as YoloSettings,
      assistantFor(baseSettings),
      { systemPromptSnapshotStore: store },
    )
    const b = await builderB.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(b)).toContain('CUSTOM_SP')
  })

  it('injects runtime mode prompt and refreshes when it changes', async () => {
    const store = new SystemPromptSnapshotStore()
    memMock.mockResolvedValue({ global: 'MEM', assistant: null, project: null })

    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )
    const ask = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      runtimeModePrompt: '<runtime_mode>Ask mode prompt</runtime_mode>',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(ask)).toContain('Ask mode prompt')

    const agent = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(agent)).not.toContain('Ask mode prompt')
  })

  it('does NOT refresh the snapshot for a setting that never reaches the system prompt', async () => {
    const store = new SystemPromptSnapshotStore()
    memMock.mockResolvedValue({
      global: 'MEM_V1',
      assistant: null,
      project: null,
    })

    const builderA = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )
    const a = await builderA.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(a)).toContain('MEM_V1')

    // Memory changes AND an unrelated, non-system setting (chatOptions) changes.
    // The fingerprint must be unchanged, so the frozen V1 snapshot is kept.
    memMock.mockResolvedValue({
      global: 'MEM_V2',
      assistant: null,
      project: null,
    })
    const builderB = new RequestContextBuilder(
      makeApp(),
      {
        ...baseSettings,
        chatOptions: {
          includeCurrentFileContent: true,
          mentionContextMode: 'full',
        },
      } as unknown as YoloSettings,
      assistantFor(baseSettings),
      { systemPromptSnapshotStore: store },
    )
    const b = await builderB.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(b)).toContain('MEM_V1')
    expect(getSystemContent(b)).not.toContain('MEM_V2')
  })

  it('reuse mode never freezes ahead of the real request', async () => {
    const store = new SystemPromptSnapshotStore()
    const builder = new RequestContextBuilder(
      makeApp(),
      baseSettings,
      assistantFor(baseSettings),
      {
        systemPromptSnapshotStore: store,
      },
    )

    memMock.mockResolvedValue({
      global: 'MEM_V1',
      assistant: null,
      project: null,
    })
    const estimate = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'reuse',
    })
    expect(getSystemContent(estimate)).toContain('MEM_V1')

    // The estimate must not have frozen V1: the real request sees current memory.
    memMock.mockResolvedValue({
      global: 'MEM_V2',
      assistant: null,
      project: null,
    })
    const real = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      messages: userMessages,
      model,
      conversationId: 'conv-1',
      systemPromptSnapshotMode: 'create',
    })
    expect(getSystemContent(real)).toContain('MEM_V2')
  })
})

describe('RequestContextBuilder ChatContextPolicy (module chat modes)', () => {
  function makeApp(rootFiles: Map<string, string> = new Map()) {
    return {
      metadataCache: { getFileCache: jest.fn(() => null) },
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          mkdir: jest.fn().mockResolvedValue(undefined),
          read: jest.fn().mockResolvedValue(''),
          write: jest.fn().mockResolvedValue(undefined),
        },
        cachedRead: jest.fn(async (file: { path: string }) => {
          return rootFiles.get(file.path) ?? ''
        }),
        getAbstractFileByPath: jest.fn((path: string) => {
          if (!rootFiles.has(path)) return null
          const file = Object.assign(new TFile(), { path })
          ;(
            file as unknown as { parent: InstanceType<typeof TFolder> }
          ).parent = Object.assign(new TFolder(), { path: '', parent: null })
          return file
        }),
        getRoot: jest.fn(() =>
          Object.assign(new TFolder(), { path: '', parent: null }),
        ),
        getFileByPath: jest.fn(() => null),
        getFolderByPath: jest.fn(() => null),
        getMarkdownFiles: jest.fn(() => []),
      },
    }
  }

  const model = {
    provider: 'openai',
    model: 'gpt-test',
    name: 'gpt-test',
  } as never

  const settingsWithAssistant = {
    systemPrompt: 'GLOBAL_SYSTEM_PROMPT',
    currentAssistantId: 'agent-1',
    assistants: [
      {
        id: 'agent-1',
        name: 'Scoped agent',
        systemPrompt: 'ASSISTANT_INSTRUCTIONS',
        enableProjectInstructions: true,
        workspaceScope: {
          enabled: true,
          include: ['Notes'],
          exclude: [],
        },
      },
    ],
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  const memMock = jest.mocked(readMemoryIndexes)

  beforeEach(() => {
    // Mirrors real readMemoryIndexes behavior: the assistant index only
    // materializes when an assistantId is actually passed in (the store has no
    // fallback to settings.currentAssistantId) — required so this suite can
    // tell "assistant cut off" apart from "mock ignores args".
    memMock.mockImplementation(async ({ assistantId }) => ({
      global: 'GLOBAL_MEMORY',
      assistant: assistantId ? 'ASSISTANT_MEMORY' : null,
      project: null,
    }))
  })

  async function buildSystemContent(
    settings: YoloSettings,
    opts: {
      conversationId: string
      contextPolicy?: { useAssistant: boolean }
      modePersonaPrompt?: string
      modePersonaModuleId?: string
      modeEnvironmentPrompt?: string
      store?: SystemPromptSnapshotStore
    },
  ): Promise<string> {
    const builder = new RequestContextBuilder(
      makeApp() as never,
      settings,
      assistantFor(settings),
      {
        systemPromptSnapshotStore: opts.store,
      },
    )
    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'u1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model,
      conversationId: opts.conversationId,
      contextPolicy: opts.contextPolicy,
      modePersonaPrompt: opts.modePersonaPrompt,
      modePersonaModuleId: opts.modePersonaModuleId,
      modeEnvironmentPrompt: opts.modeEnvironmentPrompt,
    })
    const system = requestMessages.find((m) => m.role === 'system')
    expect(system).toBeDefined()
    return typeof system!.content === 'string' ? system!.content : ''
  }

  it('keeps built-in-mode behavior unchanged when contextPolicy is omitted', async () => {
    const content = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-builtin-mode',
    })

    expect(content).toContain('<assistant_instructions name="Scoped agent">')
    expect(content).toContain('ASSISTANT_INSTRUCTIONS')
    expect(content).toContain('ASSISTANT_MEMORY')
    expect(content).toContain('<workspace_scope>')
    expect(content).not.toContain('module_mode_instructions')
  })

  it('replaces assistant instructions with the module persona and cuts the assistant out of memory/workspace scope/project instructions', async () => {
    const content = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-module-mode',
      contextPolicy: { useAssistant: false },
      modePersonaPrompt: 'You are the learning course assistant.',
      modePersonaModuleId: 'learning',
    })

    // In-place substitution: same slot as assistant instructions would use.
    expect(content).toContain('<module_mode_instructions module="learning">')
    expect(content).toContain('You are the learning course assistant.')
    expect(content).not.toContain('ASSISTANT_INSTRUCTIONS')
    expect(content).not.toContain('<assistant_instructions')

    // Assistant memory dropped; global memory retained.
    expect(content).toContain('GLOBAL_MEMORY')
    expect(content).not.toContain('ASSISTANT_MEMORY')

    // Workspace scope and project instructions are assistant-scoped fields —
    // fully cut off, not partially preserved.
    expect(content).not.toContain('<workspace_scope>')
    expect(content).not.toContain('Project instructions')

    // Global systemPrompt is user-level context, not assistant-level — kept.
    expect(content).toContain('GLOBAL_SYSTEM_PROMPT')
  })

  it('omits the persona section when a module mode has no persona text (defensive)', async () => {
    const content = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-module-mode-empty-persona',
      contextPolicy: { useAssistant: false },
    })

    expect(content).not.toContain('module_mode_instructions')
    expect(content).not.toContain('<assistant_instructions')
  })

  it('includes contextPolicy and the persona prompt in the system prompt fingerprint', async () => {
    const store = new SystemPromptSnapshotStore()

    const builtIn = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-fingerprint',
      store,
    })
    // Same conversationId, 'create' mode: only a fingerprint change refreshes
    // the frozen snapshot — proves contextPolicy/modePersonaPrompt are part
    // of the cache key, not silently reusing the built-in-mode snapshot.
    const moduleMode = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-fingerprint',
      store,
      contextPolicy: { useAssistant: false },
      modePersonaPrompt: 'Persona V1',
      modePersonaModuleId: 'learning',
    })
    expect(moduleMode).not.toEqual(builtIn)
    expect(moduleMode).toContain('Persona V1')

    const moduleModePersonaChanged = await buildSystemContent(
      settingsWithAssistant,
      {
        conversationId: 'conv-fingerprint',
        store,
        contextPolicy: { useAssistant: false },
        modePersonaPrompt: 'Persona V2',
        modePersonaModuleId: 'learning',
      },
    )
    expect(moduleModePersonaChanged).not.toEqual(moduleMode)
    expect(moduleModePersonaChanged).toContain('Persona V2')
  })

  it('emits the mode environment section and refreshes the frozen snapshot when it changes', async () => {
    const store = new SystemPromptSnapshotStore()

    const agentMode = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-mode-environment',
      store,
    })
    expect(agentMode).not.toContain('<max_environment>')

    // Same conversation, same everything else — switching into Max must not
    // keep serving the previous mode's frozen system prompt.
    const maxMode = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-mode-environment',
      store,
      modeEnvironmentPrompt: '<max_environment>cwd: /vault</max_environment>',
    })
    expect(maxMode).toContain('<max_environment>cwd: /vault</max_environment>')

    const maxModeElsewhere = await buildSystemContent(settingsWithAssistant, {
      conversationId: 'conv-mode-environment',
      store,
      modeEnvironmentPrompt: '<max_environment>cwd: /other</max_environment>',
    })
    expect(maxModeElsewhere).toContain(
      '<max_environment>cwd: /other</max_environment>',
    )
    expect(maxModeElsewhere).not.toContain('/vault')
  })
})

describe('RequestContextBuilder module chat mode skill scope', () => {
  function makeApp() {
    return {
      metadataCache: { getFileCache: jest.fn(() => null) },
      vault: {
        adapter: {
          exists: jest.fn().mockResolvedValue(false),
          read: jest.fn().mockResolvedValue(''),
        },
        cachedRead: jest.fn().mockResolvedValue(''),
        getFileByPath: jest.fn(() => null),
        getFolderByPath: jest.fn(() => null),
        getMarkdownFiles: jest.fn(() => []),
      },
    }
  }

  const model = {
    provider: 'openai',
    model: 'gpt-test',
    name: 'gpt-test',
  } as never

  const settings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings

  beforeEach(() => {
    mockListLiteSkillEntries.mockReset()
    mockListLiteSkillEntries.mockResolvedValue([])
  })

  it('passes { moduleChatModeId } scope to listLiteSkillEntries for a module chat mode run', async () => {
    const builder = new RequestContextBuilder(
      makeApp() as never,
      settings,
      assistantFor(settings),
    )

    await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'u1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model,
      conversationId: 'conv-module-skills',
      contextPolicy: { useAssistant: false },
      moduleChatModeId: 'module:learning:chat',
    })

    expect(mockListLiteSkillEntries).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scope: { moduleChatModeId: 'module:learning:chat' },
      }),
    )
  })

  it('passes scope: undefined for a built-in mode run with an assistant selected (no moduleChatModeId)', async () => {
    const builder = new RequestContextBuilder(
      makeApp() as never,
      {
        ...settings,
        currentAssistantId: 'agent-1',
        assistants: [{ id: 'agent-1', name: 'Agent' }],
      } as unknown as YoloSettings,
      { id: 'agent-1', name: 'Agent' } as unknown as Assistant,
    )

    await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'u1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model,
      conversationId: 'conv-builtin-skills',
    })

    expect(mockListLiteSkillEntries).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scope: undefined }),
    )
  })

  it('renders a mode-scoped skill into <available_skills>', async () => {
    mockListLiteSkillEntries.mockResolvedValue([
      {
        name: 'outline-skill',
        description: 'Outline conventions',
        mode: 'lazy',
        path: MODULE_SKILL_FIXTURE_PATH,
        isReadOnly: true,
      },
    ])
    const builder = new RequestContextBuilder(
      makeApp() as never,
      settings,
      assistantFor(settings),
    )

    const requestMessages = await builder.generateRequestMessages({
      runKind: CHAT_RUN,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'u1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model,
      conversationId: 'conv-module-skills-render',
      contextPolicy: { useAssistant: false },
      moduleChatModeId: 'module:learning:chat',
    })

    const system = requestMessages.find((m) => m.role === 'system')
    const content = typeof system?.content === 'string' ? system.content : ''
    expect(content).toContain('<available_skills>')
    expect(content).toContain('name: outline-skill')
  })
})

describe('RequestContextBuilder run kind', () => {
  const app = {
    metadataCache: { getFileCache: jest.fn(() => null) },
    vault: {
      adapter: {
        exists: jest.fn().mockResolvedValue(false),
        read: jest.fn().mockResolvedValue(''),
      },
      cachedRead: jest.fn().mockResolvedValue(''),
      getFileByPath: jest.fn(() => null),
      getFolderByPath: jest.fn(() => null),
      getMarkdownFiles: jest.fn(() => []),
    },
  }
  const model = {
    provider: 'openai',
    model: 'gpt-test',
    name: 'gpt-test',
  } as never
  const settings = {
    systemPrompt: 'Global instructions',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings
  const messages = [
    {
      role: 'user' as const,
      id: 'u1',
      content: null,
      promptContent: 'hi',
      mentionables: [],
    },
  ]

  it.each(['caller-prompt', 'subagent'] as const)(
    'a %s run sends only its own system prompt, skipping section assembly',
    async (kind) => {
      const builder = new RequestContextBuilder(
        app as never,
        settings,
        assistantFor(settings),
      )
      const requestMessages = await builder.generateRequestMessages({
        runKind: { kind, systemPrompt: '  Caller prompt  ' },
        systemPromptSnapshotMode: 'create',
        messages,
        model,
        conversationId: `conv-${kind}`,
      })

      expect(requestMessages[0]).toEqual({
        role: 'system',
        content: 'Caller prompt',
      })
    },
  )

  it('a headless run assembles the same sections as a chat run', async () => {
    const assemble = async (runKind: AgentRunKind) => {
      const builder = new RequestContextBuilder(
        app as never,
        settings,
        assistantFor(settings),
      )
      const requestMessages = await builder.generateRequestMessages({
        runKind,
        systemPromptSnapshotMode: 'create',
        messages,
        model,
        conversationId: `conv-${runKind.kind}`,
      })
      return requestMessages[0]?.content
    }

    const chat = await assemble(CHAT_RUN)
    expect(chat).toContain('Global instructions')
    expect(await assemble(HEADLESS_RUN)).toEqual(chat)
  })
})

describe('RequestContextBuilder interactive visuals', () => {
  const app = {
    metadataCache: { getFileCache: jest.fn(() => null) },
    vault: {
      adapter: {
        exists: jest.fn().mockResolvedValue(false),
        read: jest.fn().mockResolvedValue(''),
      },
      cachedRead: jest.fn().mockResolvedValue(''),
      getFileByPath: jest.fn(() => null),
      getFolderByPath: jest.fn(() => null),
      getMarkdownFiles: jest.fn(() => []),
    },
  }
  const model = { provider: 'openai', model: 'm', name: 'm' } as never
  const baseSettings = {
    systemPrompt: '',
    currentAssistantId: undefined,
    assistants: [],
    chatOptions: {
      includeCurrentFileContent: false,
      mentionContextMode: 'light',
    },
    skills: {},
  } as unknown as YoloSettings
  const visualizeSkill = {
    name: 'visualize',
    description: 'Authoring guide for `yolo-visual` blocks.',
    mode: 'lazy',
    path: 'builtin://skills/visualize.md',
    isReadOnly: true,
  }

  beforeEach(() => {
    mockListLiteSkillEntries.mockReset()
    mockListLiteSkillEntries.mockResolvedValue([visualizeSkill] as never)
  })

  const systemPrompt = async (
    runKind: AgentRunKind,
    settings: YoloSettings = baseSettings,
  ) => {
    const builder = new RequestContextBuilder(
      app as never,
      settings,
      assistantFor(settings),
    )
    const messages = await builder.generateRequestMessages({
      runKind,
      systemPromptSnapshotMode: 'create',
      messages: [
        {
          role: 'user',
          id: 'u1',
          content: null,
          promptContent: 'hi',
          mentionables: [],
        },
      ],
      model,
      conversationId: `conv-${runKind.kind}`,
    })
    const content = messages[0]?.content
    return typeof content === 'string' ? content : ''
  }

  it('tells a chat run about visuals and lists the visualize skill', async () => {
    const content = await systemPrompt(CHAT_RUN)
    expect(content).toContain('<interactive_visuals>')
    expect(content).toContain('name: visualize')
  })

  it('keeps visuals and the visualize skill out of a headless run', async () => {
    const content = await systemPrompt(HEADLESS_RUN)
    expect(content).not.toContain('<interactive_visuals>')
    expect(content).not.toContain('name: visualize')
  })

  it('stops telling the model about visuals once the skill is turned off', async () => {
    const content = await systemPrompt(CHAT_RUN, {
      ...baseSettings,
      skills: { disabledSkillIds: ['visualize'] },
    } as YoloSettings)
    expect(content).not.toContain('<interactive_visuals>')
  })
})
