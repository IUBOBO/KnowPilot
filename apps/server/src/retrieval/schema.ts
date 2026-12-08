/** A granted source needs its active index receipt across workspace boundaries. */
export const SHARED_ACTIVE_INDEX_SCHEMA=`
CREATE POLICY index_outbox_source_read ON index_outbox FOR SELECT USING(
 status='completed' AND knowpilot.can_read_source(source_id) AND EXISTS(
 SELECT 1 FROM platform_sources s WHERE s.id=source_id AND s.active_generation=generation AND s.current_revision=revision));
`;
