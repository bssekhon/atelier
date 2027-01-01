// Calls to the Atelier server. Changes carry X-Atelier-Request (the server refuses them without it, which stops cross-site forms).
export type Role = 'Admin' | 'Approver' | 'Designer' | 'Viewer';
export const ROLES: { role: Role; about: string }[] = [
  { role: 'Admin', about: 'Everything: users, sites, approving and publishing' },
  { role: 'Approver', about: 'Designs, and approves other people\'s changes' },
  { role: 'Designer', about: 'Designs in the draft and asks for reviews' },
  { role: 'Viewer', about: 'Sees approved designs; comments on reviews shared with them' },
];
/** sites: ["*"] for everything, else site keys and "shared" (the shared design system). */
export interface User { id: string; userName: string; fullName: string; role: Role; color: string; enabled: boolean; sites: string[]; email: string; emailNotifications: boolean }
export interface DesignFile { id: string; name: string; createdBy: string; createdUtc: string; updatedUtc: string; updatedBy: string; thumbnailId?: string | null; projectId?: string | null }
/** A group of files. Private ones are seen only by their members and Admins. */
export interface Project { id: string; name: string; description: string; private: boolean; files: number; createdBy: string; createdUtc: string; updatedUtc: string; members: { id: string; name: string; role: Role }[]; canManage: boolean }
export interface CommentMessage { id: string; byId: string; by: string; text: string; mentions: string[]; utc: string }
/** A conversation pinned on the canvas: at (x, y) from its layer's top left, or on the page when nodeId is null. */
export interface CommentThread { id: string; fileId: string; number: number; pageId: string; nodeId: string | null; x: number; y: number; pageX?: number; pageY?: number; resolved: boolean; resolvedBy: string; resolvedUtc?: string | null; createdUtc: string; updatedUtc: string; messages: CommentMessage[] }
export interface CommentPlace { pageId: string; nodeId: string | null; x: number; y: number; pageX?: number; pageY?: number }
export interface LibrarySource { id: string; name: string; components: number; approvedVersion: number; project?: string | null }
export interface LinkedLibrary { fileId: string; name: string; version: number; latest?: number | null; canSee: boolean; components: number }
export interface LinkResult { fileId: string; name: string; version: number; created: number; updated: number; removed: number; kept: number; components: number; images: number; warnings: string[] }
export interface ProjectInput { name?: string; description?: string; private?: boolean; memberIds?: string[] }
export interface Site { key: string; name: string; description: string; createdUtc?: string }

export interface ChangedItem { id: string; name: string; type: string; page: string; change: 'added' | 'changed' | 'removed' }
export interface PartChanges { part: string; added: number; changed: number; removed: number; items: ChangedItem[]; canSend?: boolean }
export type ReviewStatus = 'Open' | 'ChangesRequested' | 'Approved' | 'Withdrawn';
export interface ReviewSummary {
  id: string; fileId: string; fileName?: string | null; number: number; title: string; note: string; scopes: string[]; status: ReviewStatus;
  requestedById: string; requestedBy: string; reviewerIds: string[]; createdUtc: string; updatedUtc: string; baseApproved: number; approvedNumber?: number | null;
  comments: number; canDecide: boolean; canUpdate: boolean; waitingForMe: boolean;
}
export interface ReviewEvent { kind: string; byId: string; by: string; text: string; utc: string }
export interface ReviewDetail { summary: ReviewSummary; events: ReviewEvent[]; reviewers: { id: string; name: string; role: string }[]; changes: PartChanges[]; approvedNow: number }
export interface DocJson { version: number; nodes: import('./doc/model').DNode[] }
export interface DraftStatus { approved: { number: number; approvedUtc: string; approvedBy: string }; changes: PartChanges[]; openReviews: ReviewSummary[] }
export interface Person { id: string; name: string; role: Role }
export interface AppNotification { id: string; kind: string; title: string; text: string; url: string; by: string; createdUtc: string; readUtc?: string | null }
export interface Webhook { id: string; name: string; url: string; kind: 'slack' | 'teams' | 'json'; events: string[]; enabled: boolean; last?: { utc: string; error?: string | null } | null }
export interface NotificationSettings { email: { configured: boolean; host: string; port: number; from: string; last?: { utc: string; error?: string | null } | null }; publicUrl: string; kinds: string[]; webhooks: Webhook[] }
export interface VersionInfo { number: number; approvedUtc: string; approvedBy: string; note: string; parts: string[]; restoredFrom?: number | null; reviewId?: string | null; review?: { number: number; title: string; requestedBy: string } | null }

export interface AccessTokenInfo { id: string; name: string; prefix: string; createdUtc?: string; lastUsedUtc?: string | null; expiresUtc?: string | null; owner?: string; mine?: boolean }

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

async function call<T>(method: string, url: string, body?: unknown, raw?: BodyInit, contentType?: string): Promise<T> {
  const headers: Record<string, string> = { 'X-Atelier-Request': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (contentType) headers['Content-Type'] = contentType;
  const r = await fetch(url, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), credentials: 'same-origin' });
  if (r.status === 401 && !url.endsWith('/auth/login') && !url.endsWith('/auth/me')) { location.href = '/login?next=' + encodeURIComponent(location.pathname); }
  if (!r.ok) {
    let message = `${r.status} ${r.statusText}`;
    try { const j = await r.json(); message = j.title ?? message; } catch { /* not JSON */ }
    throw new ApiError(r.status, message);
  }
  if (r.status === 204) return undefined as T;
  const text = await r.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  login: (userName: string, password: string) => call<User>('POST', '/api/auth/login', { userName, password }),
  logout: () => call<void>('POST', '/api/auth/logout'),
  me: () => call<User>('GET', '/api/auth/me'),
  changePassword: (current: string, password: string) => call<void>('PUT', '/api/auth/password', { current, password }),
  users: () => call<User[]>('GET', '/api/users'),
  createUser: (u: { userName: string; fullName: string; role: string; password: string; sites?: string[]; email?: string }) => call<User>('POST', '/api/users', u),
  updateUser: (id: string, u: { fullName?: string; role?: string; password?: string; enabled?: boolean; sites?: string[]; email?: string }) => call<User>('PUT', `/api/users/${id}`, u),
  myNotifications: (v: { email?: string; emailNotifications?: boolean }) => call<User>('PUT', '/api/auth/me/notifications', v),
  notifications: () => call<{ unread: number; items: AppNotification[] }>('GET', '/api/notifications'),
  markRead: (ids?: string[]) => call<void>('POST', '/api/notifications/read', { ids: ids ?? null }),
  notificationSettings: () => call<NotificationSettings>('GET', '/api/settings/notifications'),
  saveWebhooks: (list: Omit<Webhook, 'last'>[]) => call<void>('PUT', '/api/settings/notifications/webhooks', list),
  testNotification: (webhookId?: string) => call<void>('POST', '/api/settings/notifications/test', { webhookId: webhookId ?? null }),
  versions: (fileId: string) => call<VersionInfo[]>('GET', `/api/files/${fileId}/versions`),
  version: (fileId: string, n: number) => call<{ number: number; previous?: number | null; current: number; changes: PartChanges[] }>('GET', `/api/files/${fileId}/versions/${n}`),
  restoreVersion: (fileId: string, n: number, r: { parts: string[]; note: string; resetDraft: boolean }) => call<VersionInfo>('POST', `/api/files/${fileId}/versions/${n}/restore`, r),
  people: (fileId?: string) => call<Person[]>('GET', '/api/people' + (fileId ? `?fileId=${fileId}` : '')),
  projects: () => call<Project[]>('GET', '/api/projects'),
  libraries: (fileId: string) => call<LinkedLibrary[]>('GET', `/api/files/${fileId}/libraries`),
  librarySources: (fileId: string) => call<LibrarySource[]>('GET', `/api/files/${fileId}/libraries/sources`),
  linkLibrary: (fileId: string, sourceId: string) => call<LinkResult>('POST', `/api/files/${fileId}/libraries/${sourceId}`),
  unlinkLibrary: (fileId: string, sourceId: string) => call<void>('DELETE', `/api/files/${fileId}/libraries/${sourceId}`),
  comments: (fileId: string) => call<CommentThread[]>('GET', `/api/files/${fileId}/comments`),
  addComment: (fileId: string, at: CommentPlace, text: string, mentions: string[]) => call<CommentThread>('POST', `/api/files/${fileId}/comments`, { ...at, text, mentions }),
  replyComment: (fileId: string, id: string, text: string, mentions: string[]) => call<CommentThread>('POST', `/api/files/${fileId}/comments/${id}/replies`, { text, mentions }),
  resolveComment: (fileId: string, id: string, resolved: boolean) => call<CommentThread>('PUT', `/api/files/${fileId}/comments/${id}`, { resolved }),
  moveComment: (fileId: string, id: string, at: CommentPlace) => call<CommentThread>('PUT', `/api/files/${fileId}/comments/${id}`, at),
  deleteCommentMessage: (fileId: string, id: string, messageId: string) => call<CommentThread | undefined>('DELETE', `/api/files/${fileId}/comments/${id}/messages/${messageId}`),
  createProject: (p: ProjectInput) => call<Project>('POST', '/api/projects', p),
  updateProject: (id: string, p: ProjectInput) => call<Project>('PUT', `/api/projects/${id}`, p),
  deleteProject: (id: string) => call<void>('DELETE', `/api/projects/${id}`),
  moveFile: (id: string, projectId: string | null) => call<DesignFile>('PUT', `/api/files/${id}/project`, { projectId }),
  sites: () => call<Site[]>('GET', '/api/sites'),
  createSite: (s: { key: string; name: string; description: string }) => call<Site>('POST', '/api/sites', s),
  updateSite: (key: string, s: { name?: string; description?: string }) => call<Site>('PUT', `/api/sites/${key}`, s),
  deleteSite: (key: string) => call<void>('DELETE', `/api/sites/${key}`),
  draftStatus: (fileId: string) => call<DraftStatus>('GET', `/api/files/${fileId}/changes`),
  approved: (fileId: string) => call<{ number: number; approvedUtc: string; approvedBy: string; reviewId?: string | null }>('GET', `/api/files/${fileId}/approved`),
  requestReview: (fileId: string, r: { title: string; note: string; scopes: string[]; reviewerIds: string[] }) => call<ReviewSummary>('POST', `/api/files/${fileId}/reviews`, r),
  reviews: (fileId?: string) => call<ReviewSummary[]>('GET', '/api/reviews' + (fileId ? `?fileId=${fileId}` : '')),
  review: (id: string) => call<ReviewDetail>('GET', `/api/reviews/${id}`),
  reviewDocuments: (id: string) => call<{ before: DocJson | null; after: DocJson; mergeError: string | null }>('GET', `/api/reviews/${id}/documents`),
  commentReview: (id: string, text: string) => call<ReviewSummary>('POST', `/api/reviews/${id}/comments`, { text }),
  shareReview: (id: string, reviewerIds: string[]) => call<ReviewSummary>('POST', `/api/reviews/${id}/share`, { reviewerIds }),
  updateReview: (id: string, text: string) => call<ReviewSummary>('POST', `/api/reviews/${id}/update`, { text }),
  withdrawReview: (id: string) => call<ReviewSummary>('POST', `/api/reviews/${id}/withdraw`),
  requestChanges: (id: string, text: string) => call<ReviewSummary>('POST', `/api/reviews/${id}/request-changes`, { text }),
  approveReview: (id: string, text: string) => call<{ summary: ReviewSummary; approved: { number: number } }>('POST', `/api/reviews/${id}/approve`, { text }),
  deleteUser: (id: string) => call<void>('DELETE', `/api/users/${id}`),
  files: () => call<DesignFile[]>('GET', '/api/files'),
  file: (id: string) => call<DesignFile>('GET', `/api/files/${id}`),
  createFile: (name: string, projectId?: string | null) => call<DesignFile>('POST', '/api/files', { name, projectId: projectId ?? null }),
  renameFile: (id: string, name: string) => call<DesignFile>('PUT', `/api/files/${id}`, { name }),
  deleteFile: (id: string) => call<void>('DELETE', `/api/files/${id}`),
  duplicateFile: (id: string) => call<DesignFile>('POST', `/api/files/${id}/duplicate`),
  assistant: (fileId: string, body: { message: string; pageId: string; selection: string[]; history: { role: string; text: string }[]; picture?: string; breakpoint?: string | null }) =>
    call<AssistantProposal>('POST', `/api/files/${fileId}/assistant`, body),
  assistantStatus: () => call<{ enabled: boolean }>('GET', '/api/assistant/status'),
  importWebsite: (url: string, pages: number, name?: string, fonts?: boolean, projectId?: string | null) =>
    call<WebsiteImportResult>('POST', '/api/files/website', { url, pages, name, fonts: !!fonts, projectId: projectId ?? null }),
  websiteStatus: () => call<{ enabled: boolean; browser: boolean; maxPages: number }>('GET', '/api/website/status'),
  importFigma: (link: string, token: string, name?: string, variables?: unknown, projectId?: string | null) => call<FigmaImportResult>('POST', '/api/files/figma', { link, token, name, variables, projectId: projectId ?? null }),
  updateFromFigma: (id: string, token: string, variables?: unknown) => call<FigmaUpdateResult>('POST', `/api/files/${id}/figma/update`, { token, variables }),
  document: (id: string, version?: 'approved', n?: number) => call<DocJson>('GET', `/api/files/${id}/document` + (n !== undefined ? `?n=${n}` : version ? `?version=${version}` : '')),
  uploadImage: (fileId: string, file: Blob, name = 'image') => {
    const form = new FormData();
    form.append('file', file, name);
    return call<{ id: string; width: number; height: number }>('POST', `/api/files/${fileId}/assets`, undefined, form);
  },
  library: (fileId: string) => call<{ version: number; publishedUtc?: string; publishedBy?: string; components?: number; approvedVersion?: number }>('GET', `/api/files/${fileId}/library`),
  publishLibrary: (fileId: string, body: unknown) => call<{ version: number; publishedUtc: string; publishedBy: string; approvedVersion: number }>('PUT', `/api/files/${fileId}/library`, body),
  tokens: () => call<AccessTokenInfo[]>('GET', '/api/tokens'),
  createToken: (name: string, expiresInDays: number | null) => call<AccessTokenInfo & { token: string }>('POST', '/api/tokens', { name, expiresInDays }),
  revokeToken: (id: string) => call<void>('DELETE', `/api/tokens/${id}`),
  setThumbnail: (fileId: string, png: Blob, approved = false) => call<void>('PUT', `/api/files/${fileId}/thumbnail` + (approved ? '?version=approved' : ''), undefined, png, 'image/png'),
};

export const assetUrl = (id: string) => `/api/assets/${id}`;
export const canEdit = (u: User | null) => u?.role === 'Admin' || u?.role === 'Approver' || u?.role === 'Designer';
export const canApprove = (u: User | null) => u?.role === 'Admin' || u?.role === 'Approver';
/** Whether this person may change (and send for review, and approve) a part: "shared" or a site key. */
export const canWorkOn = (u: User | null, part: string) => !!u && (u.role === 'Admin' || u.sites.includes('*') || u.sites.includes(part));
export const partLabel = (part: string, sites: { key: string; name: string }[]) => part === 'shared' ? 'Shared design system' : sites.find((s) => s.key === part)?.name ?? part;

export interface AssistantProposal { reply: string; ops: { op: string; [k: string]: unknown }[]; created: number; changed: number; deleted: number; notes: string[] }
export interface WebsiteImportResult { file: DesignFile; pages: number; layers: number; images: number; components: number; variables: number; fonts: number; pageUrls: string[]; warnings: string[] }
export interface FigmaImportResult { file: DesignFile; layers: number; images: number; variables: number; warnings: string[] }
export interface FigmaUpdateResult { created: number; updated: number; moved: number; deleted: number; ownRemoved: number; images: number; figmaVersion: string; warnings: string[] }
