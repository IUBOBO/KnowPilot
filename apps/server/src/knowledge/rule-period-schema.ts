export const RULE_PERIOD_SCHEMA = `
CREATE TABLE document_rule_periods (
  source_id text PRIMARY KEY REFERENCES platform_sources(id) ON DELETE CASCADE,
  starts_on date, ends_on date, applies_to text NOT NULL DEFAULT '',
  replaces_source_id text REFERENCES platform_sources(id), revision integer NOT NULL CHECK(revision>0),
  CHECK(starts_on IS NULL OR ends_on IS NULL OR ends_on>=starts_on),
  CHECK(replaces_source_id IS NULL OR (replaces_source_id<>source_id AND starts_on IS NOT NULL))
);
CREATE INDEX document_rule_replacements ON document_rule_periods(replaces_source_id,starts_on) WHERE replaces_source_id IS NOT NULL;
ALTER TABLE document_rule_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY rule_period_read ON document_rule_periods FOR SELECT USING(knowpilot.can_read_source(source_id));
CREATE POLICY rule_period_insert ON document_rule_periods FOR INSERT WITH CHECK(knowpilot.can_edit_source(source_id) AND knowpilot.can_read_source(source_id));
CREATE POLICY rule_period_update ON document_rule_periods FOR UPDATE USING(knowpilot.can_edit_source(source_id) AND knowpilot.can_read_source(source_id))
 WITH CHECK(knowpilot.can_edit_source(source_id) AND knowpilot.can_read_source(source_id));
`;
