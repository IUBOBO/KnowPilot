// Build the representative set *after* the caller's title, folder, access and
// channel filters, but before counting, paging or selecting vector candidates.
// Explicit source reads continue to resolve the original ID and revision.
function rankedFileSources(eligible: string, focusParameter?: string): string {
  const key = `CASE WHEN s.kind='document' AND s.state='published'
      AND s.active_generation IS NOT NULL AND s.pending_generation IS NULL
      AND d.content_hash ~ '^[0-9a-f]{64}$' AND v.source_id IS NOT NULL
      AND (v.metadata->>'originalHash'=d.content_hash OR (v.metadata->>'originalHash' IS NULL AND d.source_path IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM resource_grants g WHERE g.source_id=s.id AND g.revoked_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM source_dependencies dep WHERE dep.source_id=s.id AND dep.revision=s.current_revision)
      AND NOT EXISTS (SELECT 1 FROM document_rule_periods r WHERE r.source_id=s.id OR r.replaces_source_id=s.id)
    THEN 'file:'||d.content_hash||':'||v.content_hash ELSE 'source:'||s.id END`;
  return `SELECT s.*,row_number() OVER (
        PARTITION BY s.workspace_id,s.owner_id,s.visibility,s.directory_id,s.current_revision,d.material,${key}
        ORDER BY ${focusParameter ? `(s.id=${focusParameter}) DESC NULLS LAST,` : ''} d.created_at,s.id
      ) AS file_rank
      FROM (${eligible}) s
      LEFT JOIN documents d ON d.id=s.id AND d.workspace_id=s.workspace_id
      LEFT JOIN source_versions v ON v.source_id=s.id AND v.revision=s.current_revision
    `;
}

export function distinctFileSources(eligible: string, focusParameter?: string): string {
  return `SELECT * FROM (${rankedFileSources(eligible,focusParameter)}) copies WHERE file_rank=1`;
}

// Older endpoints list document rows as well as indexed sources. Keep unindexed,
// failed and pending uploads in those lists for their normal management actions.
export function distinctDocumentRows(matching: string): string {
  const sources = `SELECT s.* FROM platform_sources s JOIN matching_files m ON m.id=s.id WHERE m.status='ready'`;
  return `WITH matching_files AS MATERIALIZED (${matching})
    SELECT m.* FROM matching_files m WHERE m.id NOT IN (
      SELECT id FROM (${rankedFileSources(sources)}) copies WHERE file_rank>1
    )`;
}
