import {AppError} from '@knowpilot/shared';
import type {PgDatabase} from '../db/pg-database.ts';

export const HISTORY_PREFERENCE_SCHEMA = `
CREATE TABLE chat_history_preferences (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  days smallint NOT NULL CHECK (days IN (7,30)),
  PRIMARY KEY(workspace_id,owner_id)
);
ALTER TABLE chat_history_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_history_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY own_history_preference ON chat_history_preferences
USING (workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id))
WITH CHECK (workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id() AND knowpilot.is_member(workspace_id));
`;

export async function historyPreference(db:PgDatabase):Promise<7|30|null>{
  const [row]=await db.postgres.query<{days:7|30}>('SELECT days FROM chat_history_preferences WHERE workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id()');
  return row?.days??null;
}

export async function updateHistoryPreference(db:PgDatabase,body:unknown){
  if(!body||typeof body!=='object'||!('historyDays' in body))throw new AppError('invalid_argument','请选择有效的历史查询范围。');
  const days=body.historyDays;
  if(days===null){
    await db.postgres.query('DELETE FROM chat_history_preferences WHERE workspace_id=knowpilot.current_workspace_id() AND owner_id=knowpilot.current_user_id()');
  }else{
    if(days!==7&&days!==30)throw new AppError('invalid_argument','可选择全部时间、最近七天或三十天。');
    await db.postgres.query(`INSERT INTO chat_history_preferences(workspace_id,owner_id,days)
      VALUES(knowpilot.current_workspace_id(),knowpilot.current_user_id(),$1)
      ON CONFLICT(workspace_id,owner_id) DO UPDATE SET days=excluded.days`,[days]);
  }
  return days;
}
