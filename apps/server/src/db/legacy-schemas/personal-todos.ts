// Historical SQLite 64 and PostgreSQL 32 migrations share these column definitions.
const TODO_COLUMNS = `
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
  due_date TEXT,
  completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0, 1)),
  created_at TEXT NOT NULL`;

export const PERSONAL_TODOS_SQLITE = `
  CREATE TABLE personal_todos (${TODO_COLUMNS});
  CREATE INDEX personal_todos_open ON personal_todos(owner_id,due_date,created_at) WHERE completed = 0;
`;

export const PERSONAL_TODOS_POSTGRES = `
  CREATE TABLE personal_todos (
    workspace_id TEXT NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id) ON DELETE CASCADE,
    ${TODO_COLUMNS}
  );
  CREATE INDEX personal_todos_open ON personal_todos(workspace_id,owner_id,due_date,created_at) WHERE completed = 0;
  ALTER TABLE personal_todos ENABLE ROW LEVEL SECURITY;
  CREATE POLICY personal_todo_owner ON personal_todos
    USING (knowpilot.is_member(workspace_id) AND owner_id = knowpilot.current_user_id())
    WITH CHECK (knowpilot.is_member(workspace_id) AND owner_id = knowpilot.current_user_id());
`;
