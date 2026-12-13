// Source references and local history keys use the library ID from the authenticated session.
let libraryId: string | undefined;

export function selectedWorkspace(): string | undefined {
  return libraryId;
}

export function rememberWorkspace(id: string | undefined) {
  libraryId = id;
}

export function workspaceHeaders(path: string): Record<string, string> {
  if (path.startsWith('/api/v3/')) return { 'x-knowpilot-protocol': '3' };
  if (path.startsWith('/api/v2/')) return { 'x-knowpilot-protocol': '2' };
  return {};
}
