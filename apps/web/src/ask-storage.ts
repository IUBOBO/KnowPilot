export const ASK_TAB_SESSION_KEY = 'knowpilot.ask.tab.v1';
export const ASK_SCOPE_SESSION_KEY = 'knowpilot.ask.document-scope.v1';

export function forgetAskSession(): void {
  try {
    sessionStorage.removeItem(ASK_TAB_SESSION_KEY);
    sessionStorage.removeItem(ASK_SCOPE_SESSION_KEY);
  } catch { /* Tab storage is optional in private browsing. */ }
}
