// Generated from SQLite migration v61 by scripts/dev/generate-postgres-schema.ts. Review changes before applying.
export const LEGACY_TABLES = [
  {
    "name": "schema_migrations",
    "global": true,
    "columns": [
      "version",
      "name",
      "checksum",
      "applied_at"
    ],
    "primaryKey": [
      "version"
    ],
    "timestamps": [
      "applied_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "users",
    "global": true,
    "columns": [
      "id",
      "username",
      "display_name",
      "password_hash",
      "role",
      "group_id",
      "status",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "system_config",
    "global": true,
    "columns": [
      "key",
      "value",
      "updated_at",
      "updated_by"
    ],
    "primaryKey": [
      "key"
    ],
    "timestamps": [
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "updated_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "documents",
    "global": false,
    "columns": [
      "id",
      "material",
      "title",
      "source_path",
      "content_hash",
      "group_id",
      "uploaded_by",
      "status",
      "created_at",
      "file_name",
      "byte_size",
      "ingest_note",
      "index_version",
      "consent_confirmed_by",
      "consent_confirmed_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "consent_confirmed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "consent_confirmed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "uploaded_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "doc_chunks",
    "global": false,
    "columns": [
      "id",
      "doc_id",
      "ordinal",
      "text",
      "text_seg",
      "page",
      "token_count",
      "section_path"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "documents",
        "from": "doc_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "chunk_embeddings",
    "global": false,
    "columns": [
      "chunk_id",
      "model",
      "dim",
      "vec",
      "created_at"
    ],
    "primaryKey": [
      "chunk_id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "doc_chunks",
        "from": "chunk_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "ask_records",
    "global": false,
    "columns": [
      "run_id",
      "question",
      "asked_at",
      "consent_confirmed",
      "outcome",
      "citation_count",
      "gap_count",
      "rounds",
      "duration_ms",
      "input_tokens",
      "output_tokens",
      "cache_read_tokens",
      "cache_write_tokens",
      "cost_usd",
      "warnings",
      "user_id",
      "delivery_status",
      "answer_preview"
    ],
    "primaryKey": [
      "run_id"
    ],
    "timestamps": [
      "asked_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "usage_events",
    "global": false,
    "columns": [
      "id",
      "event_id",
      "user_id",
      "run_id",
      "model",
      "purpose",
      "input_tokens",
      "output_tokens",
      "cache_read",
      "cache_creation",
      "cost_usd",
      "duration_ms",
      "created_at",
      "parent_run_id",
      "review_id",
      "request_id"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "journals",
    "global": true,
    "columns": [
      "id",
      "name",
      "issn",
      "field",
      "created_at",
      "abbr",
      "website"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "submissions",
    "global": false,
    "columns": [
      "id",
      "user_id",
      "title",
      "journal_id",
      "status",
      "submitted_at",
      "updated_at",
      "notes",
      "created_at",
      "algorithm_abbr",
      "submitter_name",
      "submitter_user_id",
      "status_since",
      "revision",
      "deleted_at",
      "submitter_person_id"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "submitted_at",
      "updated_at",
      "created_at",
      "deleted_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "people",
        "from": "submitter_person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "submitter_user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "journals",
        "from": "journal_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 3,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "submission_history",
    "global": false,
    "columns": [
      "id",
      "submission_id",
      "from_status",
      "to_status",
      "changed_by",
      "changed_at",
      "note"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "changed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "changed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "submissions",
        "from": "submission_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "code_assets",
    "global": false,
    "columns": [
      "id",
      "project",
      "name",
      "location",
      "host",
      "access_note",
      "notes",
      "last_check_result",
      "last_checked_at",
      "created_at",
      "updated_at",
      "created_by",
      "profile",
      "documentation_id"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "last_checked_at",
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "documents",
        "from": "documentation_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "upload_sessions",
    "global": false,
    "columns": [
      "id",
      "target_dir",
      "file_name",
      "total_bytes",
      "chunk_size",
      "chunk_count",
      "status",
      "stored_path",
      "sha256",
      "created_at",
      "updated_at",
      "created_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "organize_plans",
    "global": false,
    "columns": [
      "id",
      "asset_id",
      "dataset_dir",
      "summary",
      "rules_json",
      "status",
      "planned_moves",
      "moved",
      "failed_count",
      "note",
      "created_by",
      "created_at",
      "executed_at",
      "undone_at",
      "undone_by",
      "undo_moved",
      "undo_skipped",
      "undo_failed",
      "undo_note"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "executed_at",
      "undone_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "organize_actions",
    "global": false,
    "columns": [
      "id",
      "plan_id",
      "ord",
      "action",
      "from_path",
      "to_path",
      "status",
      "reason",
      "created_at",
      "size",
      "mtime_ms",
      "phase",
      "undo_of"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "journal_rankings",
    "global": true,
    "columns": [
      "id",
      "journal_id",
      "year",
      "system",
      "rank",
      "category",
      "top",
      "note",
      "source",
      "verified",
      "verified_by",
      "verified_at",
      "source_url",
      "fetched_at",
      "created_at",
      "category_level"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "verified_at",
      "fetched_at",
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "verified_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "journals",
        "from": "journal_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "auth_sessions",
    "global": true,
    "columns": [
      "token_hash",
      "user_id",
      "created_at",
      "last_seen_at",
      "expires_at",
      "ip",
      "user_agent"
    ],
    "primaryKey": [
      "token_hash"
    ],
    "timestamps": [
      "created_at",
      "last_seen_at",
      "expires_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "knowledge_entries",
    "global": false,
    "columns": [
      "id",
      "kind",
      "status",
      "content",
      "source_type",
      "source_id",
      "session_id",
      "observed_at",
      "confirmed_by",
      "confirmed_at",
      "group_id",
      "created_by",
      "document_id",
      "note"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "observed_at",
      "confirmed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "documents",
        "from": "document_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "users",
        "from": "confirmed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "patrol_rules",
    "global": false,
    "columns": [
      "status",
      "threshold_days",
      "enabled",
      "notify_channel",
      "updated_at",
      "updated_by"
    ],
    "primaryKey": [
      "status"
    ],
    "timestamps": [
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "updated_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "patrol_tasks",
    "global": false,
    "columns": [
      "id",
      "target_type",
      "target_id",
      "owner_id",
      "status",
      "threshold_days",
      "overdue_days",
      "observed_updated_at",
      "created_at",
      "notified_at",
      "dismissed_by",
      "dismissed_at",
      "dismiss_reason",
      "resolved_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "observed_updated_at",
      "created_at",
      "notified_at",
      "dismissed_at",
      "resolved_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "dismissed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "user_quotas",
    "global": true,
    "columns": [
      "user_id",
      "period",
      "token_limit",
      "cost_limit",
      "action_on_exceed",
      "updated_at"
    ],
    "primaryKey": [
      "user_id",
      "period"
    ],
    "timestamps": [
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "agent_tasks",
    "global": false,
    "columns": [
      "id",
      "run_id",
      "owner_id",
      "question",
      "question_hash",
      "status",
      "created_at",
      "updated_at",
      "expires_at",
      "active_attempt_id",
      "last_checkpoint_version",
      "cumulative_query_calls",
      "cumulative_tool_calls",
      "cumulative_tokens",
      "cumulative_cost_usd"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at",
      "expires_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "agent_task_attempts",
    "global": false,
    "columns": [
      "id",
      "task_id",
      "state",
      "stop_reason",
      "started_at",
      "ended_at",
      "lease_expires_at",
      "cumulative_query_calls",
      "cumulative_tool_calls",
      "cumulative_tokens",
      "cumulative_cost_usd"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "started_at",
      "ended_at",
      "lease_expires_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "agent_tasks",
        "from": "task_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "agent_task_checkpoints",
    "global": false,
    "columns": [
      "task_id",
      "version",
      "plan_json",
      "evidence_json",
      "pending_step_ids_json",
      "query_history_json",
      "rewrite_rounds",
      "rewrite_events_json",
      "cumulative_json",
      "stop_reason",
      "created_at"
    ],
    "primaryKey": [
      "task_id",
      "version"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "agent_tasks",
        "from": "task_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "answer_feedback",
    "global": false,
    "columns": [
      "run_id",
      "user_id",
      "rating",
      "reasons",
      "note",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "run_id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "feedback_exports",
    "global": false,
    "columns": [
      "id",
      "run_id",
      "rating",
      "exported_by",
      "exported_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "exported_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "exported_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "ask_run_traces",
    "global": false,
    "columns": [
      "run_id",
      "user_id",
      "asked_at",
      "outcome",
      "stop_reason",
      "delivery_status",
      "last_stage",
      "model",
      "prompt_hash",
      "route",
      "duration_ms",
      "turn",
      "evidence_count",
      "context_chars",
      "budget_json",
      "tool_trace_json",
      "retrieval_hits_json",
      "record_evidence_json",
      "citation_map_json",
      "claim_checks_json",
      "quote_checks_json",
      "plan_json",
      "rewrite_rounds",
      "rewrite_events_json",
      "follow_up_rewrite_json",
      "warnings_json",
      "errors_json",
      "recorded_at"
    ],
    "primaryKey": [
      "run_id"
    ],
    "timestamps": [
      "asked_at",
      "recorded_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "submission_rounds",
    "global": false,
    "columns": [
      "id",
      "submission_id",
      "round_no",
      "journal_id",
      "submission_number",
      "submitted_on",
      "status",
      "status_since",
      "notes",
      "created_at",
      "updated_at",
      "created_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "journals",
        "from": "journal_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "submissions",
        "from": "submission_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "people",
    "global": false,
    "columns": [
      "id",
      "name",
      "student_no",
      "group_id",
      "status",
      "user_id",
      "note",
      "created_at",
      "updated_at",
      "created_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "patents",
    "global": false,
    "columns": [
      "id",
      "name",
      "patent_no",
      "applicant_name",
      "applicant_person_id",
      "first_submitted_on",
      "substantive_exam_on",
      "published_on",
      "owner_user_id",
      "notes",
      "created_at",
      "updated_at",
      "created_by",
      "revision",
      "deleted_at",
      "granted_on"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at",
      "deleted_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "owner_user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "people",
        "from": "applicant_person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "patent_events",
    "global": false,
    "columns": [
      "id",
      "patent_id",
      "kind",
      "occurred_on",
      "note",
      "recorded_at",
      "recorded_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "recorded_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "recorded_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "patents",
        "from": "patent_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "theses",
    "global": false,
    "columns": [
      "id",
      "person_id",
      "author_name",
      "direction",
      "title",
      "grade",
      "notes",
      "created_at",
      "updated_at",
      "created_by",
      "revision",
      "deleted_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at",
      "deleted_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "created_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "SET NULL",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "thesis_title_history",
    "global": false,
    "columns": [
      "id",
      "thesis_id",
      "old_title",
      "new_title",
      "changed_at",
      "changed_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "changed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "changed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "theses",
        "from": "thesis_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "ledger_import_batches",
    "global": false,
    "columns": [
      "id",
      "file_name",
      "file_hash",
      "stored_path",
      "uploaded_by",
      "status",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "uploaded_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "ledger_import_rows",
    "global": false,
    "columns": [
      "id",
      "batch_id",
      "sheet_name",
      "row_no",
      "target",
      "raw_json",
      "normalized_json",
      "issues_json",
      "status",
      "target_id",
      "result_message",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "ledger_import_batches",
        "from": "batch_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "ledger_export_audits",
    "global": false,
    "columns": [
      "id",
      "exported_by",
      "scope_json",
      "filters_json",
      "row_counts_json",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "exported_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "submission_delete_audits",
    "global": false,
    "columns": [
      "id",
      "submission_id",
      "title",
      "deleted_by",
      "deleted_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "deleted_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "deleted_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "record_edit_audits",
    "global": false,
    "columns": [
      "id",
      "record_type",
      "record_id",
      "changes_json",
      "changed_by",
      "changed_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "changed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "changed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "archived_doc_chunks",
    "global": false,
    "columns": [
      "id",
      "doc_id",
      "ordinal",
      "text",
      "page",
      "section_path",
      "index_version",
      "doc_title",
      "material",
      "file_name",
      "archived_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "archived_at"
    ],
    "foreignKeys": []
  },
  {
    "name": "ledger_deletions",
    "global": false,
    "columns": [
      "id",
      "kind",
      "record_id",
      "title",
      "deleted_at",
      "deleted_by",
      "deleted_by_name",
      "restored_at",
      "restored_by"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "deleted_at",
      "restored_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "restored_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "deleted_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_notes",
    "global": false,
    "columns": [
      "id",
      "owner_id",
      "title",
      "body",
      "tags_json",
      "revision",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_note_runs",
    "global": false,
    "columns": [
      "note_id",
      "run_id",
      "mode"
    ],
    "primaryKey": [
      "note_id",
      "run_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_notes",
        "from": "note_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_note_sources",
    "global": false,
    "columns": [
      "note_id",
      "run_id",
      "citation_id",
      "locator_json"
    ],
    "primaryKey": [
      "note_id",
      "run_id",
      "citation_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_note_runs",
        "from": "note_id",
        "to": "note_id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "research_note_runs",
        "from": "run_id",
        "to": "run_id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "knowledge_discovery_settings",
    "global": false,
    "columns": [
      "owner_id",
      "enabled"
    ],
    "primaryKey": [
      "owner_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "knowledge_discoveries",
    "global": false,
    "columns": [
      "id",
      "owner_id",
      "source_json",
      "source_version",
      "fingerprint",
      "status",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "document_ingest_jobs",
    "global": false,
    "columns": [
      "document_id",
      "status",
      "queued_at",
      "updated_at",
      "error",
      "report_json"
    ],
    "primaryKey": [
      "document_id"
    ],
    "timestamps": [
      "queued_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "documents",
        "from": "document_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "document_ingest_receipts",
    "global": false,
    "columns": [
      "id",
      "document_id",
      "owner_id",
      "file_name",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "document_ingest_jobs",
        "from": "document_id",
        "to": "document_id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "document_ingest_leases",
    "global": false,
    "columns": [
      "document_id",
      "token",
      "expires_at"
    ],
    "primaryKey": [
      "document_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "documents",
        "from": "document_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "document_deletion_requests",
    "global": false,
    "columns": [
      "document_id",
      "title",
      "source_path",
      "retry_after"
    ],
    "primaryKey": [
      "document_id"
    ],
    "timestamps": [],
    "foreignKeys": []
  },
  {
    "name": "meeting_groups",
    "global": false,
    "columns": [
      "id",
      "name"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": []
  },
  {
    "name": "meeting_memberships",
    "global": false,
    "columns": [
      "group_id",
      "user_id",
      "active",
      "can_create_series"
    ],
    "primaryKey": [
      "group_id",
      "user_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_mentor_assignments",
    "global": false,
    "columns": [
      "group_id",
      "mentor_id",
      "student_id"
    ],
    "primaryKey": [
      "group_id",
      "mentor_id",
      "student_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_memberships",
        "from": "group_id",
        "to": "group_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_memberships",
        "from": "student_id",
        "to": "user_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_memberships",
        "from": "group_id",
        "to": "group_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 1,
        "table": "meeting_memberships",
        "from": "mentor_id",
        "to": "user_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_series_scopes",
    "global": false,
    "columns": [
      "id",
      "group_id"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_series_managers",
    "global": false,
    "columns": [
      "group_id",
      "series_id",
      "user_id"
    ],
    "primaryKey": [
      "group_id",
      "series_id",
      "user_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_memberships",
        "from": "group_id",
        "to": "group_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_memberships",
        "from": "user_id",
        "to": "user_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_series_scopes",
        "from": "group_id",
        "to": "group_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 1,
        "table": "meeting_series_scopes",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_access_audit",
    "global": false,
    "columns": [
      "id",
      "actor_id",
      "group_id",
      "action",
      "target_json",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "actor_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_series",
    "global": false,
    "columns": [
      "id",
      "title",
      "revision",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_series_scopes",
        "from": "id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_schedule_rules",
    "global": false,
    "columns": [
      "series_id",
      "revision",
      "from_sequence",
      "anchor_date",
      "local_time",
      "time_zone"
    ],
    "primaryKey": [
      "series_id",
      "revision"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_occurrences",
    "global": false,
    "columns": [
      "id",
      "series_id",
      "sequence_no",
      "revision",
      "status",
      "original_at",
      "starts_at",
      "held_at",
      "rule_revision",
      "submission_open"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "original_at",
      "starts_at",
      "held_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_schedule_rules",
        "from": "series_id",
        "to": "series_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_schedule_rules",
        "from": "rule_revision",
        "to": "revision",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_schedule_events",
    "global": false,
    "columns": [
      "id",
      "series_id",
      "occurrence_id",
      "actor_id",
      "kind",
      "payload_json",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_participants",
    "global": false,
    "columns": [
      "occurrence_id",
      "user_id",
      "display_name",
      "included",
      "origin"
    ],
    "primaryKey": [
      "occurrence_id",
      "user_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_channel_candidates",
    "global": false,
    "columns": [
      "id",
      "series_id",
      "occurrence_id",
      "occurrence_revision",
      "revision",
      "source_ref",
      "content_hash",
      "action",
      "date",
      "local_time",
      "status",
      "submitted_by",
      "confirmed_by",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "confirmed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "submitted_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 3,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_channel_audit",
    "global": false,
    "columns": [
      "id",
      "candidate_id",
      "kind",
      "actor",
      "revision",
      "details_json",
      "at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_channel_candidates",
        "from": "candidate_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_submissions",
    "global": false,
    "columns": [
      "occurrence_id",
      "owner_id",
      "revision",
      "state",
      "body",
      "submitted_at"
    ],
    "primaryKey": [
      "occurrence_id",
      "owner_id"
    ],
    "timestamps": [
      "submitted_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_participants",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_participants",
        "from": "owner_id",
        "to": "user_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_materials",
    "global": false,
    "columns": [
      "id",
      "occurrence_id",
      "owner_id",
      "name",
      "ext",
      "bytes",
      "sha256",
      "status",
      "error",
      "blocks_json",
      "lease",
      "expires_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_material_originals",
    "global": false,
    "columns": [
      "material_id",
      "content"
    ],
    "primaryKey": [
      "material_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_materials",
        "from": "material_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_submission_events",
    "global": false,
    "columns": [
      "id",
      "occurrence_id",
      "owner_id",
      "revision",
      "action",
      "material_id",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_record_drafts",
    "global": false,
    "columns": [
      "occurrence_id",
      "owner_id",
      "source_version",
      "revision",
      "origin",
      "items_json",
      "updated_at"
    ],
    "primaryKey": [
      "occurrence_id",
      "owner_id"
    ],
    "timestamps": [
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_record_runs",
    "global": false,
    "columns": [
      "id",
      "occurrence_id",
      "owner_id",
      "source_version",
      "outcome",
      "started_at",
      "ended_at",
      "tools",
      "rounds"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_record_versions",
    "global": false,
    "columns": [
      "id",
      "occurrence_id",
      "owner_id",
      "revision",
      "draft_revision",
      "source_version",
      "items_json",
      "actor_id",
      "reason",
      "created_at",
      "request_id",
      "request_hash"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "users",
        "from": "actor_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_record_revocations",
    "global": false,
    "columns": [
      "version_id",
      "actor_id",
      "reason",
      "created_at"
    ],
    "primaryKey": [
      "version_id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_record_versions",
        "from": "version_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_record_agent_originals",
    "global": false,
    "columns": [
      "occurrence_id",
      "owner_id",
      "source_version",
      "revision",
      "items_json",
      "created_at"
    ],
    "primaryKey": [
      "occurrence_id",
      "owner_id",
      "source_version",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_submissions",
        "from": "occurrence_id",
        "to": "occurrence_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "meeting_submissions",
        "from": "owner_id",
        "to": "owner_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_feedback",
    "global": false,
    "columns": [
      "id",
      "record_version_id",
      "author_id",
      "source_type",
      "source_key",
      "source_json",
      "candidate",
      "status",
      "request_hash",
      "lease",
      "started_at",
      "rejection",
      "decided_at",
      "candidate_offset"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "decided_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "author_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_record_versions",
        "from": "record_version_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_feedback_versions",
    "global": false,
    "columns": [
      "id",
      "feedback_id",
      "revision",
      "text",
      "reason",
      "confirmed_by",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "confirmed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_feedback",
        "from": "feedback_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_tasks",
    "global": false,
    "columns": [
      "id",
      "group_id",
      "owner_id",
      "title",
      "state",
      "revision",
      "due_date",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_task_sources",
    "global": false,
    "columns": [
      "source_key",
      "task_id",
      "source_kind",
      "occurrence_id",
      "record_version_id",
      "feedback_id",
      "feedback_version_id",
      "item_index",
      "attached_revision"
    ],
    "primaryKey": [
      "source_key"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_feedback_versions",
        "from": "feedback_version_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_feedback",
        "from": "feedback_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "meeting_record_versions",
        "from": "record_version_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 3,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 4,
        "seq": 0,
        "table": "research_tasks",
        "from": "task_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_task_events",
    "global": false,
    "columns": [
      "task_id",
      "revision",
      "actor_id",
      "action",
      "state",
      "note",
      "due_date",
      "created_at"
    ],
    "primaryKey": [
      "task_id",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "research_tasks",
        "from": "task_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_task_files",
    "global": false,
    "columns": [
      "task_id",
      "revision",
      "name",
      "content"
    ],
    "primaryKey": [
      "task_id",
      "revision"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_task_events",
        "from": "task_id",
        "to": "task_id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 0,
        "seq": 1,
        "table": "research_task_events",
        "from": "revision",
        "to": "revision",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_progress_updates",
    "global": false,
    "columns": [
      "id",
      "series_id",
      "sequence_no",
      "owner_id",
      "revision",
      "state",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_progress_versions",
    "global": false,
    "columns": [
      "update_id",
      "revision",
      "body",
      "links_json",
      "task_ids_json",
      "created_at"
    ],
    "primaryKey": [
      "update_id",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_progress_updates",
        "from": "update_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "progress_material_links",
    "global": false,
    "columns": [
      "id",
      "update_id",
      "name",
      "ext",
      "sha256",
      "bytes",
      "status",
      "content",
      "blocks_json",
      "error",
      "lease",
      "expires_at",
      "first_revision"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_progress_updates",
        "from": "update_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_progress_analysis",
    "global": false,
    "columns": [
      "update_id",
      "revision",
      "source_version",
      "summary",
      "created_at"
    ],
    "primaryKey": [
      "update_id",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_progress_updates",
        "from": "update_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_question_events",
    "global": false,
    "columns": [
      "group_id",
      "owner_id",
      "source_key",
      "revision",
      "track_key",
      "status",
      "created_at"
    ],
    "primaryKey": [
      "group_id",
      "owner_id",
      "source_key",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_achievement_labels",
    "global": false,
    "columns": [
      "group_id",
      "owner_id",
      "url",
      "revision",
      "category",
      "created_at"
    ],
    "primaryKey": [
      "group_id",
      "owner_id",
      "url",
      "revision"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_notification_preferences",
    "global": false,
    "columns": [
      "user_id",
      "record",
      "record_hours",
      "progress",
      "progress_days",
      "preparation",
      "preparation_hours"
    ],
    "primaryKey": [
      "user_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_notification_jobs",
    "global": false,
    "columns": [
      "id",
      "kind",
      "recipient",
      "series_id",
      "sequence_no",
      "occurrence_id",
      "due_at",
      "ready_at",
      "state",
      "attempts",
      "lease_token",
      "lease_until"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_series",
        "from": "series_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 2,
        "seq": 0,
        "table": "users",
        "from": "recipient",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_notification_outbox",
    "global": false,
    "columns": [
      "job_id",
      "state",
      "ready_at",
      "attempts",
      "retry_until",
      "delivered_at",
      "read_at"
    ],
    "primaryKey": [
      "job_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_notification_jobs",
        "from": "job_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_notification_audit",
    "global": false,
    "columns": [
      "id",
      "job_id",
      "action",
      "at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "meeting_notification_jobs",
        "from": "job_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_advice",
    "global": false,
    "columns": [
      "id",
      "group_id",
      "owner_id",
      "digest",
      "input_json",
      "sources_json",
      "items_json",
      "shared",
      "state",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_groups",
        "from": "group_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_preparation_versions",
    "global": false,
    "columns": [
      "occurrence_id",
      "owner_id",
      "revision",
      "cutoff",
      "created_at",
      "starts_at",
      "digest",
      "items_json",
      "discussion",
      "adopted"
    ],
    "primaryKey": [
      "occurrence_id",
      "owner_id",
      "revision"
    ],
    "timestamps": [
      "created_at",
      "starts_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occurrence_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_preparation_runs",
    "global": false,
    "columns": [
      "occ",
      "owner",
      "digest",
      "attempt",
      "status",
      "payload",
      "started"
    ],
    "primaryKey": [
      "occ",
      "owner",
      "digest"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occ",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "meeting_preparation_attempts",
    "global": false,
    "columns": [
      "occ",
      "owner",
      "digest",
      "attempt"
    ],
    "primaryKey": [
      "occ",
      "owner",
      "digest",
      "attempt"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "meeting_occurrences",
        "from": "occ",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_recorders",
    "global": false,
    "columns": [
      "person_id",
      "user_id"
    ],
    "primaryKey": [
      "person_id",
      "user_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "user_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_archives",
    "global": false,
    "columns": [
      "person_id",
      "version",
      "program_id"
    ],
    "primaryKey": [
      "person_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "growth_programs",
        "from": "program_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_batches",
    "global": false,
    "columns": [
      "actor",
      "digest",
      "result"
    ],
    "primaryKey": [
      "actor",
      "digest"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_entries",
    "global": false,
    "columns": [
      "id",
      "person_id",
      "meeting_date"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_versions",
    "global": false,
    "columns": [
      "entry_id",
      "revision",
      "raw",
      "quote",
      "source",
      "actor",
      "at",
      "withdrawn"
    ],
    "primaryKey": [
      "entry_id",
      "revision"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "growth_entries",
        "from": "entry_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_responses",
    "global": false,
    "columns": [
      "id",
      "entry_id",
      "actor",
      "at",
      "text"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "growth_entries",
        "from": "entry_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_files",
    "global": false,
    "columns": [
      "id",
      "person_id",
      "response_id",
      "name",
      "body",
      "withdrawn"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "growth_responses",
        "from": "response_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_programs",
    "global": false,
    "columns": [
      "id",
      "institution",
      "degree",
      "cohort",
      "edition",
      "reference",
      "rules"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": []
  },
  {
    "name": "growth_work_proofs",
    "global": false,
    "columns": [
      "person_id",
      "kind",
      "work_id",
      "rank",
      "file_id"
    ],
    "primaryKey": [
      "person_id",
      "kind",
      "work_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "growth_files",
        "from": "file_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_directions",
    "global": false,
    "columns": [
      "person_id",
      "revision",
      "content",
      "actor",
      "at"
    ],
    "primaryKey": [
      "person_id",
      "revision"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_advice",
    "global": false,
    "columns": [
      "person_id",
      "version",
      "state",
      "refs",
      "actor",
      "grant_digest",
      "model",
      "target",
      "lease",
      "expires",
      "items",
      "adopted",
      "shared",
      "detail"
    ],
    "primaryKey": [
      "person_id",
      "version"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "people",
        "from": "person_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "journal_impact_factors",
    "global": true,
    "columns": [
      "journal_id",
      "year",
      "value",
      "origin",
      "reference"
    ],
    "primaryKey": [
      "journal_id",
      "year"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "journals",
        "from": "journal_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "growth_response_withdrawals",
    "global": false,
    "columns": [
      "response_id",
      "actor",
      "at"
    ],
    "primaryKey": [
      "response_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "actor",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "growth_responses",
        "from": "response_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "feedback_reviews",
    "global": false,
    "columns": [
      "run_id",
      "feedback_updated_at",
      "reviewed_by",
      "reviewed_at"
    ],
    "primaryKey": [
      "run_id"
    ],
    "timestamps": [
      "feedback_updated_at",
      "reviewed_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "reviewed_by",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "answer_feedback",
        "from": "run_id",
        "to": "run_id",
        "on_update": "NO ACTION",
        "on_delete": "CASCADE",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_topics",
    "global": false,
    "columns": [
      "id",
      "owner_id",
      "title",
      "engine_version",
      "revision",
      "state_json",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_runs",
    "global": false,
    "columns": [
      "id",
      "topic_id",
      "owner_id",
      "request_id",
      "request_hash",
      "question",
      "scope_json",
      "submission_id",
      "model_id",
      "status",
      "revision",
      "response_json",
      "error",
      "evidence_json",
      "projection_json",
      "projected",
      "started_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "started_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "research_topics",
        "from": "topic_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_budgets",
    "global": false,
    "columns": [
      "run_id",
      "max_tokens",
      "max_requests",
      "max_tools",
      "max_queries",
      "queries",
      "max_wall_ms",
      "elapsed_ms",
      "tools"
    ],
    "primaryKey": [
      "run_id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_runs",
        "from": "run_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_requests",
    "global": false,
    "columns": [
      "id",
      "run_id",
      "purpose",
      "reserved_tokens",
      "actual_tokens",
      "cost_usd",
      "status",
      "started_at",
      "settled_at",
      "usage_revision"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "started_at",
      "settled_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_runs",
        "from": "run_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_memories",
    "global": false,
    "columns": [
      "id",
      "topic_id",
      "owner_id",
      "kind",
      "body_json",
      "dependencies_json",
      "level",
      "revision",
      "disabled",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "research_topics",
        "from": "topic_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "research_memory_events",
    "global": false,
    "columns": [
      "id",
      "memory_id",
      "owner_id",
      "revision",
      "operation",
      "at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "research_memories",
        "from": "memory_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "answer_reviews",
    "global": false,
    "columns": [
      "id",
      "parent_run_id",
      "owner_id",
      "request_id",
      "answer_hash",
      "source_versions_json",
      "status",
      "result_json",
      "reason",
      "reserved_tokens",
      "actual_tokens",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [
      "created_at",
      "updated_at"
    ],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  },
  {
    "name": "answer_review_calls",
    "global": false,
    "columns": [
      "id",
      "review_id",
      "parent_run_id",
      "owner_id",
      "reserved_tokens",
      "actual_tokens",
      "cost_usd"
    ],
    "primaryKey": [
      "id"
    ],
    "timestamps": [],
    "foreignKeys": [
      {
        "id": 0,
        "seq": 0,
        "table": "users",
        "from": "owner_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      },
      {
        "id": 1,
        "seq": 0,
        "table": "answer_reviews",
        "from": "review_id",
        "to": "id",
        "on_update": "NO ACTION",
        "on_delete": "NO ACTION",
        "match": "NONE"
      }
    ]
  }
] as const;
export const LEGACY_POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
      version    bigint PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at timestamptz NOT NULL
    ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS users (
        id            TEXT    PRIMARY KEY,
        username      TEXT    NOT NULL UNIQUE,
        display_name  TEXT    NOT NULL,
        password_hash TEXT    NOT NULL,
        role          TEXT    NOT NULL CHECK (role IN ('admin','mentor','member')),
        group_id      TEXT,
        status        TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
        created_at timestamptz    NOT NULL,
        updated_at timestamptz    NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS system_config (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at timestamptz NOT NULL,
        updated_by TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS documents (
        id           TEXT PRIMARY KEY,
        material     TEXT NOT NULL,
        title        TEXT NOT NULL,
        source_path  TEXT,
        content_hash TEXT NOT NULL,
        group_id     TEXT,
        uploaded_by  TEXT,
        status       TEXT NOT NULL DEFAULT 'ready',
        created_at timestamptz NOT NULL
      , file_name TEXT, byte_size bigint, ingest_note TEXT, index_version bigint NOT NULL DEFAULT 1, consent_confirmed_by TEXT, consent_confirmed_at timestamptz,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS doc_chunks (
        id          TEXT PRIMARY KEY,
        doc_id      TEXT NOT NULL,
        ordinal     bigint NOT NULL,
        text        TEXT NOT NULL,
        text_seg    TEXT NOT NULL,
        page        bigint,
        token_count bigint, section_path TEXT,
        UNIQUE (doc_id, ordinal)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS chunk_embeddings (
        chunk_id   TEXT PRIMARY KEY,
        -- 模型标识（如 bge-m3-q8）。没有它就无法判断一条向量是谁算的 ——
        -- 不同模型的向量空间不可比，混用会让相似度彻底失去意义，
        -- 而且是静默的：不报错、不崩溃，只是结果变差。换模型时必须靠它筛出旧向量。
        model      TEXT NOT NULL,
        -- 维度。读 bytea 时要按 float32 逐 4 字节解析，长度算错会得到一堆乱码数字，
        -- 且不会报错，只会让排序完全随机。存下来用于自检。
        dim        bigint NOT NULL,
        vec        bytea NOT NULL,
        created_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ask_records (
        run_id            TEXT    PRIMARY KEY,
        -- 问题原文，不脱敏。脱敏会连关键信息一起抹掉，反而失去追溯价值；
        -- 改为在提问入口如实告知"提问会被记录"（见 AskRequest.consentConfirmed 注释）。
        question          TEXT    NOT NULL,
        asked_at timestamptz    NOT NULL,
        -- 0/1。SQLite 没有 boolean，存整数；读取时转 true/false。
        consent_confirmed bigint NOT NULL,
        -- ok | timeout | model_error | exception。见 shared/answer.ts 的 AskOutcome
        -- 为什么不是"成功/失败"两档：这四种在排查时指向完全不同的原因。
        outcome           TEXT    NOT NULL,
        -- 只记条数、不记内容：够回答"这次回答有没有出处"，又不用留存引用了什么。
        citation_count    bigint NOT NULL,
        gap_count         bigint NOT NULL,
        rounds            bigint NOT NULL,
        duration_ms       bigint NOT NULL,
        input_tokens      bigint NOT NULL,
        output_tokens     bigint NOT NULL,
        cache_read_tokens bigint NOT NULL,
        cache_write_tokens bigint NOT NULL,
        cost_usd          double precision    NOT NULL,
        -- JSON 数组的字符串形式。存 JSON 而不是逗号拼接：警告文案里本身可能含逗号。
        warnings          TEXT    NOT NULL
      , user_id TEXT, delivery_status TEXT
        CHECK (delivery_status IN ('verified', 'partial', 'interrupted', 'failed')), answer_preview TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS usage_events (
        id             bigint PRIMARY KEY,
        -- 上游事件号，唯一索引 = 强重放保护。
        -- 取值形如 "<run_id>:<本轮序号>"，是【确定性】的而不是随机 UUID ——
        -- 随机值在同一次调用被重记两遍时两次互不相同，唯一索引也就拦不住了。
        event_id       TEXT    NOT NULL,
        -- 阶段 1–3 没有登录，一律 NULL（与 documents.uploaded_by 同一判断）。
        -- 阶段 4 加登录后由当前用户回填；**不要在阶段 4 之前塞占位用户**。
        user_id        TEXT,
        -- 可空：模型调用不一定属于某次问答（如 npm run smoke）。
        run_id         TEXT,
        model          TEXT    NOT NULL,
        -- generate | retrieve | verify | reflow。现在只有 generate ——
        -- 检索走本地 BGE-M3（进程内 ONNX 推理），不经模型 API，没有 token 可记。
        purpose        TEXT    NOT NULL,
        -- 以下六项【可空】，不是笔误。规则是"取不到就存 NULL，不估算冒充实际值"
        -- （01 号 §5 C-USAGE 的失败反馈）。DeepSeek 目前每项都给，所以实际都是数字；
        -- 但若某家 provider 不报 cacheRead，记 0 会和"确实没命中缓存"塌成同一个值，
        -- 之后所有成本分析都建在这个假数上，而且看不出来。
        input_tokens   bigint,
        output_tokens  bigint,
        cache_read     bigint,
        cache_creation bigint,
        cost_usd       double precision,
        duration_ms    bigint,
        created_at timestamptz    NOT NULL
      , parent_run_id TEXT, review_id TEXT, request_id TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS journals (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        -- ISSN 现在靠手填，允许为空；将来联网补全后回填。
        issn       TEXT,
        -- 领域（如 "计算机视觉"）。需求 4 的「领域」就取这里。
        field      TEXT,
        created_at timestamptz NOT NULL
      , abbr TEXT, website TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS submissions (
        id           TEXT PRIMARY KEY,
        -- 阶段 1–3 没有登录：一律 NULL。
        -- 与 documents.uploaded_by、usage_events.user_id 同一个判断 ——
        -- 宁可留空，也不塞一个将来要清理的占位用户。
        user_id      TEXT,
        title        TEXT NOT NULL,
        -- 可空：先记下"投了这篇"，刊名回头再补。
        journal_id   TEXT,
        -- 【特意不加 CHECK 约束】合法性由 shared 的受控词表 + 服务端校验保证。
        -- 理由与 ask_records.outcome 完全相同：稿件状态的档位是业务规则，
        -- 很可能随实验室习惯变（加一档"大修"、去掉"待上线"），
        -- 而迁移一旦发布就一个字都不能改 —— 加了 CHECK，
        -- 一次词表调整就变成一次迁移 + 一次全表校验。这里同样是给后续留活口。
        status       TEXT NOT NULL,
        -- 可空：还没投出去的稿子没有投稿时间。
        submitted_at timestamptz,
        -- 状态或备注一变就更新。台账列表按它倒序 —— 最近动过的排在最上面。
        updated_at timestamptz NOT NULL,
        notes        TEXT,
        created_at timestamptz NOT NULL
      , algorithm_abbr TEXT, submitter_name TEXT, submitter_user_id TEXT, status_since TEXT, revision bigint NOT NULL DEFAULT 0, deleted_at timestamptz, submitter_person_id TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS submission_history (
        id            TEXT PRIMARY KEY,
        submission_id TEXT NOT NULL,
        -- 可空：建档那一条没有"从哪个状态来"。
        from_status   TEXT,
        -- 与 submissions.status 同一口径，同样不加 CHECK。
        to_status     TEXT NOT NULL,
        -- 阶段 1–3 无登录：一律 NULL。
        changed_by    TEXT,
        changed_at timestamptz NOT NULL,
        note          TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS code_assets (
        id          TEXT PRIMARY KEY,
        -- 所属项目/课题。可空。列表按它分组显示（04 号 §1 说的
        -- "类别标签"替代全量知识地图），所以不强制填。
        project     TEXT,
        name        TEXT NOT NULL,
        -- 路径或地址，原样保存。**登记时不校验是否在允许根目录内**：
        -- 在开发机上根本登记不了服务器上的数据集，而"记录在哪"和
        -- "本机能不能去看"是两件事。真正的越界拒绝落在读取侧（阶段 4 的 C-FS）。
        location    TEXT NOT NULL,
        -- 这份东西在哪台机器上。NULL = 服务所在的这台机器。
        -- 这一列决定本机该不该去探测：声明了主机的记录一律不探，
        -- 否则在 Windows 开发机上会把服务器上的数据集全报成"未找到"。
        host        TEXT,
        access_note TEXT,
        notes       TEXT,
        -- 【四态，不是布尔】04 号 §4 给的是 exists_flag。改成结果枚举的理由见
        -- shared/code-assets.ts 顶部：布尔会把"确实没有"和"本机看不到"塌成同一个值，
        -- 而这两者的处置完全相反（一个要去找回来，一个不用管）。
        -- 初始值 unchecked：还没核对过 ≠ 没找到。
        -- 与 submissions.status 同一口径，**不加 CHECK** —— 词表可能变，
        -- 而迁移一旦发布一个字都不能改。
        last_check_result TEXT NOT NULL DEFAULT 'unchecked',
        last_checked_at timestamptz,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      , created_by TEXT, profile TEXT, documentation_id TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS upload_sessions (
        -- sha256(目标目录 + 文件名 + 总字节 + 最后修改时间)，由服务端算。
        -- 用派生键而不是随机 UUID：同一个文件重传拿到同一个 id，
        -- 于是"续传"和"新建"不需要两个接口，也不会把两份文件拼成一份。
        id            TEXT PRIMARY KEY,
        -- 相对 DATA_ROOT 的 POSIX 相对路径（如 medical/amos22）。
        -- 存相对路径而不是绝对：DATA_ROOT 换盘/换机器时全部记录仍然有效，
        -- 而同项目 documents.source_path 存相对仓库根是同一个理由。
        target_dir    TEXT NOT NULL,
        file_name     TEXT NOT NULL,
        total_bytes   bigint NOT NULL,
        -- 分片大小由服务端决定并下发，两边各算一套的话最后一片的边界
        -- 会对不上，而症状只是"永远传不完"。
        chunk_size    bigint NOT NULL,
        chunk_count   bigint NOT NULL,
        -- pending / completed / aborted。与 submissions.status 同一口径，
        -- **不加 CHECK**：词表可能变，而迁移一旦发布一个字都不能改。
        status        TEXT NOT NULL DEFAULT 'pending',
        -- completed 后才有：最终文件相对 DATA_ROOT 的路径。
        stored_path   TEXT,
        -- completed 后才有：整份文件的 sha256，供调用方自行核对。
        sha256        TEXT,
        created_at timestamptz NOT NULL,
        -- 兼作"这个会话还活着吗"的判据：清理超时未完成的会话靠它。
        updated_at timestamptz NOT NULL
      , created_by TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS organize_plans (
        id            TEXT PRIMARY KEY,
        -- 指向 code_assets.id（数据集登记行）。
        asset_id      TEXT NOT NULL,
        -- 数据集根，**绝对路径**，执行时冻结下来的那份。
        -- 不存相对路径：整理是"此刻对这台机器上这个目录"做的事，事后复盘要问的
        -- 是"它当时到底动的是哪个目录"，而 DATA_ROOT 换过之后相对路径会指向别处。
        dataset_dir   TEXT NOT NULL,
        -- 白话计划说明：Agent 给用户看的那段话，原样存下来。
        summary       TEXT NOT NULL,
        -- OrganizeRule[] 的 JSON。规则是一份 glob→目录的映射清单。
        -- 存 JSON 不拆表：规则永远是**整体**读写的（读出来渲染、写下去执行），
        -- 没有"按某条规则查"的场景，拆表只会多一层 join。
        rules_json    TEXT NOT NULL,
        -- pending / executed / failed。与 submissions.status 同一口径，
        -- **不加 CHECK**：词表可能变，而迁移一旦发布一个字都不能改。
        status        TEXT NOT NULL,
        -- 用户确认时预览出来的条数（= 执行请求里的 expectedMoves）。
        -- 执行时拿它和实际匹配数对账，不符就拒 —— 否则"用户确认过的预览"
        -- 与"真正被执行的东西"可能不是同一件事，确认就成了走过场。
        planned_moves bigint NOT NULL,
        moved         bigint NOT NULL DEFAULT 0,
        failed_count  bigint NOT NULL DEFAULT 0,
        -- 失败原因 / 校验拒绝的说明。成功时为空。
        note          TEXT,
        -- 阶段 1–3 没有登录。与 documents.uploaded_by 同一个判断：宁可留空，
        -- 也不塞一个将来要清理的占位用户。阶段 4 与登录一起回填。
        created_by    TEXT,
        created_at timestamptz NOT NULL,
        executed_at timestamptz
      , undone_at timestamptz, undone_by TEXT, undo_moved bigint NOT NULL DEFAULT 0, undo_skipped bigint NOT NULL DEFAULT 0, undo_failed bigint NOT NULL DEFAULT 0, undo_note TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS organize_actions (
        id         TEXT PRIMARY KEY,
        plan_id    TEXT NOT NULL,
        -- 执行序。复盘时要能看出"它在第几步被处理的"，尤其是失败那条。
        ord        bigint NOT NULL,
        -- mkdir | move。同 status，不加 CHECK。
        action     TEXT NOT NULL,
        -- 相对数据集根的 POSIX 路径；mkdir 没有来源，为 NULL。
        from_path  TEXT,
        -- 相对数据集根的 POSIX 路径。移动的目标文件，或新建的目录。
        to_path    TEXT NOT NULL,
        -- done | skipped | failed。
        status     TEXT NOT NULL,
        -- 失败/跳过的原因（重名改名了、目标已存在、rename 报错…）。
        reason     TEXT,
        created_at timestamptz NOT NULL
      , size bigint, mtime_ms bigint, phase TEXT NOT NULL DEFAULT 'execute', undo_of TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS "journal_rankings" (
        id          TEXT    PRIMARY KEY,
        journal_id  TEXT    NOT NULL,
        year        bigint NOT NULL,
        system      TEXT    NOT NULL,
        rank        TEXT    NOT NULL,
        -- 分区维度：中科院是学科名（大类或小类），JCR 是 Category。
        -- 旧数据没有这个概念，回填成空串 —— 空串在界面上不显示，
        -- 比塞一个假的学科名更诚实。
        category    TEXT    NOT NULL DEFAULT '',
        -- 0/1。中科院分区表的 Top 期刊标注；JCR 行恒为 0。
        top         bigint NOT NULL DEFAULT 0,
        -- 档位之外的补充：排名（4/758）、影响因子（IF 20.4）。可空。
        note        TEXT,
        source      TEXT    NOT NULL,
        verified    bigint NOT NULL DEFAULT 0,
        verified_by TEXT,
        verified_at timestamptz,
        source_url  TEXT,
        fetched_at timestamptz    NOT NULL,
        created_at timestamptz    NOT NULL
      , category_level TEXT NOT NULL DEFAULT 'unknown'
      CHECK(category_level IN ('major','minor','unknown')),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS auth_sessions (
        -- sha256(rawToken) 的十六进制。唯一索引由主键承担。
        token_hash   TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL,
        created_at timestamptz NOT NULL,
        -- 每次带这个 token 的请求都会推进它（但不一定写库，见 session.ts），
        -- 用于判断"这个会话还活着吗"。
        last_seen_at timestamptz NOT NULL,
        -- 绝对上限，与闲置时长无关：一个会话最长活这么久，之后必须重新登录。
        -- 只有闲置上限的话，天天来的人永远不会被要求重登。
        expires_at timestamptz NOT NULL,
        -- 审计用。可空：脚本/测试造的会话没有这两个值。
        ip           TEXT,
        user_agent   TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
        id            TEXT PRIMARY KEY,
        -- 受控词表，见 shared 的 KNOWLEDGE_KINDS
        -- （04 号 §数据模型：fact | decision | lesson | open_loop）
        kind          TEXT NOT NULL,
        -- proposed | active | conflicted | superseded | deleted
        status        TEXT NOT NULL,
        -- 结构化后的正文。也是"确认"时那份 markdown 的正文（标题另由
        -- shared 的 knowledgeTitle() 现算，不落列 —— 免得正文改了标题却不跟着变）。
        content       TEXT NOT NULL,

        -- 【来源三件套的语义，v1 全都不用，但先占位】
        --   source_type：这条知识从哪来。v1 只有"对话/白话输入"一条来源，
        --     恒为 'conversation'；'upload' / 'manual' 先写进词表占位。
        --   source_id：**会话之外的外部业务对象 id**（某条投稿、某个数据集）。
        --     刻意**不拿它存 documents.id** —— 来源字段是要长期诚实的东西，
        --     把"这条知识后来进了索引"写进 source_id 会让"来源"在确认前后
        --     改变含义。所以另开 document_id 列。
        --   session_id：来源会话。留给阶段 6（若把沉淀挂到问答页的"沉淀这段对话"）。
        source_type   TEXT NOT NULL,
        source_id     TEXT,
        session_id    TEXT,

        -- 这条知识**被观察到**的时间（服务端在生成草案那一刻盖章，不是确认时刻）。
        -- 确认时刻另有 confirmed_at，两者不同义。
        observed_at timestamptz NOT NULL,
        confirmed_by  TEXT,
        confirmed_at timestamptz,

        -- 【group_id 同名不同义，特此写明】规格里这一列的本意更可能是"课题组"
        --   （同 users.group_id，全项目至今恒为 NULL 的多租户预留）。本实现把它
        --   当作"**一次输入产出的草案批次号**"（randomUUID）：同一句白话拆出来的
        --   多条草案共享一个 group_id，"确认整组"就是按它批量处理。
        --   另加一列 batch_id 会让表里出现两个都叫"组"的东西，更糟。
        group_id      TEXT NOT NULL,

        -- 提交人。规格的列清单里没有它，但没有它 proposed 行就没有归属 ——
        -- 而"我的条目"和"本人可确认自己的"两条规则都靠它。
        created_by    TEXT,

        -- active 时指向索引里的那份文档。冲突检测按它反查已生效知识，
        -- supersede 时按它撤索引。
        -- ★ ON DELETE SET NULL 是硬要求：撤索引要 DELETE documents 那一行，
        --   若这里是默认的 NO ACTION，那条 DELETE 会被外键直接挡下来失败。
        --   撤下后条目保留、只是不再指向文档，"它曾进过索引、现已撤下"
        --   由 status='superseded' 记录。
        document_id   TEXT,

        -- JSON 落库说明（冲突结论 / 裁决结果 / 未做检测的原因）。
        -- 理由同 documents.ingest_note：用户可能过很久才回来看，那时响应早没了。
        note          TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS patrol_rules (
        -- 受控词表，取值来自 shared 的 SUBMISSION_STATUSES
        status         TEXT PRIMARY KEY,
        -- 超过这么多天没更新就算超期
        threshold_days bigint NOT NULL,
        enabled        bigint NOT NULL DEFAULT 1,
        -- 【为什么留这一列而值恒为 'in_app'】单机部署没有邮件/Slack 基建，
        --   通知只能是应用内待办。列先占位，将来接了外部通道不必改表。
        notify_channel TEXT NOT NULL DEFAULT 'in_app',
        updated_at timestamptz NOT NULL,
        updated_by     TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS patrol_tasks (
        id                  TEXT PRIMARY KEY,
        -- 预留：将来别的对象（数据集、整理计划）也能巡检，现在恒为 'submission'
        target_type         TEXT NOT NULL DEFAULT 'submission',
        target_id           TEXT NOT NULL,
        -- 投稿归属人。NULL = 阶段 1–3 的无主投稿 —— 这类待办**只有管理员看得到**，
        -- 与 submissions 那边"NULL 是公共历史数据、谁都能看"**不同义**，
        -- 原因见 repo.ts 里"为什么不套用 scopePredicate"那段。
        owner_id            TEXT,
        -- open | dismissed | resolved（不加 CHECK，同 submissions.status 的既有口径）
        status              TEXT NOT NULL,
        -- 生成时用的阈值与超期天数：留痕。阈值后来被改了，也说得清当时按几天判的。
        threshold_days      bigint NOT NULL,
        overdue_days        bigint NOT NULL,
        -- ★ 生成时投稿的 updated_at。这是**幂等的关键**：投稿没动过就重算出同一个值，
        --   于是"这条待办已经在了"与"要按新版本重建"能分得开。
        observed_updated_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL,
        -- 应用内通知：生成那一刻就算"已通知"。留列是为了将来接外部通道时
        -- 能表达"还没发出去"。
        notified_at timestamptz,
        dismissed_by        TEXT,
        dismissed_at timestamptz,
        dismiss_reason      TEXT,
        resolved_at timestamptz
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS user_quotas (
        user_id          TEXT NOT NULL,
        -- monthly | daily
        period           TEXT NOT NULL DEFAULT 'monthly',
        token_limit      bigint,
        cost_limit       double precision,
        -- 本阶段只认 'record_only' 一档
        action_on_exceed TEXT NOT NULL DEFAULT 'record_only',
        updated_at timestamptz NOT NULL,
        PRIMARY KEY (user_id, period)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS agent_tasks (
        id                     TEXT PRIMARY KEY,
        -- 与 ask_records.run_id 对应；UNIQUE 防止同一次运行建出两个任务
        run_id                 TEXT NOT NULL UNIQUE,
        -- 归属：HTTP 问答必有登录用户；匿名/评测不建任务
        owner_id               TEXT NOT NULL,
        -- 原问题。隐私口径与 ask_records 相同（问题原文不脱敏、只对本人生效）；
        -- 不把回答正文或引用摘录存进来。
        question               TEXT NOT NULL,
        question_hash          TEXT NOT NULL,
        -- running | interrupted | partial | completed | failed | cancelled | paused
        status                 TEXT NOT NULL,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        -- 当前活跃 attempt；NULL = 没有执行者。并发 Resume 用它做 CAS。
        active_attempt_id      TEXT,
        last_checkpoint_version bigint,
        -- 任务级累计预算（跨 attempt）：不能靠反复续跑突破总成本。
        cumulative_query_calls bigint NOT NULL DEFAULT 0,
        cumulative_tool_calls  bigint NOT NULL DEFAULT 0,
        cumulative_tokens      bigint NOT NULL DEFAULT 0,
        cumulative_cost_usd    double precision    NOT NULL DEFAULT 0
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS agent_task_attempts (
        id                     TEXT PRIMARY KEY,
        task_id                TEXT NOT NULL,
        -- running | success | timeout | aborted | model_error | exception | process_lost
        state                  TEXT NOT NULL,
        stop_reason            TEXT,
        started_at timestamptz NOT NULL,
        ended_at timestamptz,
        -- 进程崩溃/断网时没有 finally；超过这个时点就视为 process_lost。
        lease_expires_at timestamptz,
        cumulative_query_calls bigint NOT NULL DEFAULT 0,
        cumulative_tool_calls  bigint NOT NULL DEFAULT 0,
        cumulative_tokens      bigint NOT NULL DEFAULT 0,
        cumulative_cost_usd    double precision    NOT NULL DEFAULT 0
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS agent_task_checkpoints (
        task_id              TEXT NOT NULL,
        version              bigint NOT NULL,
        plan_json            TEXT NOT NULL,
        evidence_json        TEXT NOT NULL,
        pending_step_ids_json TEXT NOT NULL,
        query_history_json   TEXT NOT NULL,
        rewrite_rounds       bigint NOT NULL DEFAULT 0,
        rewrite_events_json  TEXT NOT NULL DEFAULT '[]',
        cumulative_json      TEXT NOT NULL,
        stop_reason          TEXT,
        created_at timestamptz NOT NULL,
        PRIMARY KEY (task_id, version)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS answer_feedback (
        run_id     TEXT    PRIMARY KEY,
        -- 反馈人。与 ask_records.user_id 应当是同一人（写入前在 handler 核对）；
        -- 单独存一份是为了**按人查**不必回表，也是"谁打的这个分"的唯一凭据。
        user_id    TEXT    NOT NULL,
        -- up | down。不加 CHECK：词表将来若要加"中性"这一档，
        -- 而迁移一旦发布就一个字都不能改（migrations.ts 开头第 1 条）。
        rating     TEXT    NOT NULL,
        -- 踩的预设原因键（JSON 数组字符串）。赞时恒为 '[]'。
        -- 存 JSON 而不是逗号拼接：键名里将来可能带逗号。
        reasons    TEXT    NOT NULL DEFAULT '[]',
        -- 自由文字。可空；长度上限在服务端入口挡（500 字）。
        note       TEXT,
        created_at timestamptz    NOT NULL,
        updated_at timestamptz    NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS feedback_exports (
        id          TEXT PRIMARY KEY,
        run_id      TEXT NOT NULL,
        -- 导出那一刻的评分快照（up | down）。
        rating      TEXT NOT NULL,
        exported_by TEXT NOT NULL,
        exported_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ask_run_traces (
        run_id             TEXT PRIMARY KEY,
        -- 提问人。阶段 1–3 与未登录入口为 NULL，和 ask_records.user_id 同一口径。
        user_id            TEXT,
        -- 运行开始时刻（不是落库时刻），与 ask_records.asked_at 同源。
        asked_at timestamptz NOT NULL,
        -- 业务结果：ok / timeout / model_error / exception / aborted
        outcome            TEXT NOT NULL,
        -- 诊断原因：completed / rounds / tool_calls / tokens / wall / ...
        stop_reason        TEXT NOT NULL,
        -- verified / partial / interrupted / failed
        delivery_status    TEXT NOT NULL,
        -- startup / retrieval / generation / assembly
        last_stage         TEXT NOT NULL,
        model              TEXT NOT NULL,
        -- 拼装后的 system prompt 的 sha256。只存哈希，不存提示词本身。
        prompt_hash        TEXT NOT NULL,
        -- simple / multi_source / state_lookup
        route              TEXT NOT NULL,
        duration_ms        bigint NOT NULL,
        -- 模型助手轮次（含未查库的收尾轮）
        turn               bigint NOT NULL,
        -- 终态时证据池里有多少条 / 实际渲染给模型的证据字符数
        evidence_count     bigint NOT NULL,
        context_chars      bigint NOT NULL,

        -- 以下均为 JSON 字符串，形状见 shared/trace.ts。
        -- 预算：四维额度与实际用量（limits + used）。
        budget_json        TEXT NOT NULL,
        -- 每次工具调用：name / query / hitCount / ms / isError / atMs。
        tool_trace_json    TEXT NOT NULL,
        -- 检索命中：chunkId / score / rank（不含正文）
        retrieval_hits_json TEXT NOT NULL,
        -- 进过证据池的记录：recordType / recordId
        record_evidence_json TEXT NOT NULL,
        -- 正文实际引用到的证据：id → chunkId 或 recordId
        citation_map_json  TEXT NOT NULL,
        -- Claim 校验：claimId / verdict / evidenceIds / spanEvidenceIds（不含 Claim 正文）
        claim_checks_json  TEXT NOT NULL,
        -- 引用片段校验计数：checked / passed / failed。NULL = 回落路径没有摘录可核。
        quote_checks_json  TEXT,
        -- 计划摘要：coverage / coverageRatio / 子目标 id、类型、状态、证据数
        plan_json          TEXT NOT NULL,
        rewrite_rounds     bigint NOT NULL,
        -- 检索改写事件：gap 原因、查询词、覆盖前后变化、停止原因
        rewrite_events_json TEXT NOT NULL,
        -- 追问改写：原问题与改写后的问题。NULL = 首轮或改写失败。
        follow_up_rewrite_json TEXT,
        warnings_json      TEXT NOT NULL,
        errors_json        TEXT NOT NULL,
        -- 落库时刻。asked_at 是运行开始，两者分开，排查时钟漂移时用得上。
        recorded_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS submission_rounds (
        id                 TEXT PRIMARY KEY,
        submission_id      TEXT NOT NULL,
        -- 同一篇稿件的第几次投稿；同一期刊的修回不新开轮次，转投才新开。
        round_no           bigint NOT NULL,
        journal_id         TEXT,
        -- 期刊分配的稿件编号；按文本保存，允许暂缺。
        submission_number  TEXT,
        -- 本轮次首次正式提交的日历日期（YYYY-MM-DD）。历史行保持 NULL：
        -- 旧数据只有 submitted_at 时间戳，不能凭空拆出一个“确定的日子”。
        submitted_on       TEXT,
        status             TEXT NOT NULL,
        status_since       TEXT,
        notes              TEXT,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        created_by         TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS people (
        id           TEXT PRIMARY KEY,
        -- 重名允许存在；姓名不能当唯一键。
        name         TEXT NOT NULL,
        -- 学号按原样以文本保存：不转数字，避免前导零丢失。
        student_no   TEXT,
        -- 课题组。当前部署多数为空，与 users.group_id 同一口径。
        group_id     TEXT,
        -- active / graduated / left（不加 CHECK，与其它业务状态同一约定）
        status       TEXT NOT NULL DEFAULT 'active',
        -- 可选关联一个登录账号。ON DELETE SET NULL：账号删了，人员还在。
        user_id      TEXT,
        note         TEXT,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        created_by   TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS patents (
        id                  TEXT PRIMARY KEY,
        name                TEXT NOT NULL,
        -- 专利号按文本保存，允许申请早期暂缺；不补零、不改写。
        patent_no           TEXT,
        -- 原表申请人姓名快照。与人员主档的关联单独一列；可空。
        applicant_name      TEXT,
        applicant_person_id TEXT,
        -- 三个事件日期都是日历日期（YYYY-MM-DD），未知保持 NULL。
        first_submitted_on  TEXT,
        substantive_exam_on TEXT,
        published_on        TEXT,
        -- 负责人账号：用于行级可见与写权限（与投稿的 user_id 同口径）。
        owner_user_id       TEXT,
        notes               TEXT,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        created_by          TEXT
      , revision bigint NOT NULL DEFAULT 0, deleted_at timestamptz, granted_on TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS patent_events (
        id          TEXT PRIMARY KEY,
        patent_id   TEXT NOT NULL,
        -- submitted | substantive_exam | published | patent_no | renamed
        kind        TEXT NOT NULL,
        occurred_on TEXT,
        note        TEXT,
        recorded_at timestamptz NOT NULL,
        recorded_by TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS theses (
        id          TEXT PRIMARY KEY,
        -- 关联人员主档；历史数据可能对不上，先保留姓名快照。
        person_id   TEXT,
        author_name TEXT NOT NULL,
        -- 研究方向允许自由文本；不强行归类。
        direction   TEXT,
        title       TEXT,
        -- 成绩按学校实际口径原样保存（文本），允许未出结果。
        grade       TEXT,
        notes       TEXT,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        created_by  TEXT
      , revision bigint NOT NULL DEFAULT 0, deleted_at timestamptz,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS thesis_title_history (
        id         TEXT PRIMARY KEY,
        thesis_id  TEXT NOT NULL,
        old_title  TEXT,
        new_title  TEXT,
        changed_at timestamptz NOT NULL,
        changed_by TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ledger_import_batches (
        id          TEXT PRIMARY KEY,
        file_name   TEXT NOT NULL,
        file_hash   TEXT NOT NULL,
        -- 私有原文件相对 data/ledger-imports 的路径。
        stored_path TEXT NOT NULL,
        uploaded_by TEXT,
        -- draft | imported | discarded
        status      TEXT NOT NULL DEFAULT 'draft',
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ledger_import_rows (
        id              TEXT PRIMARY KEY,
        batch_id        TEXT NOT NULL,
        sheet_name      TEXT NOT NULL,
        row_no          bigint NOT NULL,
        -- person | submission | patent | thesis
        target          TEXT NOT NULL,
        raw_json        TEXT NOT NULL,
        normalized_json TEXT NOT NULL,
        issues_json     TEXT NOT NULL,
        -- ready | needs_review | duplicate | invalid | imported | skipped
        status          TEXT NOT NULL,
        target_id       TEXT,
        result_message  TEXT,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ledger_export_audits (
        id           TEXT PRIMARY KEY,
        exported_by  TEXT,
        -- 本次请求的可见范围（own / all / 本组等），由服务端计算后写入。
        scope_json   TEXT NOT NULL,
        filters_json TEXT NOT NULL,
        row_counts_json TEXT NOT NULL,
        created_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS submission_delete_audits (
        id            TEXT PRIMARY KEY,
        submission_id TEXT NOT NULL,
        title         TEXT NOT NULL,
        deleted_by    TEXT NOT NULL,
        deleted_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS record_edit_audits (
        id TEXT PRIMARY KEY,
        record_type TEXT NOT NULL CHECK (record_type IN ('submission', 'patent', 'thesis')),
        record_id TEXT NOT NULL,
        changes_json TEXT NOT NULL,
        changed_by TEXT,
        changed_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS archived_doc_chunks (
        id            TEXT PRIMARY KEY,
        doc_id        TEXT NOT NULL,
        ordinal       bigint NOT NULL,
        text          TEXT NOT NULL,
        page          bigint,
        section_path  TEXT,
        index_version bigint NOT NULL,
        doc_title     TEXT NOT NULL,
        material      TEXT NOT NULL,
        file_name     TEXT,
        archived_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS ledger_deletions (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('submission', 'patent', 'thesis')),
        record_id TEXT NOT NULL,
        title TEXT NOT NULL,
        deleted_at timestamptz NOT NULL,
        deleted_by TEXT NOT NULL,
        deleted_by_name TEXT NOT NULL,
        restored_at timestamptz,
        restored_by TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_notes (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_note_runs (
        note_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('answer', 'selection', 'reference')),
        PRIMARY KEY (note_id, run_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_note_sources (
        note_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        citation_id TEXT NOT NULL,
        locator_json TEXT,
        PRIMARY KEY (note_id, run_id, citation_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS knowledge_discovery_settings (
        owner_id TEXT PRIMARY KEY,
        enabled bigint NOT NULL CHECK (enabled IN (0,1))
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS knowledge_discoveries (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        source_json TEXT NOT NULL,
        source_version TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','ignored')),
        created_at timestamptz NOT NULL,
        UNIQUE (owner_id, fingerprint)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS document_ingest_jobs (
        document_id TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('QUEUED','PROCESSING','INDEXING','COMPLETED','FAILED')),
        queued_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        error TEXT,
        report_json TEXT
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS document_ingest_receipts (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        created_at timestamptz NOT NULL,
        UNIQUE (owner_id, document_id, file_name)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS document_ingest_leases (
        document_id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        expires_at bigint NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS document_deletion_requests (
        document_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_path TEXT,
        retry_after bigint NOT NULL DEFAULT 0
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_groups(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 120),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_memberships(
        group_id TEXT NOT NULL, user_id TEXT NOT NULL,
        active bigint NOT NULL CHECK(active IN (0,1)),
        can_create_series bigint NOT NULL DEFAULT 0 CHECK(can_create_series IN (0,1) AND can_create_series<=active),
        PRIMARY KEY(group_id,user_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_mentor_assignments(
        group_id TEXT NOT NULL, mentor_id TEXT NOT NULL, student_id TEXT NOT NULL CHECK(student_id<>mentor_id),
        PRIMARY KEY(group_id,mentor_id,student_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_series_scopes(id TEXT PRIMARY KEY, group_id TEXT NOT NULL, UNIQUE(group_id,id),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_series_managers(
        group_id TEXT NOT NULL, series_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(group_id,series_id,user_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_access_audit(
        id bigint PRIMARY KEY, actor_id TEXT NOT NULL, group_id TEXT NOT NULL,
        action TEXT NOT NULL, target_json TEXT NOT NULL, created_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_series(
        id TEXT PRIMARY KEY, title TEXT NOT NULL,
        revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_schedule_rules(
        series_id TEXT NOT NULL, revision bigint NOT NULL,
        from_sequence bigint NOT NULL CHECK(from_sequence>=0), anchor_date TEXT NOT NULL,
        local_time TEXT NOT NULL, time_zone TEXT NOT NULL,
        PRIMARY KEY(series_id,revision)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_occurrences(
        id TEXT PRIMARY KEY, series_id TEXT NOT NULL,
        sequence_no bigint NOT NULL CHECK(sequence_no>=0), revision bigint NOT NULL DEFAULT 1,
        status TEXT NOT NULL CHECK(status IN ('planned','rescheduled','cancelled','held')),
        original_at timestamptz NOT NULL, starts_at timestamptz NOT NULL, held_at timestamptz, rule_revision bigint NOT NULL, submission_open bigint NOT NULL DEFAULT 0
        CHECK(submission_open IN (0,1) AND (submission_open=0 OR status='held')),
        CHECK((status='held' AND held_at IS NOT NULL) OR (status<>'held' AND held_at IS NULL)),
        UNIQUE(series_id,sequence_no)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_schedule_events(
        id bigint PRIMARY KEY, series_id TEXT NOT NULL,
        occurrence_id TEXT, actor_id TEXT,
        kind TEXT NOT NULL, payload_json TEXT NOT NULL, created_at timestamptz NOT NULL
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_participants (
        occurrence_id TEXT NOT NULL, user_id TEXT NOT NULL,
        display_name TEXT NOT NULL, included bigint NOT NULL CHECK(included IN (0,1)),
        origin TEXT NOT NULL CHECK(origin IN ('generated','migration','invited')), PRIMARY KEY(occurrence_id,user_id)
      ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_channel_candidates (
      id TEXT PRIMARY KEY,
      series_id TEXT NOT NULL,
      occurrence_id TEXT NOT NULL,
      occurrence_revision bigint NOT NULL,
      revision bigint NOT NULL DEFAULT 1,
      source_ref TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('cancel','reschedule','unclear')),
      date TEXT,
      local_time TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','withdrawn','confirmed')),
      submitted_by TEXT NOT NULL,
      confirmed_by TEXT,
      created_at timestamptz NOT NULL,
      UNIQUE(series_id,source_ref)
    ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_channel_audit (
      id bigint PRIMARY KEY, candidate_id TEXT NOT NULL,
      kind TEXT NOT NULL, actor TEXT NOT NULL, revision bigint NOT NULL,
      details_json TEXT NOT NULL, at TEXT NOT NULL
    ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_submissions (
    occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, revision bigint NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted')),
    body TEXT NOT NULL DEFAULT '', submitted_at timestamptz,
    PRIMARY KEY(occurrence_id,owner_id)
  ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_materials (
    id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL,
    name TEXT NOT NULL, ext TEXT NOT NULL, bytes bigint NOT NULL, sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed','withdrawn')),
    error TEXT, blocks_json TEXT, lease TEXT, expires_at bigint
  ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_material_originals(material_id TEXT PRIMARY KEY,content bytea NOT NULL,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_submission_events(
    id bigint PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, revision bigint NOT NULL,
    action TEXT NOT NULL, material_id TEXT, created_at timestamptz NOT NULL
  ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_record_drafts (
  occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, source_version TEXT NOT NULL,
  revision bigint NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('agent','manual')),
  items_json TEXT NOT NULL, updated_at timestamptz NOT NULL,
  PRIMARY KEY(occurrence_id,owner_id)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_record_runs (
  id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, owner_id TEXT NOT NULL, source_version TEXT NOT NULL,
  outcome TEXT NOT NULL, started_at bigint NOT NULL, ended_at bigint,
  tools bigint NOT NULL DEFAULT 0, rounds bigint NOT NULL DEFAULT 0
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_record_versions (
  id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL,owner_id TEXT NOT NULL,revision bigint NOT NULL CHECK(revision>0),
  draft_revision bigint NOT NULL,source_version TEXT NOT NULL,items_json TEXT NOT NULL,
  actor_id TEXT NOT NULL,reason TEXT NOT NULL,created_at timestamptz NOT NULL,request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,UNIQUE(occurrence_id,owner_id,revision),UNIQUE(occurrence_id,owner_id,request_id)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_record_revocations (
  version_id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,created_at timestamptz NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_record_agent_originals (
  occurrence_id TEXT NOT NULL,owner_id TEXT NOT NULL,source_version TEXT NOT NULL,revision bigint NOT NULL,
  items_json TEXT NOT NULL,created_at timestamptz NOT NULL,
  PRIMARY KEY(occurrence_id,owner_id,source_version,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_feedback (
  id TEXT PRIMARY KEY,record_version_id TEXT NOT NULL,
  author_id TEXT NOT NULL,source_type TEXT NOT NULL CHECK(source_type IN ('manual','material','transcript')),
  source_key TEXT NOT NULL,source_json TEXT,candidate TEXT,status TEXT NOT NULL CHECK(status IN ('extracting','pending','failed','confirmed','rejected')),
  request_hash TEXT NOT NULL,lease TEXT,started_at bigint NOT NULL,rejection TEXT,decided_at timestamptz, candidate_offset bigint,
  UNIQUE(record_version_id,author_id,source_key)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_feedback_versions (
  id TEXT PRIMARY KEY,feedback_id TEXT NOT NULL,revision bigint NOT NULL CHECK(revision>0),
  text TEXT NOT NULL,reason TEXT NOT NULL,confirmed_by TEXT NOT NULL,created_at timestamptz NOT NULL,
  UNIQUE(feedback_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_tasks(
 id TEXT PRIMARY KEY,group_id TEXT NOT NULL,owner_id TEXT NOT NULL,
 title TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('open','in_progress','blocked','reported','accepted','cancelled')),
 revision bigint NOT NULL CHECK(revision>0),due_date TEXT,created_at timestamptz NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_task_sources(
 source_key TEXT PRIMARY KEY,task_id TEXT NOT NULL,source_kind TEXT NOT NULL CHECK(source_kind IN ('feedback','record')),
 occurrence_id TEXT NOT NULL,record_version_id TEXT NOT NULL,
 feedback_id TEXT,feedback_version_id TEXT,item_index bigint,attached_revision bigint NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_task_events(
 task_id TEXT NOT NULL,revision bigint NOT NULL,actor_id TEXT NOT NULL,
 action TEXT NOT NULL,state TEXT NOT NULL,note TEXT NOT NULL,due_date TEXT,created_at timestamptz NOT NULL,
 PRIMARY KEY(task_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_task_files(
 task_id TEXT NOT NULL,revision bigint NOT NULL,name TEXT NOT NULL,content bytea NOT NULL,
 PRIMARY KEY(task_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_progress_updates(
  id TEXT PRIMARY KEY,series_id TEXT NOT NULL,sequence_no bigint NOT NULL CHECK(sequence_no>=0),
  owner_id TEXT NOT NULL,revision bigint NOT NULL CHECK(revision>=1),
  state TEXT NOT NULL CHECK(state IN ('visible','withdrawn')),created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_progress_versions(
  update_id TEXT NOT NULL,revision bigint NOT NULL,
  body TEXT NOT NULL,links_json TEXT NOT NULL,task_ids_json TEXT NOT NULL,created_at timestamptz NOT NULL,
  PRIMARY KEY(update_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS progress_material_links(
  id TEXT PRIMARY KEY,update_id TEXT NOT NULL,name TEXT NOT NULL,
  ext TEXT NOT NULL,sha256 TEXT NOT NULL,bytes bigint NOT NULL,status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed','withdrawn')),
  content bytea, blocks_json TEXT,error TEXT,lease TEXT,expires_at bigint, first_revision bigint,UNIQUE(update_id,sha256)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_progress_analysis(
  update_id TEXT NOT NULL,revision bigint NOT NULL,source_version TEXT NOT NULL,
  summary TEXT NOT NULL,created_at timestamptz NOT NULL,PRIMARY KEY(update_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_question_events(
 group_id TEXT NOT NULL,owner_id TEXT NOT NULL,
 source_key TEXT NOT NULL,revision bigint NOT NULL,track_key TEXT,status TEXT CHECK(status IN ('持续','已解决')),
 created_at timestamptz NOT NULL, PRIMARY KEY(group_id,owner_id,source_key,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_achievement_labels(
 group_id TEXT NOT NULL,owner_id TEXT NOT NULL,
 url TEXT NOT NULL,revision bigint NOT NULL,category TEXT NOT NULL CHECK(category IN ('未分类','实验','论文','代码','其他')),
 created_at timestamptz NOT NULL,PRIMARY KEY(group_id,owner_id,url,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_notification_preferences (
  user_id TEXT PRIMARY KEY,
  record bigint NOT NULL CHECK(record IN (0,1)),
  record_hours bigint NOT NULL CHECK(record_hours BETWEEN 1 AND 168),
  progress bigint NOT NULL CHECK(progress IN (0,1)),
  progress_days bigint NOT NULL CHECK(progress_days BETWEEN 1 AND 13),
  preparation bigint NOT NULL CHECK(preparation IN (0,1)),
  preparation_hours bigint NOT NULL CHECK(preparation_hours BETWEEN 1 AND 168)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_notification_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('scan','record','progress','preparation')),
  recipient TEXT,
  series_id TEXT,
  sequence_no bigint CHECK(sequence_no>=0),
  occurrence_id TEXT,
  due_at bigint NOT NULL,
  ready_at bigint NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','finished','cancelled','failed')),
  attempts bigint NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_token TEXT,
  lease_until bigint,
  CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
  CHECK((kind='scan' AND recipient IS NULL AND series_id IS NULL AND sequence_no IS NULL AND occurrence_id IS NULL) OR
    (kind<>'scan' AND recipient IS NOT NULL AND series_id IS NOT NULL AND sequence_no IS NOT NULL AND ((kind='progress')=(occurrence_id IS NULL))))
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_notification_outbox (
  job_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','cancelled','failed')),
  ready_at bigint NOT NULL,
  attempts bigint NOT NULL DEFAULT 0 CHECK(attempts>=0),
  retry_until bigint,
  delivered_at bigint,
  read_at bigint,
  CHECK((state='delivered')=(delivered_at IS NOT NULL)),
  CHECK(read_at IS NULL OR delivered_at IS NOT NULL)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_notification_audit (
  id bigint PRIMARY KEY,
  job_id TEXT NOT NULL,
  action TEXT NOT NULL,
  at bigint NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_advice (
 id TEXT PRIMARY KEY,group_id TEXT NOT NULL,owner_id TEXT NOT NULL,
 digest TEXT NOT NULL,input_json TEXT NOT NULL,sources_json TEXT NOT NULL,items_json TEXT NOT NULL,
 shared bigint NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT '待核对',created_at timestamptz NOT NULL,
 UNIQUE(group_id,owner_id,digest)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_preparation_versions(
 occurrence_id TEXT NOT NULL,owner_id TEXT NOT NULL,revision bigint NOT NULL,
 cutoff TEXT NOT NULL,created_at timestamptz NOT NULL,starts_at timestamptz NOT NULL,digest TEXT NOT NULL,items_json TEXT NOT NULL,discussion TEXT NOT NULL,adopted TEXT NOT NULL DEFAULT '[]',
 PRIMARY KEY(occurrence_id,owner_id,revision)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_preparation_runs(occ TEXT NOT NULL,owner TEXT NOT NULL,digest TEXT NOT NULL,attempt TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','done','failed')),payload TEXT,started bigint NOT NULL, PRIMARY KEY(occ,owner,digest),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS meeting_preparation_attempts(
 occ TEXT NOT NULL,owner TEXT NOT NULL,
 digest TEXT NOT NULL,attempt TEXT NOT NULL,PRIMARY KEY(occ,owner,digest,attempt)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_recorders(person_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(person_id,user_id),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_archives(person_id TEXT PRIMARY KEY, version bigint NOT NULL DEFAULT 0, program_id TEXT,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_batches(actor TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor,digest),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_entries(id TEXT PRIMARY KEY, person_id TEXT NOT NULL, meeting_date TEXT NOT NULL,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_versions(entry_id TEXT NOT NULL, revision bigint NOT NULL, raw TEXT NOT NULL, quote TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, withdrawn bigint NOT NULL DEFAULT 0, PRIMARY KEY(entry_id,revision),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_responses(id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_files(id TEXT PRIMARY KEY, person_id TEXT NOT NULL, response_id TEXT, name TEXT NOT NULL, body bytea NOT NULL, withdrawn bigint NOT NULL DEFAULT 0,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_programs(id TEXT PRIMARY KEY, institution TEXT NOT NULL, degree TEXT NOT NULL, cohort TEXT NOT NULL, edition TEXT NOT NULL, reference TEXT NOT NULL, rules TEXT NOT NULL, UNIQUE(institution,degree,cohort,edition),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_work_proofs(person_id TEXT NOT NULL, kind TEXT NOT NULL, work_id TEXT NOT NULL, rank bigint, file_id TEXT, PRIMARY KEY(person_id,kind,work_id),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_directions(person_id TEXT NOT NULL, revision bigint NOT NULL, content TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(person_id,revision),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS growth_advice(person_id TEXT NOT NULL, version bigint NOT NULL, state TEXT NOT NULL, refs TEXT NOT NULL, actor TEXT, grant_digest TEXT, model TEXT, target TEXT, lease TEXT, expires bigint, items TEXT, adopted TEXT NOT NULL DEFAULT '[]', shared bigint NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '', PRIMARY KEY(person_id,version),
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS journal_impact_factors (
      journal_id TEXT NOT NULL,
      year bigint NOT NULL CHECK(year BETWEEN 1900 AND 2100),
      value double precision NOT NULL CHECK(value >= 0),
      origin TEXT NOT NULL CHECK(origin IN ('publisher','reprint','manual')),
      reference TEXT NOT NULL,
      PRIMARY KEY(journal_id, year)
    ,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY
);

CREATE TABLE IF NOT EXISTS growth_response_withdrawals(response_id TEXT PRIMARY KEY, actor TEXT NOT NULL, at TEXT NOT NULL,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS feedback_reviews(run_id TEXT PRIMARY KEY, feedback_updated_at timestamptz NOT NULL, reviewed_by TEXT NOT NULL, reviewed_at timestamptz NOT NULL,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_topics (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL,
 engine_version TEXT NOT NULL DEFAULT 'pi-durable-1', revision bigint NOT NULL DEFAULT 1,
 state_json TEXT NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_runs (
 id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL, question TEXT NOT NULL, scope_json TEXT,
 submission_id TEXT, model_id TEXT, status TEXT NOT NULL CHECK(status IN ('admitted','running','paused','completed','cancelled','failed')),
 revision bigint NOT NULL DEFAULT 1, response_json TEXT, error TEXT, evidence_json TEXT NOT NULL DEFAULT '[]',
 projection_json TEXT, projected bigint NOT NULL DEFAULT 0, started_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 UNIQUE(topic_id,request_id)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_budgets (
 run_id TEXT PRIMARY KEY, max_tokens bigint NOT NULL, max_requests bigint NOT NULL,
 max_tools bigint NOT NULL, max_queries bigint NOT NULL DEFAULT 12, queries bigint NOT NULL DEFAULT 0, max_wall_ms bigint NOT NULL, elapsed_ms bigint NOT NULL DEFAULT 0, tools bigint NOT NULL DEFAULT 0
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_requests (
 id TEXT PRIMARY KEY, run_id TEXT NOT NULL, purpose TEXT NOT NULL,
 reserved_tokens bigint NOT NULL, actual_tokens bigint, cost_usd double precision, status TEXT NOT NULL,
 started_at timestamptz NOT NULL, settled_at timestamptz, usage_revision bigint NOT NULL DEFAULT 0
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_memories (
 id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 kind TEXT NOT NULL, body_json TEXT NOT NULL, dependencies_json TEXT NOT NULL DEFAULT '[]',
 level TEXT NOT NULL DEFAULT 'candidate', revision bigint NOT NULL DEFAULT 1, disabled bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS research_memory_events (
 id TEXT PRIMARY KEY, memory_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 revision bigint NOT NULL, operation TEXT NOT NULL, at TEXT NOT NULL
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS answer_reviews (
 id TEXT PRIMARY KEY, parent_run_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 request_id TEXT NOT NULL, answer_hash TEXT NOT NULL, source_versions_json TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL, result_json TEXT, reason TEXT, reserved_tokens bigint NOT NULL DEFAULT 0, actual_tokens bigint, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 UNIQUE(owner_id,parent_run_id,request_id)
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

CREATE TABLE IF NOT EXISTS answer_review_calls (
 id TEXT PRIMARY KEY, review_id TEXT NOT NULL, parent_run_id TEXT NOT NULL,
 owner_id TEXT NOT NULL, reserved_tokens bigint NOT NULL, actual_tokens bigint, cost_usd double precision
,
 legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY,
 workspace_id text NOT NULL DEFAULT knowpilot.current_workspace_id() REFERENCES workspaces(id)
);

ALTER TABLE users ALTER COLUMN created_at TYPE timestamptz USING created_at::timestamptz, ALTER COLUMN updated_at TYPE timestamptz USING updated_at::timestamptz;

ALTER TABLE users ADD COLUMN IF NOT EXISTS legacy_cursor bigint GENERATED BY DEFAULT AS IDENTITY;

ALTER TABLE meeting_series_scopes ADD CONSTRAINT meeting_series_scopes_scope_ref_1 UNIQUE(workspace_id,group_id,id);

ALTER TABLE documents ADD CONSTRAINT documents_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON documents FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE doc_chunks ADD CONSTRAINT doc_chunks_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE doc_chunks ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON doc_chunks FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE chunk_embeddings ADD CONSTRAINT chunk_embeddings_workspace_pk UNIQUE(workspace_id,chunk_id);

ALTER TABLE chunk_embeddings ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON chunk_embeddings FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ask_records ADD CONSTRAINT ask_records_workspace_pk UNIQUE(workspace_id,run_id);

ALTER TABLE ask_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ask_records FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE usage_events ADD CONSTRAINT usage_events_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON usage_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE submissions ADD CONSTRAINT submissions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON submissions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE submission_history ADD CONSTRAINT submission_history_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE submission_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON submission_history FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE code_assets ADD CONSTRAINT code_assets_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE code_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON code_assets FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE upload_sessions ADD CONSTRAINT upload_sessions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE upload_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON upload_sessions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE organize_plans ADD CONSTRAINT organize_plans_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE organize_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON organize_plans FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE organize_actions ADD CONSTRAINT organize_actions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE organize_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON organize_actions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE knowledge_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON knowledge_entries FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE patrol_rules ADD CONSTRAINT patrol_rules_workspace_pk UNIQUE(workspace_id,status);

ALTER TABLE patrol_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON patrol_rules FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE patrol_tasks ADD CONSTRAINT patrol_tasks_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE patrol_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON patrol_tasks FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE agent_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON agent_tasks FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE agent_task_attempts ADD CONSTRAINT agent_task_attempts_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE agent_task_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON agent_task_attempts FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE agent_task_checkpoints ADD CONSTRAINT agent_task_checkpoints_workspace_pk UNIQUE(workspace_id,task_id,version);

ALTER TABLE agent_task_checkpoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON agent_task_checkpoints FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE answer_feedback ADD CONSTRAINT answer_feedback_workspace_pk UNIQUE(workspace_id,run_id);

ALTER TABLE answer_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON answer_feedback FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE feedback_exports ADD CONSTRAINT feedback_exports_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE feedback_exports ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON feedback_exports FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ask_run_traces ADD CONSTRAINT ask_run_traces_workspace_pk UNIQUE(workspace_id,run_id);

ALTER TABLE ask_run_traces ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ask_run_traces FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE submission_rounds ADD CONSTRAINT submission_rounds_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE submission_rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON submission_rounds FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE people ADD CONSTRAINT people_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE people ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON people FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE patents ADD CONSTRAINT patents_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE patents ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON patents FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE patent_events ADD CONSTRAINT patent_events_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE patent_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON patent_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE theses ADD CONSTRAINT theses_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE theses ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON theses FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE thesis_title_history ADD CONSTRAINT thesis_title_history_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE thesis_title_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON thesis_title_history FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ledger_import_batches ADD CONSTRAINT ledger_import_batches_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE ledger_import_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ledger_import_batches FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ledger_import_rows ADD CONSTRAINT ledger_import_rows_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE ledger_import_rows ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ledger_import_rows FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ledger_export_audits ADD CONSTRAINT ledger_export_audits_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE ledger_export_audits ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ledger_export_audits FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE submission_delete_audits ADD CONSTRAINT submission_delete_audits_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE submission_delete_audits ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON submission_delete_audits FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE record_edit_audits ADD CONSTRAINT record_edit_audits_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE record_edit_audits ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON record_edit_audits FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE archived_doc_chunks ADD CONSTRAINT archived_doc_chunks_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE archived_doc_chunks ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON archived_doc_chunks FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE ledger_deletions ADD CONSTRAINT ledger_deletions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE ledger_deletions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON ledger_deletions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_notes ADD CONSTRAINT research_notes_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_notes FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_note_runs ADD CONSTRAINT research_note_runs_workspace_pk UNIQUE(workspace_id,note_id,run_id);

ALTER TABLE research_note_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_note_runs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_note_sources ADD CONSTRAINT research_note_sources_workspace_pk UNIQUE(workspace_id,note_id,run_id,citation_id);

ALTER TABLE research_note_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_note_sources FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE knowledge_discovery_settings ADD CONSTRAINT knowledge_discovery_settings_workspace_pk UNIQUE(workspace_id,owner_id);

ALTER TABLE knowledge_discovery_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON knowledge_discovery_settings FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE knowledge_discoveries ADD CONSTRAINT knowledge_discoveries_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE knowledge_discoveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON knowledge_discoveries FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE document_ingest_jobs ADD CONSTRAINT document_ingest_jobs_workspace_pk UNIQUE(workspace_id,document_id);

ALTER TABLE document_ingest_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON document_ingest_jobs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE document_ingest_receipts ADD CONSTRAINT document_ingest_receipts_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE document_ingest_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON document_ingest_receipts FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE document_ingest_leases ADD CONSTRAINT document_ingest_leases_workspace_pk UNIQUE(workspace_id,document_id);

ALTER TABLE document_ingest_leases ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON document_ingest_leases FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE document_deletion_requests ADD CONSTRAINT document_deletion_requests_workspace_pk UNIQUE(workspace_id,document_id);

ALTER TABLE document_deletion_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON document_deletion_requests FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_groups ADD CONSTRAINT meeting_groups_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_groups ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_groups FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_memberships ADD CONSTRAINT meeting_memberships_workspace_pk UNIQUE(workspace_id,group_id,user_id);

ALTER TABLE meeting_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_memberships FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_mentor_assignments ADD CONSTRAINT meeting_mentor_assignments_workspace_pk UNIQUE(workspace_id,group_id,mentor_id,student_id);

ALTER TABLE meeting_mentor_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_mentor_assignments FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_series_scopes ADD CONSTRAINT meeting_series_scopes_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_series_scopes ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_series_scopes FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_series_managers ADD CONSTRAINT meeting_series_managers_workspace_pk UNIQUE(workspace_id,group_id,series_id,user_id);

ALTER TABLE meeting_series_managers ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_series_managers FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_access_audit ADD CONSTRAINT meeting_access_audit_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_access_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_access_audit FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_series ADD CONSTRAINT meeting_series_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_series ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_series FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_schedule_rules ADD CONSTRAINT meeting_schedule_rules_workspace_pk UNIQUE(workspace_id,series_id,revision);

ALTER TABLE meeting_schedule_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_schedule_rules FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_occurrences ADD CONSTRAINT meeting_occurrences_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_occurrences ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_occurrences FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_schedule_events ADD CONSTRAINT meeting_schedule_events_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_schedule_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_schedule_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_workspace_pk UNIQUE(workspace_id,occurrence_id,user_id);

ALTER TABLE meeting_participants ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_participants FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_channel_candidates ADD CONSTRAINT meeting_channel_candidates_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_channel_candidates ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_channel_candidates FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_channel_audit ADD CONSTRAINT meeting_channel_audit_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_channel_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_channel_audit FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_submissions ADD CONSTRAINT meeting_submissions_workspace_pk UNIQUE(workspace_id,occurrence_id,owner_id);

ALTER TABLE meeting_submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_submissions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_materials ADD CONSTRAINT meeting_materials_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_materials ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_materials FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_material_originals ADD CONSTRAINT meeting_material_originals_workspace_pk UNIQUE(workspace_id,material_id);

ALTER TABLE meeting_material_originals ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_material_originals FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_submission_events ADD CONSTRAINT meeting_submission_events_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_submission_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_submission_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_record_drafts ADD CONSTRAINT meeting_record_drafts_workspace_pk UNIQUE(workspace_id,occurrence_id,owner_id);

ALTER TABLE meeting_record_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_record_drafts FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_record_runs ADD CONSTRAINT meeting_record_runs_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_record_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_record_runs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_record_versions ADD CONSTRAINT meeting_record_versions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_record_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_record_versions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_record_revocations ADD CONSTRAINT meeting_record_revocations_workspace_pk UNIQUE(workspace_id,version_id);

ALTER TABLE meeting_record_revocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_record_revocations FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_record_agent_originals ADD CONSTRAINT meeting_record_agent_originals_workspace_pk UNIQUE(workspace_id,occurrence_id,owner_id,source_version,revision);

ALTER TABLE meeting_record_agent_originals ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_record_agent_originals FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_feedback ADD CONSTRAINT meeting_feedback_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_feedback FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_feedback_versions ADD CONSTRAINT meeting_feedback_versions_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_feedback_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_feedback_versions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_tasks ADD CONSTRAINT research_tasks_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_tasks FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_workspace_pk UNIQUE(workspace_id,source_key);

ALTER TABLE research_task_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_task_sources FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_task_events ADD CONSTRAINT research_task_events_workspace_pk UNIQUE(workspace_id,task_id,revision);

ALTER TABLE research_task_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_task_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_task_files ADD CONSTRAINT research_task_files_workspace_pk UNIQUE(workspace_id,task_id,revision);

ALTER TABLE research_task_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_task_files FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_progress_updates ADD CONSTRAINT research_progress_updates_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_progress_updates ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_progress_updates FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_progress_versions ADD CONSTRAINT research_progress_versions_workspace_pk UNIQUE(workspace_id,update_id,revision);

ALTER TABLE research_progress_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_progress_versions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE progress_material_links ADD CONSTRAINT progress_material_links_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE progress_material_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON progress_material_links FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_progress_analysis ADD CONSTRAINT research_progress_analysis_workspace_pk UNIQUE(workspace_id,update_id,revision);

ALTER TABLE research_progress_analysis ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_progress_analysis FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_question_events ADD CONSTRAINT research_question_events_workspace_pk UNIQUE(workspace_id,group_id,owner_id,source_key,revision);

ALTER TABLE research_question_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_question_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_achievement_labels ADD CONSTRAINT research_achievement_labels_workspace_pk UNIQUE(workspace_id,group_id,owner_id,url,revision);

ALTER TABLE research_achievement_labels ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_achievement_labels FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_notification_preferences ADD CONSTRAINT meeting_notification_preferences_workspace_pk UNIQUE(workspace_id,user_id);

ALTER TABLE meeting_notification_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_notification_preferences FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_notification_jobs ADD CONSTRAINT meeting_notification_jobs_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_notification_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_notification_jobs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_notification_outbox ADD CONSTRAINT meeting_notification_outbox_workspace_pk UNIQUE(workspace_id,job_id);

ALTER TABLE meeting_notification_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_notification_outbox FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_notification_audit ADD CONSTRAINT meeting_notification_audit_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE meeting_notification_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_notification_audit FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_advice ADD CONSTRAINT research_advice_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_advice ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_advice FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_preparation_versions ADD CONSTRAINT meeting_preparation_versions_workspace_pk UNIQUE(workspace_id,occurrence_id,owner_id,revision);

ALTER TABLE meeting_preparation_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_preparation_versions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_preparation_runs ADD CONSTRAINT meeting_preparation_runs_workspace_pk UNIQUE(workspace_id,occ,owner,digest);

ALTER TABLE meeting_preparation_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_preparation_runs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE meeting_preparation_attempts ADD CONSTRAINT meeting_preparation_attempts_workspace_pk UNIQUE(workspace_id,occ,owner,digest,attempt);

ALTER TABLE meeting_preparation_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON meeting_preparation_attempts FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_recorders ADD CONSTRAINT growth_recorders_workspace_pk UNIQUE(workspace_id,person_id,user_id);

ALTER TABLE growth_recorders ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_recorders FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_archives ADD CONSTRAINT growth_archives_workspace_pk UNIQUE(workspace_id,person_id);

ALTER TABLE growth_archives ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_archives FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_batches ADD CONSTRAINT growth_batches_workspace_pk UNIQUE(workspace_id,actor,digest);

ALTER TABLE growth_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_batches FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_entries ADD CONSTRAINT growth_entries_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE growth_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_entries FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_versions ADD CONSTRAINT growth_versions_workspace_pk UNIQUE(workspace_id,entry_id,revision);

ALTER TABLE growth_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_versions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_responses ADD CONSTRAINT growth_responses_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE growth_responses ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_responses FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_files ADD CONSTRAINT growth_files_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE growth_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_files FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_programs ADD CONSTRAINT growth_programs_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE growth_programs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_programs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_work_proofs ADD CONSTRAINT growth_work_proofs_workspace_pk UNIQUE(workspace_id,person_id,kind,work_id);

ALTER TABLE growth_work_proofs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_work_proofs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_directions ADD CONSTRAINT growth_directions_workspace_pk UNIQUE(workspace_id,person_id,revision);

ALTER TABLE growth_directions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_directions FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_advice ADD CONSTRAINT growth_advice_workspace_pk UNIQUE(workspace_id,person_id,version);

ALTER TABLE growth_advice ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_advice FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE growth_response_withdrawals ADD CONSTRAINT growth_response_withdrawals_workspace_pk UNIQUE(workspace_id,response_id);

ALTER TABLE growth_response_withdrawals ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON growth_response_withdrawals FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE feedback_reviews ADD CONSTRAINT feedback_reviews_workspace_pk UNIQUE(workspace_id,run_id);

ALTER TABLE feedback_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON feedback_reviews FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_topics ADD CONSTRAINT research_topics_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_topics ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_topics FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_runs ADD CONSTRAINT research_runs_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_runs FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_budgets ADD CONSTRAINT research_budgets_workspace_pk UNIQUE(workspace_id,run_id);

ALTER TABLE research_budgets ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_budgets FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_requests ADD CONSTRAINT research_requests_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_requests FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_memories ADD CONSTRAINT research_memories_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_memories ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_memories FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE research_memory_events ADD CONSTRAINT research_memory_events_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE research_memory_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON research_memory_events FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE answer_reviews ADD CONSTRAINT answer_reviews_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE answer_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON answer_reviews FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE answer_review_calls ADD CONSTRAINT answer_review_calls_workspace_pk UNIQUE(workspace_id,id);

ALTER TABLE answer_review_calls ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON answer_review_calls FOR ALL USING(knowpilot.is_member(workspace_id)) WITH CHECK(knowpilot.is_member(workspace_id));

ALTER TABLE system_config ADD CONSTRAINT system_config_fk_0 FOREIGN KEY(updated_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE documents ADD CONSTRAINT documents_fk_0 FOREIGN KEY(consent_confirmed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE documents ADD CONSTRAINT documents_fk_1 FOREIGN KEY(uploaded_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE doc_chunks ADD CONSTRAINT doc_chunks_fk_0 FOREIGN KEY(workspace_id,doc_id) REFERENCES documents(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE chunk_embeddings ADD CONSTRAINT chunk_embeddings_fk_0 FOREIGN KEY(workspace_id,chunk_id) REFERENCES doc_chunks(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ask_records ADD CONSTRAINT ask_records_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE usage_events ADD CONSTRAINT usage_events_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submissions ADD CONSTRAINT submissions_fk_0 FOREIGN KEY(workspace_id,submitter_person_id) REFERENCES people(workspace_id,id) ON DELETE SET NULL (submitter_person_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submissions ADD CONSTRAINT submissions_fk_1 FOREIGN KEY(submitter_user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submissions ADD CONSTRAINT submissions_fk_2 FOREIGN KEY(journal_id) REFERENCES journals(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submissions ADD CONSTRAINT submissions_fk_3 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_history ADD CONSTRAINT submission_history_fk_0 FOREIGN KEY(changed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_history ADD CONSTRAINT submission_history_fk_1 FOREIGN KEY(workspace_id,submission_id) REFERENCES submissions(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE code_assets ADD CONSTRAINT code_assets_fk_0 FOREIGN KEY(workspace_id,documentation_id) REFERENCES documents(workspace_id,id) ON DELETE SET NULL (documentation_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE code_assets ADD CONSTRAINT code_assets_fk_1 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE upload_sessions ADD CONSTRAINT upload_sessions_fk_0 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE journal_rankings ADD CONSTRAINT journal_rankings_fk_0 FOREIGN KEY(verified_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE journal_rankings ADD CONSTRAINT journal_rankings_fk_1 FOREIGN KEY(journal_id) REFERENCES journals(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_fk_0 FOREIGN KEY(workspace_id,document_id) REFERENCES documents(workspace_id,id) ON DELETE SET NULL (document_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_fk_1 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_fk_2 FOREIGN KEY(confirmed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patrol_rules ADD CONSTRAINT patrol_rules_fk_0 FOREIGN KEY(updated_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patrol_tasks ADD CONSTRAINT patrol_tasks_fk_0 FOREIGN KEY(dismissed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patrol_tasks ADD CONSTRAINT patrol_tasks_fk_1 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE user_quotas ADD CONSTRAINT user_quotas_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE agent_task_attempts ADD CONSTRAINT agent_task_attempts_fk_0 FOREIGN KEY(workspace_id,task_id) REFERENCES agent_tasks(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE agent_task_checkpoints ADD CONSTRAINT agent_task_checkpoints_fk_0 FOREIGN KEY(workspace_id,task_id) REFERENCES agent_tasks(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE answer_feedback ADD CONSTRAINT answer_feedback_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE feedback_exports ADD CONSTRAINT feedback_exports_fk_0 FOREIGN KEY(exported_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ask_run_traces ADD CONSTRAINT ask_run_traces_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_rounds ADD CONSTRAINT submission_rounds_fk_0 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_rounds ADD CONSTRAINT submission_rounds_fk_1 FOREIGN KEY(journal_id) REFERENCES journals(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_rounds ADD CONSTRAINT submission_rounds_fk_2 FOREIGN KEY(workspace_id,submission_id) REFERENCES submissions(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE people ADD CONSTRAINT people_fk_0 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE people ADD CONSTRAINT people_fk_1 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patents ADD CONSTRAINT patents_fk_0 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patents ADD CONSTRAINT patents_fk_1 FOREIGN KEY(owner_user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patents ADD CONSTRAINT patents_fk_2 FOREIGN KEY(workspace_id,applicant_person_id) REFERENCES people(workspace_id,id) ON DELETE SET NULL (applicant_person_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patent_events ADD CONSTRAINT patent_events_fk_0 FOREIGN KEY(recorded_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE patent_events ADD CONSTRAINT patent_events_fk_1 FOREIGN KEY(workspace_id,patent_id) REFERENCES patents(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE theses ADD CONSTRAINT theses_fk_0 FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE theses ADD CONSTRAINT theses_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE SET NULL (person_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE thesis_title_history ADD CONSTRAINT thesis_title_history_fk_0 FOREIGN KEY(changed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE thesis_title_history ADD CONSTRAINT thesis_title_history_fk_1 FOREIGN KEY(workspace_id,thesis_id) REFERENCES theses(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ledger_import_batches ADD CONSTRAINT ledger_import_batches_fk_0 FOREIGN KEY(uploaded_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ledger_import_rows ADD CONSTRAINT ledger_import_rows_fk_0 FOREIGN KEY(workspace_id,batch_id) REFERENCES ledger_import_batches(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ledger_export_audits ADD CONSTRAINT ledger_export_audits_fk_0 FOREIGN KEY(exported_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE submission_delete_audits ADD CONSTRAINT submission_delete_audits_fk_0 FOREIGN KEY(deleted_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE record_edit_audits ADD CONSTRAINT record_edit_audits_fk_0 FOREIGN KEY(changed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ledger_deletions ADD CONSTRAINT ledger_deletions_fk_0 FOREIGN KEY(restored_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ledger_deletions ADD CONSTRAINT ledger_deletions_fk_1 FOREIGN KEY(deleted_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_notes ADD CONSTRAINT research_notes_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_note_runs ADD CONSTRAINT research_note_runs_fk_0 FOREIGN KEY(workspace_id,note_id) REFERENCES research_notes(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_note_sources ADD CONSTRAINT research_note_sources_fk_0 FOREIGN KEY(workspace_id,note_id,run_id) REFERENCES research_note_runs(workspace_id,note_id,run_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE knowledge_discovery_settings ADD CONSTRAINT knowledge_discovery_settings_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE knowledge_discoveries ADD CONSTRAINT knowledge_discoveries_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE document_ingest_jobs ADD CONSTRAINT document_ingest_jobs_fk_0 FOREIGN KEY(workspace_id,document_id) REFERENCES documents(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE document_ingest_receipts ADD CONSTRAINT document_ingest_receipts_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE document_ingest_receipts ADD CONSTRAINT document_ingest_receipts_fk_1 FOREIGN KEY(workspace_id,document_id) REFERENCES document_ingest_jobs(workspace_id,document_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE document_ingest_leases ADD CONSTRAINT document_ingest_leases_fk_0 FOREIGN KEY(workspace_id,document_id) REFERENCES documents(workspace_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_memberships ADD CONSTRAINT meeting_memberships_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_memberships ADD CONSTRAINT meeting_memberships_fk_1 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_mentor_assignments ADD CONSTRAINT meeting_mentor_assignments_fk_0 FOREIGN KEY(workspace_id,group_id,student_id) REFERENCES meeting_memberships(workspace_id,group_id,user_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_mentor_assignments ADD CONSTRAINT meeting_mentor_assignments_fk_1 FOREIGN KEY(workspace_id,group_id,mentor_id) REFERENCES meeting_memberships(workspace_id,group_id,user_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_series_scopes ADD CONSTRAINT meeting_series_scopes_fk_0 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_series_managers ADD CONSTRAINT meeting_series_managers_fk_0 FOREIGN KEY(workspace_id,group_id,user_id) REFERENCES meeting_memberships(workspace_id,group_id,user_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_series_managers ADD CONSTRAINT meeting_series_managers_fk_1 FOREIGN KEY(workspace_id,group_id,series_id) REFERENCES meeting_series_scopes(workspace_id,group_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_access_audit ADD CONSTRAINT meeting_access_audit_fk_0 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_access_audit ADD CONSTRAINT meeting_access_audit_fk_1 FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_series ADD CONSTRAINT meeting_series_fk_0 FOREIGN KEY(workspace_id,id) REFERENCES meeting_series_scopes(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_schedule_rules ADD CONSTRAINT meeting_schedule_rules_fk_0 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_occurrences ADD CONSTRAINT meeting_occurrences_fk_0 FOREIGN KEY(workspace_id,series_id,rule_revision) REFERENCES meeting_schedule_rules(workspace_id,series_id,revision) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_occurrences ADD CONSTRAINT meeting_occurrences_fk_1 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_schedule_events ADD CONSTRAINT meeting_schedule_events_fk_0 FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_schedule_events ADD CONSTRAINT meeting_schedule_events_fk_1 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_schedule_events ADD CONSTRAINT meeting_schedule_events_fk_2 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_fk_1 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_candidates ADD CONSTRAINT meeting_channel_candidates_fk_0 FOREIGN KEY(confirmed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_candidates ADD CONSTRAINT meeting_channel_candidates_fk_1 FOREIGN KEY(submitted_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_candidates ADD CONSTRAINT meeting_channel_candidates_fk_2 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_candidates ADD CONSTRAINT meeting_channel_candidates_fk_3 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_audit ADD CONSTRAINT meeting_channel_audit_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_channel_audit ADD CONSTRAINT meeting_channel_audit_fk_1 FOREIGN KEY(workspace_id,candidate_id) REFERENCES meeting_channel_candidates(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_submissions ADD CONSTRAINT meeting_submissions_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_participants(workspace_id,occurrence_id,user_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_materials ADD CONSTRAINT meeting_materials_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_material_originals ADD CONSTRAINT meeting_material_originals_fk_0 FOREIGN KEY(workspace_id,material_id) REFERENCES meeting_materials(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_submission_events ADD CONSTRAINT meeting_submission_events_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_drafts ADD CONSTRAINT meeting_record_drafts_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_runs ADD CONSTRAINT meeting_record_runs_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_versions ADD CONSTRAINT meeting_record_versions_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_versions ADD CONSTRAINT meeting_record_versions_fk_1 FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_revocations ADD CONSTRAINT meeting_record_revocations_fk_0 FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_revocations ADD CONSTRAINT meeting_record_revocations_fk_1 FOREIGN KEY(workspace_id,version_id) REFERENCES meeting_record_versions(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_record_agent_originals ADD CONSTRAINT meeting_record_agent_originals_fk_0 FOREIGN KEY(workspace_id,occurrence_id,owner_id) REFERENCES meeting_submissions(workspace_id,occurrence_id,owner_id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_feedback ADD CONSTRAINT meeting_feedback_fk_0 FOREIGN KEY(author_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_feedback ADD CONSTRAINT meeting_feedback_fk_1 FOREIGN KEY(workspace_id,record_version_id) REFERENCES meeting_record_versions(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_feedback_versions ADD CONSTRAINT meeting_feedback_versions_fk_0 FOREIGN KEY(confirmed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_feedback_versions ADD CONSTRAINT meeting_feedback_versions_fk_1 FOREIGN KEY(workspace_id,feedback_id) REFERENCES meeting_feedback(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_tasks ADD CONSTRAINT research_tasks_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_tasks ADD CONSTRAINT research_tasks_fk_1 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_fk_0 FOREIGN KEY(workspace_id,feedback_version_id) REFERENCES meeting_feedback_versions(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_fk_1 FOREIGN KEY(workspace_id,feedback_id) REFERENCES meeting_feedback(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_fk_2 FOREIGN KEY(workspace_id,record_version_id) REFERENCES meeting_record_versions(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_fk_3 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_sources ADD CONSTRAINT research_task_sources_fk_4 FOREIGN KEY(workspace_id,task_id) REFERENCES research_tasks(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_events ADD CONSTRAINT research_task_events_fk_0 FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_events ADD CONSTRAINT research_task_events_fk_1 FOREIGN KEY(workspace_id,task_id) REFERENCES research_tasks(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_task_files ADD CONSTRAINT research_task_files_fk_0 FOREIGN KEY(workspace_id,task_id,revision) REFERENCES research_task_events(workspace_id,task_id,revision) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_progress_updates ADD CONSTRAINT research_progress_updates_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_progress_updates ADD CONSTRAINT research_progress_updates_fk_1 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_progress_versions ADD CONSTRAINT research_progress_versions_fk_0 FOREIGN KEY(workspace_id,update_id) REFERENCES research_progress_updates(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE progress_material_links ADD CONSTRAINT progress_material_links_fk_0 FOREIGN KEY(workspace_id,update_id) REFERENCES research_progress_updates(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_progress_analysis ADD CONSTRAINT research_progress_analysis_fk_0 FOREIGN KEY(workspace_id,update_id) REFERENCES research_progress_updates(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_question_events ADD CONSTRAINT research_question_events_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_question_events ADD CONSTRAINT research_question_events_fk_1 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_achievement_labels ADD CONSTRAINT research_achievement_labels_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_achievement_labels ADD CONSTRAINT research_achievement_labels_fk_1 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_preferences ADD CONSTRAINT meeting_notification_preferences_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_jobs ADD CONSTRAINT meeting_notification_jobs_fk_0 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_jobs ADD CONSTRAINT meeting_notification_jobs_fk_1 FOREIGN KEY(workspace_id,series_id) REFERENCES meeting_series(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_jobs ADD CONSTRAINT meeting_notification_jobs_fk_2 FOREIGN KEY(recipient) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_outbox ADD CONSTRAINT meeting_notification_outbox_fk_0 FOREIGN KEY(workspace_id,job_id) REFERENCES meeting_notification_jobs(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_notification_audit ADD CONSTRAINT meeting_notification_audit_fk_0 FOREIGN KEY(workspace_id,job_id) REFERENCES meeting_notification_jobs(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_advice ADD CONSTRAINT research_advice_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_advice ADD CONSTRAINT research_advice_fk_1 FOREIGN KEY(workspace_id,group_id) REFERENCES meeting_groups(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_versions ADD CONSTRAINT meeting_preparation_versions_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_versions ADD CONSTRAINT meeting_preparation_versions_fk_1 FOREIGN KEY(workspace_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_runs ADD CONSTRAINT meeting_preparation_runs_fk_0 FOREIGN KEY(owner) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_runs ADD CONSTRAINT meeting_preparation_runs_fk_1 FOREIGN KEY(workspace_id,occ) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_attempts ADD CONSTRAINT meeting_preparation_attempts_fk_0 FOREIGN KEY(owner) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE meeting_preparation_attempts ADD CONSTRAINT meeting_preparation_attempts_fk_1 FOREIGN KEY(workspace_id,occ) REFERENCES meeting_occurrences(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_recorders ADD CONSTRAINT growth_recorders_fk_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_recorders ADD CONSTRAINT growth_recorders_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_archives ADD CONSTRAINT growth_archives_fk_0 FOREIGN KEY(workspace_id,program_id) REFERENCES growth_programs(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_archives ADD CONSTRAINT growth_archives_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_batches ADD CONSTRAINT growth_batches_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_entries ADD CONSTRAINT growth_entries_fk_0 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_versions ADD CONSTRAINT growth_versions_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_versions ADD CONSTRAINT growth_versions_fk_1 FOREIGN KEY(workspace_id,entry_id) REFERENCES growth_entries(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_responses ADD CONSTRAINT growth_responses_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_responses ADD CONSTRAINT growth_responses_fk_1 FOREIGN KEY(workspace_id,entry_id) REFERENCES growth_entries(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_files ADD CONSTRAINT growth_files_fk_0 FOREIGN KEY(workspace_id,response_id) REFERENCES growth_responses(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_files ADD CONSTRAINT growth_files_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_work_proofs ADD CONSTRAINT growth_work_proofs_fk_0 FOREIGN KEY(workspace_id,file_id) REFERENCES growth_files(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_work_proofs ADD CONSTRAINT growth_work_proofs_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_directions ADD CONSTRAINT growth_directions_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_directions ADD CONSTRAINT growth_directions_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_advice ADD CONSTRAINT growth_advice_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_advice ADD CONSTRAINT growth_advice_fk_1 FOREIGN KEY(workspace_id,person_id) REFERENCES people(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE journal_impact_factors ADD CONSTRAINT journal_impact_factors_fk_0 FOREIGN KEY(journal_id) REFERENCES journals(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_response_withdrawals ADD CONSTRAINT growth_response_withdrawals_fk_0 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE growth_response_withdrawals ADD CONSTRAINT growth_response_withdrawals_fk_1 FOREIGN KEY(workspace_id,response_id) REFERENCES growth_responses(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE feedback_reviews ADD CONSTRAINT feedback_reviews_fk_0 FOREIGN KEY(reviewed_by) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE feedback_reviews ADD CONSTRAINT feedback_reviews_fk_1 FOREIGN KEY(workspace_id,run_id) REFERENCES answer_feedback(workspace_id,run_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_topics ADD CONSTRAINT research_topics_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_runs ADD CONSTRAINT research_runs_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_runs ADD CONSTRAINT research_runs_fk_1 FOREIGN KEY(workspace_id,topic_id) REFERENCES research_topics(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_budgets ADD CONSTRAINT research_budgets_fk_0 FOREIGN KEY(workspace_id,run_id) REFERENCES research_runs(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_requests ADD CONSTRAINT research_requests_fk_0 FOREIGN KEY(workspace_id,run_id) REFERENCES research_runs(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_memories ADD CONSTRAINT research_memories_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_memories ADD CONSTRAINT research_memories_fk_1 FOREIGN KEY(workspace_id,topic_id) REFERENCES research_topics(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE research_memory_events ADD CONSTRAINT research_memory_events_fk_0 FOREIGN KEY(workspace_id,memory_id) REFERENCES research_memories(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE answer_reviews ADD CONSTRAINT answer_reviews_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE answer_review_calls ADD CONSTRAINT answer_review_calls_fk_0 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE answer_review_calls ADD CONSTRAINT answer_review_calls_fk_1 FOREIGN KEY(workspace_id,review_id) REFERENCES answer_reviews(workspace_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX idx_documents_material ON documents(material);

CREATE INDEX idx_documents_content_hash ON documents(content_hash);

CREATE INDEX idx_doc_chunks_doc ON doc_chunks(doc_id);

CREATE INDEX idx_chunk_embeddings_model ON chunk_embeddings(model);

CREATE INDEX idx_ask_records_asked_at ON ask_records(asked_at DESC);

CREATE UNIQUE INDEX idx_usage_events_event ON usage_events(event_id);

CREATE INDEX idx_usage_events_created ON usage_events(created_at DESC);

CREATE INDEX idx_usage_events_run ON usage_events(run_id);

CREATE UNIQUE INDEX idx_journals_name ON journals(lower(name));

CREATE INDEX idx_submissions_updated ON submissions(updated_at DESC);

CREATE INDEX idx_submission_history_sub
        ON submission_history(submission_id, changed_at);

CREATE INDEX idx_code_assets_project ON code_assets(project);

CREATE INDEX idx_upload_sessions_updated ON upload_sessions(updated_at);

CREATE INDEX idx_organize_plans_asset ON organize_plans(asset_id, created_at);

CREATE INDEX idx_organize_actions_plan ON organize_actions(plan_id, ord);

CREATE UNIQUE INDEX idx_journal_rankings_key
        ON journal_rankings(journal_id, year, system, category);

CREATE INDEX idx_journal_rankings_journal
        ON journal_rankings(journal_id, year DESC);

CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);

CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);

CREATE INDEX idx_ask_records_user ON ask_records(user_id, asked_at DESC);

CREATE INDEX idx_code_assets_created_by ON code_assets(created_by);

CREATE INDEX idx_upload_sessions_created_by ON upload_sessions(created_by);

CREATE INDEX idx_knowledge_entries_group      ON knowledge_entries(group_id);

CREATE INDEX idx_knowledge_entries_status     ON knowledge_entries(status, observed_at DESC);

CREATE INDEX idx_knowledge_entries_created_by ON knowledge_entries(created_by, observed_at DESC);

CREATE INDEX idx_knowledge_entries_document   ON knowledge_entries(document_id);

CREATE UNIQUE INDEX idx_patrol_tasks_live
        ON patrol_tasks(target_type, target_id) WHERE status IN ('open','dismissed');

CREATE INDEX idx_patrol_tasks_owner  ON patrol_tasks(owner_id);

CREATE INDEX idx_patrol_tasks_status ON patrol_tasks(status);

CREATE INDEX idx_agent_tasks_owner   ON agent_tasks(owner_id);

CREATE INDEX idx_agent_tasks_status  ON agent_tasks(status);

CREATE INDEX idx_agent_tasks_expires ON agent_tasks(expires_at);

CREATE INDEX idx_agent_task_attempts_task ON agent_task_attempts(task_id);

CREATE INDEX idx_answer_feedback_rating ON answer_feedback(rating, updated_at DESC);

CREATE INDEX idx_answer_feedback_user ON answer_feedback(user_id, updated_at DESC);

CREATE INDEX idx_feedback_exports_time ON feedback_exports(exported_at DESC);

CREATE INDEX idx_feedback_exports_run ON feedback_exports(run_id);

CREATE INDEX idx_organize_actions_plan_phase ON organize_actions(plan_id, phase, ord);

CREATE INDEX idx_ask_run_traces_asked ON ask_run_traces(asked_at DESC);

CREATE INDEX idx_ask_run_traces_user ON ask_run_traces(user_id, asked_at DESC);

CREATE INDEX idx_ask_run_traces_outcome ON ask_run_traces(outcome, asked_at DESC);

CREATE UNIQUE INDEX idx_submission_rounds_no
        ON submission_rounds(submission_id, round_no);

CREATE INDEX idx_submission_rounds_submission
        ON submission_rounds(submission_id, round_no DESC);

CREATE UNIQUE INDEX idx_people_student_no
        ON people(student_no) WHERE student_no IS NOT NULL AND student_no <> '';

CREATE UNIQUE INDEX idx_people_user
        ON people(user_id) WHERE user_id IS NOT NULL;

CREATE INDEX idx_people_name ON people(name);

CREATE INDEX idx_people_status ON people(status, name);

CREATE INDEX idx_patents_owner ON patents(owner_user_id, updated_at DESC);

CREATE INDEX idx_patents_name ON patents(name);

CREATE INDEX idx_patent_events_patent ON patent_events(patent_id, recorded_at);

CREATE INDEX idx_theses_person ON theses(person_id);

CREATE INDEX idx_theses_updated ON theses(updated_at DESC);

CREATE INDEX idx_thesis_title_history ON thesis_title_history(thesis_id, changed_at);

CREATE INDEX idx_ledger_batches_owner ON ledger_import_batches(uploaded_by, created_at DESC);

CREATE INDEX idx_ledger_rows_batch ON ledger_import_rows(batch_id, sheet_name, row_no);

CREATE INDEX idx_ledger_rows_status ON ledger_import_rows(batch_id, status);

CREATE INDEX idx_ledger_export_audits_time ON ledger_export_audits(created_at DESC);

CREATE INDEX idx_submission_delete_audits_time
        ON submission_delete_audits(deleted_at DESC);

CREATE INDEX idx_record_edit_audits_record
        ON record_edit_audits(record_type, record_id, changed_at DESC);

CREATE INDEX idx_archived_doc_chunks_source
        ON archived_doc_chunks(doc_id, index_version, page, ordinal);

CREATE UNIQUE INDEX idx_ledger_deletions_active
        ON ledger_deletions(kind, record_id) WHERE restored_at IS NULL;

CREATE INDEX idx_submissions_submitter_person ON submissions(submitter_person_id);

CREATE INDEX idx_research_notes_owner ON research_notes(owner_id, updated_at DESC, id);

CREATE INDEX idx_knowledge_discoveries_owner_time ON knowledge_discoveries(owner_id, created_at);

CREATE INDEX idx_document_ingest_queue ON document_ingest_jobs(status, queued_at, document_id);

CREATE INDEX idx_document_ingest_receipts_owner ON document_ingest_receipts(owner_id, created_at DESC, id);

CREATE INDEX idx_document_ingest_receipts_document ON document_ingest_receipts(document_id);

CREATE INDEX meeting_members_by_user ON meeting_memberships(user_id,group_id);

CREATE INDEX meeting_participants_user ON meeting_participants(user_id,occurrence_id);

CREATE INDEX meeting_channel_by_series ON meeting_channel_candidates(series_id,created_at);

CREATE INDEX meeting_channel_rate_window ON meeting_channel_candidates(submitted_by,created_at);

CREATE UNIQUE INDEX meeting_material_scoped_hash ON meeting_materials(occurrence_id,owner_id,sha256) WHERE status<>'withdrawn';

CREATE INDEX meeting_material_queue ON meeting_materials(status, expires_at);

CREATE UNIQUE INDEX meeting_record_active_run ON meeting_record_runs(occurrence_id,owner_id) WHERE outcome='running';

CREATE INDEX research_tasks_subject ON research_tasks(group_id,owner_id,created_at);

CREATE INDEX research_progress_cycle ON research_progress_updates(series_id,sequence_no,owner_id);

CREATE INDEX meeting_notification_job_ready ON meeting_notification_jobs(state,ready_at,lease_until);

CREATE INDEX meeting_notification_job_recipient ON meeting_notification_jobs(recipient,series_id);

CREATE INDEX meeting_notification_outbox_ready ON meeting_notification_outbox(state,ready_at);

CREATE INDEX growth_entries_person ON growth_entries(person_id,meeting_date DESC);

CREATE INDEX growth_responses_entry ON growth_responses(entry_id);

CREATE INDEX growth_jobs_pending ON growth_advice(state,expires);

CREATE INDEX research_topics_owner ON research_topics(owner_id,updated_at DESC,id);

CREATE INDEX research_runs_owner ON research_runs(owner_id,topic_id,started_at,id);

CREATE UNIQUE INDEX research_runs_one_active ON research_runs(topic_id) WHERE status IN ('admitted','running','paused','failed');

CREATE INDEX research_memories_owner ON research_memories(owner_id,topic_id,disabled);

CREATE VIEW meeting_subject_access WITH (security_invoker=true) AS
        SELECT m.group_id,m.user_id AS student_id,m.user_id AS viewer_id,'owner' AS relationship
          FROM meeting_memberships m JOIN users u ON u.id=m.user_id AND u.status='active'
        UNION ALL
        SELECT a.group_id,a.student_id,a.mentor_id,'mentor'
          FROM meeting_mentor_assignments a
          JOIN meeting_memberships s ON s.group_id=a.group_id AND s.user_id=a.student_id AND s.active=1
          JOIN meeting_memberships m ON m.group_id=a.group_id AND m.user_id=a.mentor_id AND m.active=1
          JOIN users u ON u.id=m.user_id AND u.role='mentor' AND u.status='active'
          JOIN users student ON student.id=s.user_id AND student.role='member' AND student.status='active';
`;
