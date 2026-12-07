import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, closeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertTransition, newId, type ExecutionEvent, type ReasonCode, type TaskRecord, type TaskState } from './core.ts';
import type { HarnessConfig } from './config.ts';
import type { ArtifactRef, Mode, RouteSelection, RoutingDecision } from './router.ts';
import type { ReviewReport } from './mode2.ts';
import type { ApiRun } from './shared-api.ts';

const now = () => new Date().toISOString();
const json = (value: unknown) => JSON.stringify(value);

export class Store {
  readonly db: DatabaseSync;
  readonly config: HarnessConfig;
  private lockFd: number;
  private lockPath: string;

  constructor(config: HarnessConfig) {
    this.config = config;
    mkdirSync(config.dataDir, { recursive: true });
    this.lockPath = join(config.dataDir, 'supervisor.lock');
    this.lockFd = this.acquireLock();
    let database: DatabaseSync | undefined;
    try {
      database = new DatabaseSync(join(config.dataDir, 'state.sqlite'));
      this.db = database;
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
      this.migrate();
      this.recoverInterruptedTasks();
    } catch (error) { try { database?.close(); } catch {} this.releaseLock(); throw error; }
  }

  private acquireLock(): number {
    try { const fd = openSync(this.lockPath, 'wx'); writeFileSync(fd, String(process.pid)); return fd; }
    catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(this.lockPath, 'utf8'));
      if (Number.isInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); throw new Error(`supervisor already running (pid ${pid})`); }
        catch (e: any) { if (e.code !== 'ESRCH') throw e; }
      }
      unlinkSync(this.lockPath);
      const fd = openSync(this.lockPath, 'wx'); writeFileSync(fd, String(process.pid)); return fd;
    }
  }
  private releaseLock() { if (this.lockFd !== undefined) { closeSync(this.lockFd); unlinkSync(this.lockPath); } }
  close() { this.db.close(); this.releaseLock(); }

  private migrate() {
    const version = (this.db.prepare('PRAGMA user_version').get() as any).user_version as number;
    if (version > 22) throw new Error(`unsupported database schema version ${version}`);
    if (version === 0) this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, repo_path TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), original_request TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), parent_id TEXT REFERENCES tasks(id), state TEXT NOT NULL, phase TEXT NOT NULL, reason_code TEXT, attempt INTEGER NOT NULL DEFAULT 0, workspace_path TEXT, candidate_commit TEXT, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dependencies (task_id TEXT NOT NULL REFERENCES tasks(id), depends_on_id TEXT NOT NULL REFERENCES tasks(id), PRIMARY KEY(task_id, depends_on_id), CHECK(task_id != depends_on_id));
      CREATE TABLE IF NOT EXISTS invocations (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), role TEXT NOT NULL, backend TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT);
      CREATE TABLE IF NOT EXISTS checkpoints (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), candidate_commit TEXT, phase TEXT NOT NULL, created_at TEXT NOT NULL, metadata_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS artifact_versions (artifact_id TEXT NOT NULL REFERENCES artifacts(id), version INTEGER NOT NULL, content_hash TEXT NOT NULL, content_path TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(artifact_id, version));
      CREATE TABLE IF NOT EXISTS context_requests (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), query TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS acceptance_criteria (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), description TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS review_findings (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), status TEXT NOT NULL, evidence_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS test_evidence (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), candidate_commit TEXT, outcome TEXT NOT NULL, evidence_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS energy_events (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), delta REAL NOT NULL, policy_version TEXT NOT NULL, evidence_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS resource_samples (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), at TEXT NOT NULL, sample_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS human_requests (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), status TEXT NOT NULL, question TEXT NOT NULL, answer TEXT);
      CREATE TABLE IF NOT EXISTS events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, at TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id), run_id TEXT REFERENCES runs(id), task_id TEXT REFERENCES tasks(id), type TEXT NOT NULL, source TEXT NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations (project_id TEXT NOT NULL REFERENCES projects(id), request_key TEXT NOT NULL, operation TEXT NOT NULL, result_id TEXT NOT NULL, PRIMARY KEY(project_id, request_key));
      CREATE TABLE IF NOT EXISTS loop_counters (task_id TEXT NOT NULL REFERENCES tasks(id), loop_kind TEXT NOT NULL, retry_count INTEGER NOT NULL DEFAULT 0, no_progress_count INTEGER NOT NULL DEFAULT 0, reason_code TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(task_id, loop_kind));
      PRAGMA user_version = 1;
    `);
    if (version < 2) this.db.exec(`
      CREATE TABLE IF NOT EXISTS routing_decisions (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id), decision_json TEXT NOT NULL, selected_mode INTEGER NOT NULL CHECK(selected_mode BETWEEN 1 AND 4),
        source TEXT NOT NULL, policy_json TEXT NOT NULL, owner_override INTEGER, rationale TEXT NOT NULL,
        frozen INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      PRAGMA user_version = 2;
    `);
    if (version < 3) {
      const columns = this.db.prepare('PRAGMA table_info(loop_counters)').all() as Array<{ name: string }>;
      if (!columns.some(column => column.name === 'continuation_count'))
        this.db.exec('ALTER TABLE loop_counters ADD COLUMN continuation_count INTEGER NOT NULL DEFAULT 0');
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS review_rounds (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), round INTEGER NOT NULL,
        candidate_commit TEXT NOT NULL, reviewer_invocation_id TEXT NOT NULL REFERENCES invocations(id),
        reported_approved INTEGER NOT NULL, effective_approved INTEGER NOT NULL,
        signature TEXT NOT NULL, report_json TEXT NOT NULL, created_at TEXT NOT NULL,
        UNIQUE(task_id, round)
      );
      PRAGMA user_version = 3;
    `);
    }
    if (version < 4) this.db.exec(`
      CREATE TABLE IF NOT EXISTS mode3_plans (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id), baseline_commit TEXT NOT NULL,
        plan_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mode3_checkpoints (
        task_id TEXT NOT NULL REFERENCES tasks(id), ordinal INTEGER NOT NULL,
        candidate_commit TEXT NOT NULL, review_invocation_id TEXT NOT NULL REFERENCES invocations(id),
        approved INTEGER NOT NULL, checks_json TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(task_id, ordinal, candidate_commit)
      );
      CREATE TABLE IF NOT EXISTS mode3_energy_policies (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id), policy_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mode3_defects (
        id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id), severity TEXT NOT NULL,
        reward REAL NOT NULL, status TEXT NOT NULL, discovery_commit TEXT NOT NULL,
        last_candidate_commit TEXT NOT NULL, evidence_json TEXT NOT NULL,
        PRIMARY KEY(task_id, id)
      );
      CREATE TABLE IF NOT EXISTS mode3_tests (
        task_id TEXT NOT NULL REFERENCES tasks(id), test_id TEXT NOT NULL, kind TEXT NOT NULL,
        objective_id TEXT NOT NULL, novelty_category TEXT NOT NULL, target_scope TEXT NOT NULL,
        source_hash TEXT NOT NULL, source_path TEXT NOT NULL, regression_defect_id TEXT,
        PRIMARY KEY(task_id, test_id)
      );
      CREATE TABLE IF NOT EXISTS mode3_test_runs (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), test_id TEXT NOT NULL,
        candidate_commit TEXT NOT NULL, outcome TEXT NOT NULL, evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mode3_coverage (
        task_id TEXT NOT NULL REFERENCES tasks(id), objective_id TEXT NOT NULL,
        test_id TEXT NOT NULL, candidate_commit TEXT NOT NULL, credited_at TEXT NOT NULL,
        PRIMARY KEY(task_id, objective_id)
      );
      PRAGMA user_version = 4;
    `);
    if (version < 5) this.db.exec(`
      CREATE TABLE IF NOT EXISTS mode3_invalid_tests (
        task_id TEXT NOT NULL REFERENCES tasks(id), test_id TEXT NOT NULL,
        reviewer_invocation_id TEXT NOT NULL REFERENCES invocations(id), reason TEXT NOT NULL,
        created_at TEXT NOT NULL, PRIMARY KEY(task_id, test_id)
      );
      PRAGMA user_version = 5;
    `);
    if (version < 6) this.db.exec(`
      CREATE TABLE IF NOT EXISTS mode4_graphs (
        run_id TEXT PRIMARY KEY REFERENCES runs(id), revision INTEGER NOT NULL,
        depth INTEGER NOT NULL, base_commit TEXT NOT NULL, status TEXT NOT NULL,
        plan_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mode4_nodes (
        parent_run_id TEXT NOT NULL REFERENCES mode4_graphs(run_id), node_key TEXT NOT NULL,
        request TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, required INTEGER NOT NULL,
        dependencies_json TEXT NOT NULL, state TEXT NOT NULL, selected_mode INTEGER,
        decision_json TEXT, child_run_id TEXT REFERENCES runs(id), candidate_commit TEXT,
        sweep_for TEXT, provisional INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(parent_run_id, node_key)
      );
      CREATE TABLE IF NOT EXISTS mode4_graph_revisions (
        run_id TEXT NOT NULL REFERENCES mode4_graphs(run_id), revision INTEGER NOT NULL,
        plan_json TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(run_id, revision)
      );
      PRAGMA user_version = 6;
    `);
    if (version < 7) this.db.exec(`
      CREATE TABLE IF NOT EXISTS artifact_metadata (
        artifact_id TEXT NOT NULL, version INTEGER NOT NULL, origin_kind TEXT NOT NULL,
        origin_source TEXT NOT NULL, origin_task_id TEXT, tags_json TEXT NOT NULL,
        dependencies_json TEXT NOT NULL, baseline_commit TEXT, visibility TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0, last_access_at TEXT, created_at TEXT NOT NULL,
        PRIMARY KEY(artifact_id,version), FOREIGN KEY(artifact_id,version) REFERENCES artifact_versions(artifact_id,version)
      );
      CREATE TABLE IF NOT EXISTS artifact_pins (
        task_id TEXT NOT NULL REFERENCES tasks(id), role TEXT NOT NULL,
        artifact_id TEXT NOT NULL, version INTEGER NOT NULL, query_id TEXT,
        pinned_at TEXT NOT NULL, PRIMARY KEY(task_id,role,artifact_id,version),
        FOREIGN KEY(artifact_id,version) REFERENCES artifact_versions(artifact_id,version)
      );
      CREATE TABLE IF NOT EXISTS artifact_queries (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), role TEXT NOT NULL,
        query TEXT NOT NULL, policy_json TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS context_results (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), request_hash TEXT NOT NULL,
        query TEXT NOT NULL, scope_json TEXT NOT NULL, status TEXT NOT NULL,
        result_json TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(task_id,request_hash)
      );
      CREATE TABLE IF NOT EXISTS human_answers (
        request_id TEXT PRIMARY KEY REFERENCES human_requests(id), answer TEXT NOT NULL,
        answered_at TEXT NOT NULL
      );
      PRAGMA user_version = 7;
    `);
    if (version < 8) this.db.exec(`
      CREATE TABLE IF NOT EXISTS artifact_trails (
        project_id TEXT NOT NULL REFERENCES projects(id), from_id TEXT NOT NULL, from_version INTEGER NOT NULL,
        to_id TEXT NOT NULL, to_version INTEGER NOT NULL, weight REAL NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(project_id,from_id,from_version,to_id,to_version)
      );
      CREATE TABLE IF NOT EXISTS artifact_trail_events (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), task_id TEXT NOT NULL REFERENCES tasks(id),
        from_id TEXT NOT NULL, from_version INTEGER NOT NULL, to_id TEXT NOT NULL, to_version INTEGER NOT NULL,
        delta REAL NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS artifact_feedback (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), task_id TEXT NOT NULL REFERENCES tasks(id),
        role TEXT NOT NULL, query_terms_json TEXT NOT NULL, artifact_id TEXT NOT NULL, version INTEGER NOT NULL,
        rating INTEGER NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS artifact_feedback_once ON artifact_feedback
        (task_id,role,query_terms_json,artifact_id,version);
      CREATE UNIQUE INDEX IF NOT EXISTS artifact_trail_once ON artifact_trail_events
        (task_id,from_id,from_version,to_id,to_version);
      PRAGMA user_version = 8;
    `);
    if (version < 9) this.db.exec(`
      CREATE TABLE IF NOT EXISTS experience_entries (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id), project_id TEXT NOT NULL REFERENCES projects(id),
        namespace TEXT NOT NULL, terms_json TEXT NOT NULL, mode INTEGER, outcome TEXT NOT NULL,
        reason_code TEXT, candidate_commit TEXT, feature_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS experience_scope ON experience_entries(project_id,namespace,created_at);
      CREATE TABLE IF NOT EXISTS playbook_entries (
        id TEXT NOT NULL, version INTEGER NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
        namespace TEXT NOT NULL, source_task_id TEXT NOT NULL REFERENCES tasks(id), title TEXT NOT NULL,
        applicability TEXT NOT NULL, invariant TEXT NOT NULL, strategy TEXT NOT NULL,
        prerequisites TEXT NOT NULL, tags_json TEXT NOT NULL, evidence_json TEXT NOT NULL,
        status TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
        PRIMARY KEY(id,version)
      );
      CREATE INDEX IF NOT EXISTS playbook_scope ON playbook_entries(project_id,namespace,status);
      PRAGMA user_version = 9;
    `);
    if (version < 10) this.db.exec(`
      CREATE TABLE IF NOT EXISTS maintenance_batches (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), namespace TEXT NOT NULL,
        input_json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS maintenance_actions (
        id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES maintenance_batches(id),
        resource_kind TEXT NOT NULL, resource_id TEXT NOT NULL, expected_version INTEGER NOT NULL,
        action TEXT NOT NULL, status TEXT NOT NULL, result_version INTEGER, evidence_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS experience_summaries (
        id TEXT NOT NULL, version INTEGER NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
        namespace TEXT NOT NULL, summary TEXT NOT NULL, source_ids_json TEXT NOT NULL,
        status TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(id,version)
      );
      PRAGMA user_version = 10;
    `);
    if (version < 11) {
      const columns = new Set((this.db.prepare('PRAGMA table_info(human_requests)').all() as Array<{ name: string }>)
        .map(column => column.name));
      if (!columns.has('resume_state')) this.db.exec('ALTER TABLE human_requests ADD COLUMN resume_state TEXT');
      if (!columns.has('options_json')) this.db.exec('ALTER TABLE human_requests ADD COLUMN options_json TEXT');
      if (!columns.has('recommendation')) this.db.exec('ALTER TABLE human_requests ADD COLUMN recommendation TEXT');
      this.db.exec('PRAGMA user_version = 11');
    }
    if (version < 12) this.db.exec(`
      CREATE TABLE IF NOT EXISTS thread_handoffs (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), role TEXT NOT NULL,
        from_session_id TEXT, to_session_id TEXT, snapshot_json TEXT NOT NULL,
        status TEXT NOT NULL, trigger TEXT NOT NULL, created_at TEXT NOT NULL, activated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS handoff_task_role ON thread_handoffs(task_id,role,created_at);
      PRAGMA user_version = 12;
    `);
    if (version < 13) this.db.exec(`
      CREATE TABLE IF NOT EXISTS maintenance_schedules (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), namespace TEXT NOT NULL,
        interval_ms INTEGER NOT NULL, max_batch INTEGER NOT NULL, next_at TEXT NOT NULL,
        enabled INTEGER NOT NULL, last_batch_id TEXT REFERENCES maintenance_batches(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS maintenance_schedule_scope ON maintenance_schedules(project_id,namespace);
      PRAGMA user_version = 13;
    `);
    if (version < 14) {
      const columns = new Set((this.db.prepare('PRAGMA table_info(maintenance_schedules)').all() as Array<{ name: string }>)
        .map(column => column.name));
      if (!columns.has('last_input_hash')) this.db.exec('ALTER TABLE maintenance_schedules ADD COLUMN last_input_hash TEXT');
      this.db.exec('PRAGMA user_version = 14;');
    }
    if (version < 15) this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
        role TEXT NOT NULL, content TEXT NOT NULL, run_id TEXT REFERENCES runs(id), created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS conversation_project ON conversations(project_id,updated_at);
      CREATE INDEX IF NOT EXISTS conversation_message_order ON conversation_messages(conversation_id,created_at);
      PRAGMA user_version = 15;
    `);
    if (version < 16) this.db.exec(`
      CREATE TABLE IF NOT EXISTS scope_amendments (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
        content TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scope_amendment_run ON scope_amendments(run_id,created_at);
      PRAGMA user_version = 16;
    `);
    if (version < 17) this.db.exec(`
      CREATE TABLE IF NOT EXISTS run_origins (
        run_id TEXT PRIMARY KEY REFERENCES runs(id),
        amendment_id TEXT NOT NULL REFERENCES scope_amendments(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS run_origin_amendment ON run_origins(amendment_id);
      PRAGMA user_version = 17;
    `);
    if (version < 18) this.db.exec(`
      CREATE TABLE IF NOT EXISTS navigation_folders (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('projects','conversations')),
        project_id TEXT REFERENCES projects(id), parent_id TEXT REFERENCES navigation_folders(id),
        name TEXT NOT NULL, created_at TEXT NOT NULL,
        CHECK ((kind='projects' AND project_id IS NULL) OR
               (kind='conversations' AND project_id IS NOT NULL))
      );
      CREATE TABLE IF NOT EXISTS project_organization (
        project_id TEXT PRIMARY KEY REFERENCES projects(id), folder_id TEXT REFERENCES navigation_folders(id),
        display_name TEXT, instructions TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS conversation_organization (
        conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),
        folder_id TEXT REFERENCES navigation_folders(id)
      );
      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
        name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
        content_hash TEXT NOT NULL, content_path TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_launch_options (
        run_id TEXT PRIMARY KEY REFERENCES runs(id), options_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS discussion_launch_options (
        message_id TEXT PRIMARY KEY REFERENCES conversation_messages(id), options_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS navigation_folders_scope ON navigation_folders(kind,project_id,parent_id);
      CREATE INDEX IF NOT EXISTS attachments_project ON attachments(project_id,created_at);
      PRAGMA user_version = 18;
    `);
    if (version < 19) this.db.exec(`
      CREATE TABLE IF NOT EXISTS composite_roots (
        project_id TEXT NOT NULL REFERENCES projects(id),
        source_project_id TEXT NOT NULL REFERENCES projects(id),
        folder_name TEXT NOT NULL, source_commit TEXT NOT NULL,
        PRIMARY KEY(project_id,source_project_id), UNIQUE(project_id,folder_name)
      );
      PRAGMA user_version = 19;
    `);
    if (version < 20) this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_threads (
        conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),
        thread_id TEXT NOT NULL
      );
      INSERT OR IGNORE INTO conversation_threads(conversation_id,thread_id)
      SELECT m.conversation_id,i.session_id FROM conversation_messages m
      JOIN tasks t ON t.run_id=m.run_id AND t.phase='conversation'
      JOIN invocations i ON i.task_id=t.id AND i.role='communicative'
      WHERE m.role='user' AND i.status='completed' AND i.session_id IS NOT NULL
        AND i.id=(SELECT latest.id FROM invocations latest
          JOIN tasks latest_task ON latest_task.id=latest.task_id
          JOIN conversation_messages latest_message ON latest_message.run_id=latest_task.run_id
          WHERE latest_message.conversation_id=m.conversation_id AND latest_message.role='user'
            AND latest.role='communicative' AND latest.status='completed' AND latest.session_id IS NOT NULL
          ORDER BY latest_message.rowid DESC LIMIT 1);
      PRAGMA user_version = 20;
    `);
    if (version < 21) this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_plans (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
        conversation_id TEXT REFERENCES conversations(id), request TEXT NOT NULL,
        source_amendment_id TEXT, thread_id TEXT NOT NULL, proposal_json TEXT NOT NULL,
        options_json TEXT NOT NULL, revision INTEGER NOT NULL, run_key TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS task_plans_conversation ON task_plans(conversation_id,updated_at);
      PRAGMA user_version = 21;
    `);
    if (version < 22) this.db.exec(`
      CREATE TABLE IF NOT EXISTS project_runtime_defaults (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        settings_json TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      PRAGMA user_version = 22;
    `);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  registerProject(repoPath: string): string {
    const path = realpathSync(resolve(repoPath));
    if (!statSync(path).isDirectory()) throw new Error('project path must be a directory');
    const existing = this.db.prepare('SELECT id FROM projects WHERE repo_path = ?').get(path) as any;
    if (existing) return existing.id;
    let root: string | null = null;
    try { root = execFileSync('git', ['-C', path, 'rev-parse', '--show-toplevel'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { /* A plain directory receives a local, separate Git history below. */ }
    if (root && root !== path) throw new Error('project path must be a Git repository top level');
    const id = newId();
    if (!root) {
      const withinData = relative(path, realpathSync(this.config.dataDir));
      if (withinData === '' || (withinData !== '..' && !withinData.startsWith(`..${sep}`) && !isAbsolute(withinData)))
        throw new Error('cannot register a folder containing supervisor data');
      const gitDir = join(this.config.dataDir, 'plain-folder-git', id);
      try {
        mkdirSync(join(this.config.dataDir, 'plain-folder-git'), { recursive: true });
        execFileSync('git', ['init', '-q', `--separate-git-dir=${gitDir}`, path], { stdio: 'pipe' });
        execFileSync('git', ['-C', path, 'add', '-A'], { stdio: 'pipe' });
        execFileSync('git', ['-C', path, '-c', 'user.name=Personal Harness',
          '-c', 'user.email=personal-harness@local.invalid', 'commit', '--allow-empty', '-qm',
          'Initial local folder snapshot'], { stdio: 'pipe' });
      } catch (error) {
        rmSync(join(path, '.git'), { force: true });
        rmSync(gitDir, { recursive: true, force: true });
        throw new Error(`could not initialize local folder history: ${String(error)}`);
      }
    }
    this.db.prepare('INSERT INTO projects VALUES (?, ?, ?)').run(id, path, now());
    return id;
  }

  projectPath(projectId: string): string {
    const row = this.db.prepare('SELECT repo_path FROM projects WHERE id = ?').get(projectId) as any;
    if (!row) throw new Error(`unknown project ${projectId}`);
    return row.repo_path;
  }

  createRun(projectId: string, originalRequest: string, requestKey: string, phase = 'infrastructure_probe'): { runId: string; taskId: string; reused: boolean } {
    if (!originalRequest.trim() || !requestKey.trim()) throw new Error('request and idempotency key are required');
    return this.transaction(() => {
      const old = this.db.prepare('SELECT result_id FROM operations WHERE project_id = ? AND request_key = ?').get(projectId, requestKey) as any;
      if (old) {
        const prior = this.db.prepare('SELECT original_request FROM runs WHERE id = ?').get(old.result_id) as any;
        const priorTask = this.db.prepare('SELECT phase FROM tasks WHERE run_id = ?').get(old.result_id) as any;
        if (prior.original_request !== originalRequest || priorTask.phase !== phase) throw new Error('idempotency key reused with different request or workflow');
        const task = this.db.prepare('SELECT id FROM tasks WHERE run_id = ?').get(old.result_id) as any;
        return { runId: old.result_id, taskId: task.id, reused: true };
      }
      const runId = newId(), taskId = newId(), at = now();
      this.db.prepare('INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?)').run(runId, projectId, originalRequest, 'ACTIVE', at, at);
      this.db.prepare('INSERT INTO tasks (id, run_id, state, phase, updated_at) VALUES (?, ?, ?, ?, ?)').run(taskId, runId, 'CREATED', phase, at);
      this.db.prepare('INSERT INTO operations VALUES (?, ?, ?, ?)').run(projectId, requestKey, 'create_run', runId);
      this.appendEvent(projectId, runId, taskId, 'run.created', 'engine', { requestKey });
      return { runId, taskId, reused: false };
    });
  }

  task(taskId: string): TaskRecord {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as any;
    if (!row) throw new Error(`unknown task ${taskId}`);
    const routing = this.db.prepare('SELECT selected_mode, frozen FROM routing_decisions WHERE task_id = ?').get(taskId) as any;
    return { id: row.id, runId: row.run_id, parentId: row.parent_id, state: row.state, phase: row.phase, reasonCode: row.reason_code,
      attempt: row.attempt, workspacePath: row.workspace_path, candidateCommit: row.candidate_commit, updatedAt: row.updated_at,
      selectedMode: routing?.selected_mode ?? null, routingFrozen: !!routing?.frozen };
  }

  run(runId: string) {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
    if (!row) throw new Error(`unknown run ${runId}`);
    const tasks = this.db.prepare('SELECT id FROM tasks WHERE run_id = ? ORDER BY rowid').all(runId) as any[];
    return { id: row.id as string, projectId: row.project_id as string, originalRequest: row.original_request as string,
      state: row.state as string, createdAt: row.created_at as string, tasks: tasks.map(t => this.task(t.id)) } satisfies ApiRun;
  }

  transition(taskId: string, expected: TaskState, next: TaskState, reasonCode: ReasonCode | null = null) {
    assertTransition(expected, next);
    return this.transaction(() => {
      const task = this.task(taskId);
      if (task.state !== expected) throw new Error(`state conflict: expected ${expected}, found ${task.state}`);
      if (next === 'RUNNING' && (task.phase === 'mode1' || task.phase === 'mode2' || task.phase === 'mode3' || task.phase === 'mode4')) {
        const expectedMode = task.phase === 'mode1' ? 1 : task.phase === 'mode2' ? 2 : task.phase === 'mode3' ? 3 : 4;
        if (task.selectedMode !== expectedMode) throw new Error(`${task.phase} execution requires its selected route`);
        this.db.prepare('UPDATE routing_decisions SET frozen = 1, updated_at = ? WHERE task_id = ?').run(now(), taskId);
      }
      if (next === 'SATISFIED' && task.phase === 'mode2') {
        if (!task.candidateCommit) throw new Error('Mode 2 candidate commit missing');
        const approved = this.db.prepare(`SELECT 1 FROM review_rounds WHERE task_id=? AND candidate_commit=?
          AND effective_approved=1 ORDER BY round DESC LIMIT 1`).get(taskId, task.candidateCommit);
        const worker = this.db.prepare(`SELECT 1 FROM test_evidence WHERE task_id=? AND candidate_commit=?
          AND outcome='worker_checked' LIMIT 1`).get(taskId, task.candidateCommit);
        const open = this.db.prepare("SELECT COUNT(*) AS n FROM review_findings WHERE task_id=? AND status='open'").get(taskId) as any;
        if (!approved || !worker || open.n !== 0) throw new Error('Mode 2 acceptance requires current worker checks, independent approval and no open findings');
      }
      if (next === 'SATISFIED' && task.phase === 'mode3') {
        if (!task.candidateCommit) throw new Error('Mode 3 final candidate missing');
        const plan = this.db.prepare('SELECT plan_json FROM mode3_plans WHERE task_id=?').get(taskId) as any;
        if (!plan) throw new Error('Mode 3 plan missing');
        const isolation = this.db.prepare("SELECT 1 FROM checkpoints WHERE task_id=? AND phase='mode3_baseline_sealed'").get(taskId);
        const checkpoints = JSON.parse(plan.plan_json).checkpoints as Array<{ ordinal: number }>;
        for (const checkpoint of checkpoints) {
          const approved = this.db.prepare(`SELECT 1 FROM mode3_checkpoints WHERE task_id=? AND ordinal=?
            AND candidate_commit=? AND approved=1
            ORDER BY created_at DESC LIMIT 1`).get(taskId, checkpoint.ordinal, task.candidateCommit);
          if (!approved) throw new Error('Mode 3 checkpoint review missing');
        }
        const finalReview = this.db.prepare(`SELECT 1 FROM mode3_checkpoints WHERE task_id=? AND candidate_commit=?
          AND ordinal=? AND approved=1`).get(taskId, task.candidateCommit, checkpoints.at(-1)!.ordinal);
        const open = this.db.prepare("SELECT COUNT(*) AS n FROM mode3_defects WHERE task_id=? AND status='open'").get(taskId) as any;
        const latest = this.db.prepare(`SELECT t.kind, r.outcome FROM mode3_test_runs r JOIN mode3_tests t
          ON t.task_id=r.task_id AND t.test_id=r.test_id WHERE r.task_id=? AND r.candidate_commit=?
          AND NOT EXISTS (SELECT 1 FROM mode3_invalid_tests i WHERE i.task_id=r.task_id AND i.test_id=r.test_id)`)
          .all(taskId, task.candidateCommit) as any[];
        const openReview = this.db.prepare("SELECT COUNT(*) AS n FROM review_findings WHERE task_id=? AND status='open'").get(taskId) as any;
        const policyRow = this.db.prepare('SELECT policy_json FROM mode3_energy_policies WHERE task_id=?').get(taskId) as any;
        const energy = this.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events WHERE task_id=?').get(taskId) as any;
        const exhausted = this.db.prepare(`SELECT metadata_json FROM checkpoints
          WHERE task_id=? AND phase='mode3_search_exhausted' ORDER BY rowid DESC LIMIT 1`).get(taskId) as
          { metadata_json: string } | undefined;
        const exhaustedCommit = exhausted ? JSON.parse(exhausted.metadata_json).commit : null;
        const standardEvidence = !!policyRow && energy.n < JSON.parse(policyRow.policy_json).exhaustedBelow &&
          latest.some(r => r.kind === 'unit' && r.outcome === 'pass') &&
          latest.some(r => r.kind === 'system' && r.outcome === 'pass');
        const exhaustedEvidence = exhaustedCommit === task.candidateCommit && latest.some(r => r.outcome === 'pass');
        if (!isolation || !finalReview || open.n || openReview.n || !policyRow ||
          (!standardEvidence && !exhaustedEvidence) ||
          latest.some(r => r.outcome === 'fail' || r.outcome === 'error'))
          throw new Error('Mode 3 acceptance gates not satisfied');
      }
      if (next === 'SATISFIED' && task.phase === 'mode4') {
        const graph = this.db.prepare('SELECT status FROM mode4_graphs WHERE run_id=?').get(task.runId) as any;
        const nodes = this.db.prepare('SELECT kind, required, state, provisional FROM mode4_nodes WHERE parent_run_id=?').all(task.runId) as any[];
        if (!graph || graph.status !== 'verified' || !nodes.length ||
          nodes.some(n => n.required && (n.state !== 'SATISFIED' || n.provisional)) ||
          (nodes.filter(n => n.kind === 'work').length > 1 && !nodes.some(n => n.kind === 'integration' && n.state === 'SATISFIED')))
          throw new Error('Mode 4 acceptance requires verified graph, accepted required children and integration');
      }
      this.db.prepare('UPDATE tasks SET state = ?, reason_code = ?, updated_at = ? WHERE id = ?').run(next, reasonCode, now(), taskId);
      const run = this.db.prepare('SELECT project_id FROM runs WHERE id = ?').get(task.runId) as any;
      this.appendEvent(run.project_id, task.runId, taskId, 'task.transition', 'engine', { from: expected, to: next, reasonCode });
      if (next === 'SATISFIED' || next === 'FAILED' || next === 'CANCELLED' || next === 'INTERRUPTED')
        this.db.prepare('UPDATE runs SET state = ?, updated_at = ? WHERE id = ?').run(next, now(), task.runId);
      return this.task(taskId);
    });
  }

  appendEvent(projectId: string, runId: string | null, taskId: string | null, type: string,
    source: ExecutionEvent['source'], payload: Record<string, unknown>): number {
    const result = this.db.prepare('INSERT INTO events (id, at, project_id, run_id, task_id, type, source, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), now(), projectId, runId, taskId, type, source, json(payload));
    return Number(result.lastInsertRowid);
  }

  eventsAfter(projectId: string, after = 0, limit = 500): ExecutionEvent[] {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 5000)
      throw new Error('invalid event page');
    const rows = this.db.prepare('SELECT * FROM events WHERE project_id = ? AND sequence > ? ORDER BY sequence LIMIT ?')
      .all(projectId, after, limit) as any[];
    return rows.map(row => ({ sequence: row.sequence, id: row.id, at: row.at, projectId: row.project_id,
      runId: row.run_id, taskId: row.task_id, type: row.type, source: row.source, payload: JSON.parse(row.payload_json) }));
  }

  eventsBefore(projectId: string, before: number, limit = 500): ExecutionEvent[] {
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 5000)
      throw new Error('invalid event page');
    const rows = this.db.prepare(`SELECT * FROM events WHERE project_id = ? AND sequence < ?
      ORDER BY sequence DESC LIMIT ?`).all(projectId, before, limit) as any[];
    return rows.reverse().map(row => ({ sequence: row.sequence, id: row.id, at: row.at, projectId: row.project_id,
      runId: row.run_id, taskId: row.task_id, type: row.type, source: row.source, payload: JSON.parse(row.payload_json) }));
  }

  recordInvocation(taskId: string, role: string, backend: string, status: string): string {
    const id = newId();
    this.db.prepare('INSERT INTO invocations (id, task_id, role, backend, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, taskId, role, backend, status, now());
    return id;
  }
  finishInvocation(id: string, status: string) {
    this.db.prepare('UPDATE invocations SET status = ?, completed_at = ? WHERE id = ?').run(status, now(), id);
  }
  setInvocationSession(id: string, sessionId: string) {
    this.db.prepare('UPDATE invocations SET session_id = ? WHERE id = ?').run(sessionId, id);
  }
  recordResourceSample(runId: string, sample: Record<string, unknown>) {
    this.db.prepare('INSERT INTO resource_samples VALUES (?, ?, ?, ?)').run(newId(), runId, now(), json(sample));
  }
  requestUser(taskId: string, question: string,
    options: { choices: string[]; recommendation: string } = { choices: [], recommendation: '' }) {
    if (!question.trim() || !Array.isArray(options.choices) || options.choices.some(c => !c.trim()))
      throw new Error('invalid human request');
    const id = newId();
    const task = this.task(taskId);
    this.db.prepare(`INSERT INTO human_requests
      (id, task_id, status, question, resume_state, options_json, recommendation) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, taskId, 'pending', question, task.state, json(options.choices), options.recommendation);
    return id;
  }
  answerUser(requestId: string, answer: string) {
    if (!answer.trim()) throw new Error('answer cannot be empty');
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM human_requests WHERE id=?').get(requestId) as any;
      if (!row) throw new Error('unknown human request');
      if (row.status === 'answered') {
        if (row.answer !== answer) throw new Error('human request already answered differently');
        return row.task_id as string;
      }
      if (row.status !== 'pending') throw new Error('human request is closed');
      this.db.prepare("UPDATE human_requests SET status='answered',answer=? WHERE id=?").run(answer, requestId);
      this.db.prepare('INSERT INTO human_answers VALUES (?,?,?)').run(requestId, answer, now());
      const task = this.task(row.task_id), run = this.run(task.runId);
      this.appendEvent(run.projectId, run.id, task.id, 'human.answered', 'human', { requestId });
      return task.id;
    });
  }
  resumeReadyTask(taskId: string) {
    const row = this.db.prepare(`SELECT * FROM human_requests WHERE task_id=?
      ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    const task = this.task(taskId);
    if (!row || row.status !== 'answered' || task.state !== 'AWAITING_USER' || row.resume_state !== 'READY')
      throw new Error('task requires workflow-specific resume at a safe checkpoint');
    if (this.db.prepare("SELECT 1 FROM invocations WHERE task_id=? AND status='running'").get(taskId))
      throw new Error('active invocation prevents resume');
    return this.transition(taskId, 'AWAITING_USER', 'READY');
  }

  setWorkspace(taskId: string, path: string) {
    this.db.prepare('UPDATE tasks SET workspace_path = ?, updated_at = ? WHERE id = ?').run(path, now(), taskId);
  }

  setCandidateCommit(taskId: string, commit: string) {
    this.db.prepare('UPDATE tasks SET candidate_commit = ?, updated_at = ? WHERE id = ?').run(commit, now(), taskId);
  }

  artifactCatalog(projectId: string): Array<ArtifactRef & { title: string; kind: string }> {
    return (this.db.prepare(`SELECT a.id, MAX(v.version) AS version, a.title, a.kind FROM artifacts a
      JOIN artifact_versions v ON v.artifact_id=a.id WHERE a.project_id=? GROUP BY a.id ORDER BY a.created_at DESC LIMIT 100`).all(projectId) as any[])
      .map(row => ({ id: row.id, version: row.version, title: row.title, kind: row.kind }));
  }
  validArtifact(projectId: string, ref: ArtifactRef): boolean {
    return !!this.db.prepare(`SELECT 1 FROM artifacts a JOIN artifact_versions v ON v.artifact_id=a.id
      WHERE a.project_id=? AND a.id=? AND v.version=?`).get(projectId, ref.id, ref.version);
  }

  saveRouting(taskId: string, decision: RoutingDecision, selection: RouteSelection, ownerOverride: Mode | null = null) {
    this.transaction(() => {
      const task = this.task(taskId);
      if (task.state !== 'ROUTING' || task.selectedMode !== null) throw new Error('routing decision may only be saved once before readiness');
      const run = this.run(task.runId);
      this.db.prepare(`INSERT INTO routing_decisions VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
        .run(taskId, json(decision), selection.selectedMode, selection.source, json(selection.policy), ownerOverride, selection.rationale, now(), now());
      for (const criterion of decision.acceptanceCriteria)
        this.db.prepare('INSERT INTO acceptance_criteria VALUES (?, ?, ?, ?)').run(`${taskId}:${criterion.id}`, taskId, criterion.description, 'pending');
      this.appendEvent(run.projectId, task.runId, taskId, 'routing.selected', 'engine', {
        scores: decision.scores, proposedMode: decision.proposedMode, selectedMode: selection.selectedMode,
        policy: selection.policy, source: selection.source, ownerOverride, rationale: selection.rationale,
        mode4Suitable: decision.mode4Suitable, artifactRefs: decision.artifactRefs, uncertainties: decision.uncertainties });
    });
  }

  routing(taskId: string): { decision: RoutingDecision; selection: RouteSelection; frozen: boolean } {
    const row = this.db.prepare('SELECT * FROM routing_decisions WHERE task_id=?').get(taskId) as any;
    if (!row) throw new Error('routing decision missing');
    return { decision: JSON.parse(row.decision_json), selection: {
      selectedMode: row.selected_mode, source: row.source, policy: JSON.parse(row.policy_json), rationale: row.rationale
    }, frozen: !!row.frozen };
  }

  overrideRouting(taskId: string, selectedMode: Mode) {
    if (![1, 2, 3, 4].includes(selectedMode)) throw new Error('invalid owner override');
    this.transaction(() => {
      const task = this.task(taskId);
      if (task.state !== 'READY' || task.routingFrozen || task.selectedMode === null)
        throw new Error('routing override is only allowed before execution');
      const run = this.run(task.runId);
      this.db.prepare(`UPDATE routing_decisions SET selected_mode = ?, source = 'owner_override', owner_override = ?,
        rationale = ?, updated_at = ? WHERE task_id = ?`).run(selectedMode, selectedMode, 'Explicit owner override before execution', now(), taskId);
      this.appendEvent(run.projectId, task.runId, taskId, 'routing.overridden', 'human', { selectedMode });
    });
  }

  recordMode1Evidence(taskId: string, candidateCommit: string, report: Record<string, unknown>) {
    this.transaction(() => {
      this.db.prepare('INSERT INTO test_evidence VALUES (?, ?, ?, ?, ?)').run(newId(), taskId, candidateCommit, 'worker_satisfied', json(report));
      this.db.prepare("UPDATE acceptance_criteria SET status = 'worker_satisfied' WHERE task_id = ?").run(taskId);
    });
  }
  recordMode2WorkerEvidence(taskId: string, candidateCommit: string, report: Record<string, unknown>) {
    this.db.prepare('INSERT INTO test_evidence VALUES (?, ?, ?, ?, ?)').run(newId(), taskId, candidateCommit, 'worker_checked', json(report));
  }

  checkpoint(taskId: string, phase: string, metadata: Record<string, unknown> = {}): string {
    const id = newId();
    this.db.prepare('INSERT INTO checkpoints VALUES (?, ?, ?, ?, ?, ?)').run(id, taskId, this.task(taskId).candidateCommit, phase, now(), json(metadata));
    return id;
  }

  counter(taskId: string, loopKind: string) {
    const row = this.db.prepare('SELECT * FROM loop_counters WHERE task_id = ? AND loop_kind = ?').get(taskId, loopKind) as any;
    return row ? { retryCount: row.retry_count as number, noProgressCount: row.no_progress_count as number,
      continuationCount: row.continuation_count as number, reasonCode: row.reason_code as string | null }
      : { retryCount: 0, noProgressCount: 0, continuationCount: 0, reasonCode: null };
  }
  incrementCounter(taskId: string, loopKind: string, progress: boolean, reasonCode: ReasonCode | null = null) {
    const old = this.counter(taskId, loopKind);
    this.db.prepare(`INSERT INTO loop_counters (task_id, loop_kind, retry_count, no_progress_count, reason_code, updated_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task_id, loop_kind) DO UPDATE SET retry_count=excluded.retry_count,
      no_progress_count=excluded.no_progress_count, reason_code=excluded.reason_code, updated_at=excluded.updated_at`)
      .run(taskId, loopKind, old.retryCount + 1, progress ? 0 : old.noProgressCount + 1, reasonCode, now());
    return this.counter(taskId, loopKind);
  }

  grantContinuation(taskId: string, loopKind: string) {
    return this.transaction(() => {
      const old = this.counter(taskId, loopKind);
      if (old.continuationCount >= this.config.maxStagnationContinuations) throw new Error('stagnation continuation limit reached');
      this.db.prepare(`UPDATE loop_counters SET continuation_count=?, no_progress_count=0,
        reason_code=NULL, updated_at=? WHERE task_id=? AND loop_kind=?`)
        .run(old.continuationCount + 1, now(), taskId, loopKind);
      const task = this.task(taskId), run = this.run(task.runId);
      this.appendEvent(run.projectId, task.runId, taskId, 'loop.continuation_granted', 'human', { loopKind, count: old.continuationCount + 1 });
      return this.counter(taskId, loopKind);
    });
  }

  openFindings(taskId: string): Array<{ id: string; description: string; evidence: string }> {
    return (this.db.prepare("SELECT evidence_json FROM review_findings WHERE task_id=? AND status='open' ORDER BY id").all(taskId) as any[])
      .map(row => JSON.parse(row.evidence_json));
  }

  recordReview(taskId: string, candidateCommit: string, invocationId: string, report: ReviewReport) {
    return this.transaction(() => {
      const task = this.task(taskId);
      if (task.phase !== 'mode2' || task.candidateCommit !== candidateCommit || task.state !== 'VERIFYING')
        throw new Error('review does not match current Mode 2 candidate');
      const invocation = this.db.prepare('SELECT role, status FROM invocations WHERE id=? AND task_id=?').get(invocationId, taskId) as any;
      if (!invocation || invocation.role !== 'reviewer' || invocation.status !== 'completed')
        throw new Error('review requires a completed independent reviewer invocation');
      for (const rawId of report.resolvedFindingIds) {
        const result = this.db.prepare("UPDATE review_findings SET status='resolved' WHERE id=? AND task_id=? AND status='open'")
          .run(`${taskId}:${rawId}`, taskId);
        if (result.changes !== 1) throw new Error(`cannot resolve unknown or closed finding ${rawId}`);
      }
      for (const finding of report.findings) {
        this.db.prepare(`INSERT INTO review_findings (id, task_id, status, evidence_json) VALUES (?, ?, 'open', ?)
          ON CONFLICT(id) DO UPDATE SET status='open', evidence_json=excluded.evidence_json`)
          .run(`${taskId}:${finding.id}`, taskId, json(finding));
      }
      const open = this.openFindings(taskId);
      if (!report.approved && open.length === 0) throw new Error('rejected review needs an open finding');
      const effectiveApproved = report.approved && report.findings.length === 0 && open.length === 0 &&
        report.checks.length > 0 && report.checks.every(check => check.outcome === 'pass');
      const signature = json({ findingIds: open.map(f => f.id).sort(), checks: [...report.checks].sort((a, b) => a.id.localeCompare(b.id)) });
      const round = ((this.db.prepare('SELECT MAX(round) AS n FROM review_rounds WHERE task_id=?').get(taskId) as any).n ?? 0) + 1;
      this.db.prepare('INSERT INTO review_rounds VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId(), taskId, round, candidateCommit, invocationId, report.approved ? 1 : 0, effectiveApproved ? 1 : 0,
          signature, json(report), now());
      if (effectiveApproved) this.db.prepare("UPDATE acceptance_criteria SET status='independent_approved' WHERE task_id=?").run(taskId);
      const run = this.run(task.runId);
      this.appendEvent(run.projectId, task.runId, taskId, 'review.completed', 'engine',
        { round, candidateCommit, reportedApproved: report.approved, effectiveApproved, openFindingIds: open.map(f => f.id) });
      return { round, effectiveApproved, open, signature };
    });
  }

  publishArtifact(projectId: string, title: string, kind: string, content: string) {
    const id = newId(), hash = createHash('sha256').update(content).digest('hex');
    const dir = join(this.config.dataDir, 'artifacts'); mkdirSync(dir, { recursive: true });
    const path = join(dir, hash);
    if (!existsSync(path)) { const tmp = `${path}.${randomUUID()}.tmp`; writeFileSync(tmp, content); renameSync(tmp, path); }
    this.transaction(() => {
      this.db.prepare('INSERT INTO artifacts VALUES (?, ?, ?, ?, ?)').run(id, projectId, title, kind, now());
      this.db.prepare('INSERT INTO artifact_versions VALUES (?, 1, ?, ?, ?, ?, ?)').run(id, hash, path, '', 'current', now());
      this.appendEvent(projectId, null, null, 'artifact.published', 'engine', { id, version: 1, hash });
    });
    return { id, version: 1, contentHash: hash };
  }
  artifact(ref: { id: string; version: number }) {
    const row = this.db.prepare('SELECT a.project_id, a.title, a.kind, v.* FROM artifact_versions v JOIN artifacts a ON a.id=v.artifact_id WHERE v.artifact_id = ? AND v.version = ?').get(ref.id, ref.version) as any;
    if (!row) throw new Error('unknown artifact version');
    const content = readFileSync(row.content_path, 'utf8');
    if (createHash('sha256').update(content).digest('hex') !== row.content_hash) throw new Error('artifact content hash mismatch');
    return { ref, projectId: row.project_id, title: row.title, kind: row.kind, contentHash: row.content_hash, content };
  }

  private recoverInterruptedTasks() {
    const rows = this.db.prepare("SELECT t.id FROM tasks t WHERE t.state IN ('RUNNING', 'VERIFYING')").all() as any[];
    for (const row of rows) {
      this.transition(row.id, this.task(row.id).state, 'INTERRUPTED', 'process_restart');
      this.db.prepare("UPDATE invocations SET status = 'interrupted', completed_at = ? WHERE task_id = ? AND status = 'running'").run(now(), row.id);
    }
  }
}
