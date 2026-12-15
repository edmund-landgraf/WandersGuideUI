import directoryMarkdown from '../../../tactics-mcp/docs/mcp-tool-directory-95.md?raw';
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LauncherHeader } from './launcher-header';
import './launcher.css';

type Tool = {
  name: string;
  scope: string;
  description: string;
  params: string;
};

type ToolGroup = {
  id: string;
  title: string;
  summary: string;
  tools: Tool[];
};

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function parseDirectory(markdown: string): ToolGroup[] {
  const lines = markdown.split(/\r?\n/);
  const groups: ToolGroup[] = [];
  let current: ToolGroup | null = null;
  let inTable = false;

  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      if (current) groups.push(current);
      const title = heading[1];
      const summaryMatch = title.match(/\(([^)]+)\)$/);
      current = {
        id: slug(title),
        title: title.replace(/\s*\([^)]*\)$/, ''),
        summary: summaryMatch?.[1] ?? '',
        tools: [],
      };
      inTable = false;
      continue;
    }
    if (!current || !line.trim().startsWith('|')) {
      inTable = false;
      continue;
    }
    const cells = splitTableRow(line);
    if (cells[0] === 'Tool') {
      inTable = true;
      continue;
    }
    if (cells.every((cell) => /^-+$/.test(cell))) continue;
    if (!inTable || cells.length < 3 || !cells[0]) continue;
    current.tools.push({
      name: cells[0].replace(/`/g, ''),
      scope: cells[1] ?? '',
      description: cells[2] ?? '',
      params: cells[3] ?? '',
    });
  }
  if (current) groups.push(current);
  return groups.filter((group) => group.tools.length > 0);
}

const groups = parseDirectory(directoryMarkdown);

function McpToolsPage() {
  const [selected, setSelected] = useState(() => {
    const requested = location.hash.slice(1);
    return groups.some((group) => group.id === requested) ? requested : groups[0]?.id ?? '';
  });
  const totalTools = useMemo(() => groups.reduce((count, group) => count + group.tools.length, 0), []);

  useEffect(() => {
    const onHashChange = () => {
      const requested = location.hash.slice(1);
      if (groups.some((group) => group.id === requested)) setSelected(requested);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const selectGroup = (id: string) => {
    setSelected(id);
    history.replaceState(null, '', `#${id}`);
  };

  const active = groups.find((group) => group.id === selected) ?? groups[0];

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        <section className='px-8 pt-8 pb-16'>
          <div className='mx-auto max-w-6xl'>
            <div className='mx-auto max-w-3xl'>
              <p className='text-xs tracking-[0.18em] text-muted-foreground uppercase'>AI Agents · MCP Server</p>
              <h1 className='mt-2 font-heading text-4xl leading-tight text-foreground'>MCP Tool Directory</h1>
              <p className='mt-3 text-sm leading-6 text-muted-foreground'>
                The current <strong className='text-foreground'>{totalTools}-tool</strong> catalog for the Wanderer’s Guide MCP server, grouped by the work each tool supports.
              </p>
              <p className='mt-2 text-sm leading-6 text-muted-foreground'>
                The server endpoint is <code className='text-foreground'>/mcp</code>. Tools requiring a write scope or GM view are marked in their group.
              </p>
            </div>

            <div className='mcp-directory-tabs mx-auto mt-8 max-w-5xl' role='tablist' aria-label='MCP tool groups'>
              {groups.map((group) => (
                <button
                  key={group.id}
                  type='button'
                  role='tab'
                  aria-selected={active?.id === group.id}
                  className='mcp-directory-tab'
                  onClick={() => selectGroup(group.id)}
                >
                  {group.title} <span>({group.tools.length})</span>
                </button>
              ))}
            </div>

            {active && (
              <section className='mcp-directory-panel mx-auto max-w-5xl' role='tabpanel'>
                <div className='mcp-directory-panel-header'>
                  <strong>{active.title}</strong> · {active.tools.length} tools{active.summary ? ` · ${active.summary}` : ''}
                </div>
                <div className='overflow-x-auto'>
                  <table className='mcp-directory-table'>
                    <thead>
                      <tr><th>Tool</th><th>Scope</th><th>What it does / returns</th><th>Required params</th></tr>
                    </thead>
                    <tbody>
                      {active.tools.map((tool) => (
                        <tr key={tool.name}>
                          <td><code>{tool.name}</code></td>
                          <td>{tool.scope}</td>
                          <td>{tool.description}</td>
                          <td>{tool.params || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode><McpToolsPage /></StrictMode>,
);
