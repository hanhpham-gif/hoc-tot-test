PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE IF NOT EXISTS "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE students (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  alias TEXT NOT NULL,
  class_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  answer_key TEXT NOT NULL DEFAULT '',
  rubric_json TEXT NOT NULL,
  max_score REAL NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  client_request_id TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL REFERENCES students(id),
  assignment_id TEXT NOT NULL REFERENCES assignments(id),
  assignment_snapshot TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('teacher_photo')),
  status TEXT NOT NULL CHECK (status IN ('uploading','queued','grading','needs_review','ai_error','final')),
  attempt_no INTEGER NOT NULL,
  ai_json TEXT,
  final_json TEXT,
  ai_model TEXT,
  ai_error_code TEXT,
  submitted_by TEXT NOT NULL DEFAULT 'teacher',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE image_files (
  id TEXT PRIMARY KEY,
  client_request_id TEXT NOT NULL UNIQUE,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  drive_file_id TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE login_attempts (
  ip_hash TEXT NOT NULL,
  minute INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(ip_hash,minute)
);
CREATE TABLE quota_cooldown (
  project_id TEXT NOT NULL,
  model TEXT NOT NULL,
  retry_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY(project_id, model)
);
CREATE TABLE audits (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE backup_runs (
  id TEXT PRIMARY KEY,
  drive_file_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE app_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE gemini_key_vault (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  project_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  nonce TEXT NOT NULL,
  position INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE pc_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE pc_entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE pc_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE pc_sessions(token TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE pc_files(path TEXT PRIMARY KEY,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL);
CREATE TABLE pc_credentials(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,ciphertext TEXT NOT NULL);
CREATE TABLE pc_locks(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE pc_guard(id INTEGER PRIMARY KEY CHECK(id=1));
CREATE TABLE pc_login_attempts(ip_hash TEXT NOT NULL,minute INTEGER NOT NULL,attempts INTEGER NOT NULL,PRIMARY KEY(ip_hash,minute));
CREATE TABLE pc_auth_challenges(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
CREATE TABLE pc_uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE ht_accounts(id TEXT PRIMARY KEY, google_sub TEXT UNIQUE NOT NULL, email TEXT NOT NULL, alias TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','locked')), created_at TEXT NOT NULL);
CREATE TABLE ht_workspaces(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('personal','group')), created_at TEXT NOT NULL);
CREATE TABLE ht_members(workspace_id TEXT NOT NULL, account_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','member')), PRIMARY KEY(workspace_id,account_id));
CREATE TABLE ht_invites(workspace_id TEXT NOT NULL, account_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(workspace_id,account_id));
CREATE TABLE ht_sessions(token TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at REAL NOT NULL);
CREATE TABLE ht_oauth(state TEXT PRIMARY KEY, verifier TEXT NOT NULL, expires_at REAL NOT NULL);
CREATE TABLE ht_schedule(id INTEGER PRIMARY KEY CHECK(id=1), last_workspace TEXT NOT NULL);
CREATE TABLE ht_audit(id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE ht_maintenance(workspace_id TEXT NOT NULL, job TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY(workspace_id,job));
CREATE TABLE ht_group_config(workspace_id TEXT PRIMARY KEY,group_type TEXT NOT NULL CHECK(group_type IN ('class','subject')),class_name TEXT NOT NULL DEFAULT '',subject TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE TABLE ht_teaching_scopes(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,subject TEXT NOT NULL,class_name TEXT NOT NULL DEFAULT '',grade TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,CHECK((class_name!='' AND grade='') OR (class_name='' AND grade!='')));
CREATE TABLE ht_scope_members(scope_id TEXT NOT NULL,account_id TEXT NOT NULL,PRIMARY KEY(scope_id,account_id));
CREATE TABLE ht_group_invitations(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,email TEXT NOT NULL,scope_ids TEXT NOT NULL,created_at TEXT NOT NULL,expires_at REAL NOT NULL,UNIQUE(workspace_id,email));
CREATE TABLE ht_registration_policy (
 id INTEGER PRIMARY KEY CHECK (id=1),
 teacher_approval_required INTEGER NOT NULL CHECK (teacher_approval_required IN (0,1))
);
CREATE TABLE ht_profiles (
 account_id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('teacher','student')),
 username TEXT UNIQUE, login_email TEXT UNIQUE, password_salt TEXT, password_hash TEXT,
 email_verified INTEGER NOT NULL DEFAULT 0, profile_json TEXT
);
CREATE TABLE ht_login_sessions (
 token TEXT PRIMARY KEY, principal TEXT, data TEXT, expires_at REAL NOT NULL,
 generation INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ht_login_limits (
 bucket TEXT NOT NULL, window INTEGER NOT NULL, attempts INTEGER NOT NULL,
 PRIMARY KEY(bucket,window)
);
CREATE TABLE ht_school_classes (
 id TEXT PRIMARY KEY, school TEXT NOT NULL, locality TEXT NOT NULL,
 class_name TEXT NOT NULL, school_year TEXT NOT NULL,
 UNIQUE(school,locality,class_name,school_year)
);
CREATE TABLE ht_student_links (
 account_id TEXT NOT NULL, workspace_id TEXT NOT NULL, student_id TEXT NOT NULL,
 PRIMARY KEY(account_id,workspace_id), UNIQUE(workspace_id,student_id)
);
CREATE TABLE ht_student_invites (
 digest TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, class_id TEXT NOT NULL,
 student_id TEXT, created_by TEXT NOT NULL, expires_at REAL NOT NULL,
 consumed_by TEXT, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ht_legacy_admin (account_id TEXT PRIMARY KEY);
CREATE TABLE ht_google_links (google_sub TEXT PRIMARY KEY, account_id TEXT UNIQUE NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_sessions(token TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_files(path TEXT PRIMARY KEY,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_credentials(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,ciphertext TEXT NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_locks(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_guard(id INTEGER PRIMARY KEY CHECK(id=1));
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_login_attempts(ip_hash TEXT NOT NULL,minute INTEGER NOT NULL,attempts INTEGER NOT NULL,PRIMARY KEY(ip_hash,minute));
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_auth_challenges(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_pc_uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_students(id TEXT PRIMARY KEY);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_submissions(id TEXT PRIMARY KEY);
CREATE TABLE w_c0847cc5ccc74980a14f14f268a4cb4c_gemini_key_vault(id TEXT PRIMARY KEY,position INTEGER);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_sessions(token TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_files(path TEXT PRIMARY KEY,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_credentials(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,ciphertext TEXT NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_locks(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_guard(id INTEGER PRIMARY KEY CHECK(id=1));
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_login_attempts(ip_hash TEXT NOT NULL,minute INTEGER NOT NULL,attempts INTEGER NOT NULL,PRIMARY KEY(ip_hash,minute));
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_auth_challenges(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_pc_uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_students(id TEXT PRIMARY KEY);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_submissions(id TEXT PRIMARY KEY);
CREATE TABLE w_b6a95cfc64e64601a630a7ff218e554b_gemini_key_vault(id TEXT PRIMARY KEY,position INTEGER);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_sessions(token TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_files(path TEXT PRIMARY KEY,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_credentials(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,ciphertext TEXT NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_locks(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_guard(id INTEGER PRIMARY KEY CHECK(id=1));
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_login_attempts(ip_hash TEXT NOT NULL,minute INTEGER NOT NULL,attempts INTEGER NOT NULL,PRIMARY KEY(ip_hash,minute));
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_auth_challenges(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_pc_uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,expires_at REAL NOT NULL);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_students(id TEXT PRIMARY KEY);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_submissions(id TEXT PRIMARY KEY);
CREATE TABLE w_ddb6673b23e940bb9cf66006345a63a3_gemini_key_vault(id TEXT PRIMARY KEY,position INTEGER);
CREATE TABLE ht_push_tokens (
  token TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  updated_at TEXT NOT NULL
);
DELETE FROM sqlite_sequence;
CREATE INDEX idx_students_class ON students(class_name,alias);
CREATE INDEX idx_submissions_student ON submissions(student_id,created_at);
CREATE INDEX idx_submissions_status ON submissions(status,created_at);
CREATE INDEX idx_images_submission ON image_files(submission_id);
CREATE INDEX idx_gemini_key_position ON gemini_key_vault(position);
CREATE INDEX idx_pc_events_subject ON pc_events(subject,kind);
CREATE INDEX idx_pc_auth_challenges_expiry ON pc_auth_challenges(expires_at);
CREATE INDEX idx_pc_uploads_expiry ON pc_uploads(expires_at);
CREATE INDEX ht_sessions_expiry ON ht_sessions(expires_at);
CREATE UNIQUE INDEX ht_scope_unique ON ht_teaching_scopes(workspace_id,subject,class_name,grade);
CREATE INDEX ht_group_invitation_email ON ht_group_invitations(email,expires_at);
CREATE INDEX ht_login_expiry ON ht_login_sessions(expires_at);
CREATE INDEX idx_ht_push_tokens_target
  ON ht_push_tokens(workspace_id, role, user_id);
CREATE INDEX idx_ht_push_tokens_role
  ON ht_push_tokens(workspace_id, role);
