import type { ReviewInput, ReviewMessage } from './reviewMessage';
import type { GeminiBounds, GeminiState } from './gemini';
import type { JiraBounds, JiraBrowserState, JiraMethod } from './jira';
import type { AtalhoResumos } from './resumos/acesso';
import type { ResumoIssue } from './resumos/exportacao';
import type { EdicaoResumo } from './resumos/tela';
import type { OpcoesProcessar, Progresso, ResultadoLote } from './resumos/tipos';
export type SwitchMode = 'block' | 'carry' | 'stash';
export interface Repository { id: string; path: string; name: string }
export type CloneSource = 'github' | 'enterprise' | 'url' | 'azure';
export interface RemoteRepository { name: string; cloneUrl: string; project: string }
export interface FileChange { path: string; originalPath?: string; index: string; worktree: string }
export interface Status { branch: string; files: FileChange[]; operation: string | null; ahead: number; behind: number; upstream: string | null }
export interface Branch { ref: string; name: string; remote: boolean; current: boolean; upstream: string }
export interface Commit { hash: string; subject: string; author: string; date: string; parents: string[] }
export interface CommitDetail { files: string[]; diff: string }
export interface CommitReview { tree: string; head: string | null; diff: string; files: string[] }
export interface Settings { roots: string[]; activeRepository?: string; usePman?: boolean; useGemini?: boolean; useJira?: boolean; useAzure?: boolean; theme?: 'light' | 'dark'; reviewHistoryPath?: string; ui?: UiPreferences; resumosLiberado?: boolean; chaveAnthropicVisivel?: boolean }
export interface UiPreferences { azureOrganizationUrl?: string; dynamicBranches?: boolean; installOnSwitch?: boolean; rememberPrDestinations?: boolean; prDestinations?: string[]; rememberBranchBases?: boolean; branchBases?: string[]; jiraSquad?: string[]; jiraIgnored?: string[]; jiraPeriod?: number; jiraFrom?: string; jiraTo?: string }
export type SettingsPatch = { resumosLiberado?: boolean; chaveAnthropicVisivel?: boolean; usePman?: boolean; useGemini?: boolean; useJira?: boolean; useAzure?: boolean; theme?: 'light' | 'dark'; reviewHistoryPath?: string; ui?: UiPreferences }
export interface TortoiseOptions { ref?: string; rev?: string }
export interface CherryPlan { source: string; commits: string[]; targets: string[] }
export type Phase = 'pending' | 'switching' | 'pman' | 'applying' | 'pushing' | 'done' | 'failed' | 'interrupted';
export interface TargetRun {
  branch: string; phase: Phase; failedAt?: Phase; beforeHead?: string; appliedHead?: string;
  remote?: string; remoteBranch?: string; error?: string; aborted?: boolean;
}
export interface Execution { id: string; repoPath: string; source: string; commits: string[]; targets: TargetRun[]; startedAt: string; finished: boolean; cancelledAt?: string; initialBranch?: string }
export interface Progress { repoPath: string; message: string; time: string }
export interface Snapshot { settings: Settings; repositories: Repository[]; executions: Execution[]; scanning?: boolean }
export interface SwitchResult { branch: string; stash?: string }
export interface BatchResult { created: string[]; published: string[]; failures: string[]; branch?: string; stash?: string }
export interface PullRequestInfo { remote: string | null; remoteUrl: string | null; webUrl: string | null; defaultTarget: string | null }
export interface Api {
  jiraView(bounds: JiraBounds | null): Promise<void>;
  jiraState(): Promise<JiraBrowserState>;
  jiraOpen(): Promise<void>;
  jiraTokenStatus(): Promise<'none' | 'ok' | 'refused'>;
  setJiraToken(token: string): Promise<string>;
  clearJiraToken(): Promise<void>;
  jiraAddImpediment(issueKey: string, classification: string, comment: string): Promise<void>;
  jiraImpedimentPage(key: string): Promise<string>;
  jiraRequestText(path: string): Promise<string>;
  jiraRequest(path: string, method?: JiraMethod, body?: unknown): Promise<unknown>;
  onJiraState(callback: (state: JiraBrowserState) => void): () => void;
  resumosChaveStatus(): Promise<'none' | 'ok'>;
  resumosSalvarChave(key: string): Promise<void>;
  resumosLimparChave(): Promise<void>;
  resumosEscolherArquivo(): Promise<{ chaves: string[] }>;
  resumosExtrairTexto(texto: string): Promise<{ chaves: string[] }>;
  resumosProcessar(opcoes: OpcoesProcessar): Promise<ResultadoLote>;
  resumosEditar(key: string, edicao: Required<EdicaoResumo>): Promise<ResumoIssue>;
  resumosExportar(): Promise<string | null>;
  onResumosProgresso(callback: (progresso: Progresso) => void): () => void;
  onResumosAtalho(callback: (atalho: AtalhoResumos) => void): () => void;
  geminiView(bounds: GeminiBounds | null): Promise<void>;
  geminiState(): Promise<GeminiState>;
  geminiGenerate(text: string): Promise<void>;
  geminiReopen(): Promise<void>;
  geminiCopy(text: string, openBrowser: boolean): Promise<void>;
  onGeminiState(callback: (state: GeminiState) => void): () => void;
  snapshot(): Promise<Snapshot>;
  chooseRoot(): Promise<Snapshot>;
  defaultCloneFolder(): Promise<string>;
  chooseCloneFolder(current?: string): Promise<string | null>;
  cloneRepository(source: CloneSource, url: string, parent: string, name: string): Promise<Snapshot>;
  listAzureRepositories(organizationUrl: string, project: string): Promise<RemoteRepository[]>;
  listGitHubRepositories(source: 'github' | 'enterprise', enterpriseUrl: string): Promise<RemoteRepository[]>;
  chooseReviewHistoryFolder(): Promise<Snapshot>;
  removeRoot(root: string): Promise<Snapshot>;
  scan(): Promise<Snapshot>;
  updateSettings(patch: SettingsPatch): Promise<Snapshot>;
  openTortoise(id: string, command: 'commit' | 'log', options?: TortoiseOptions): Promise<void>;
  selectRepository(id: string): Promise<void>;
  status(id: string): Promise<Status>;
  branches(id: string, fetch: boolean): Promise<Branch[]>;
  fetchCurrentBranch(id: string): Promise<Branch[]>;
  switchBranch(id: string, branch: string, mode: SwitchMode, install: boolean): Promise<SwitchResult>;
  runPman(id: string): Promise<void>;
  log(id: string, ref: string, skip: number): Promise<Commit[]>;
  detail(id: string, hash: string): Promise<CommitDetail>;
  commitFileDiff(id: string, hash: string, file: string): Promise<string>;
  workingDiff(id: string, file: string, staged: boolean): Promise<string>;
  stage(id: string, files: string[], unstage: boolean): Promise<void>;
  stageBlock(id: string, file: string, staged: boolean, hunk: number, block: number, expectedDiff: string): Promise<void>;
  editBlocks(id: string, file: string, staged: boolean, selections: { hunk: number; block: number }[], action: 'stage' | 'unstage' | 'discard', expectedDiff: string): Promise<void>;
  discard(id: string, files: string[]): Promise<void>;
  cancelOperation(id: string): Promise<void>;
  createBranch(id: string, name: string, base: string, mode: SwitchMode, publish: boolean, install: boolean): Promise<SwitchResult & { published: boolean }>;
  createBranches(id: string, items: { name: string; base: string }[], switchTo: number | null, mode: SwitchMode, publish: boolean, install: boolean): Promise<BatchResult>;
  pullRequestInfo(id: string): Promise<PullRequestInfo>;
  recentPushBranches(id: string): Promise<string[]>;
  reviewHistory(): Promise<ReviewMessage[]>;
  createPullRequests(id: string, pairs: { source: string; target: string }[], issue: string, descriptions: (string | null)[]): Promise<{ prs: { source: string; target: string; url: string; created: boolean }[]; error?: string; message?: ReviewMessage }>;
  updateReviewIssue(messageId: string, issue: string): Promise<ReviewMessage>;
  openReviewLink(url: string): Promise<void>;
  pullRequestConflicts(id: string, pairs: { source: string; target: string }[]): Promise<{ source: string; target: string; state: 'conflicts' | 'ok' | 'checking' | 'unknown' | 'none'; url?: string }[]>;
  prBranchInfo(id: string, pairs: { source: string; target: string }[]): Promise<import('./prBranch').PrBranchInfo[]>;
  findPullRequests(id: string, pairs: { source: string; target: string }[]): Promise<{ source: string; target: string; url: string }[]>;
  saveReviewMessage(id: string, input: ReviewInput): Promise<ReviewMessage>;
  copyReviewMessage(messageId: string): Promise<void>;
  copyText(text: string): Promise<void>;
  prepareCommit(id: string): Promise<CommitReview>;
  commit(id: string, message: string, review: Pick<CommitReview, 'tree' | 'head'>): Promise<void>;
  push(id: string): Promise<void>;
  cherryPick(id: string, plan: CherryPlan): Promise<Execution>;
  cancelCherryPick(id: string, executionId: string): Promise<Execution>;
  resume(id: string, executionId: string, action: 'retry' | 'manual'): Promise<Execution>;
  onProgress(callback: (progress: Progress) => void): () => void;
  onSnapshot(callback: (snapshot: Snapshot) => void): () => void;
}
declare global { interface Window { gitManager: Api } }
