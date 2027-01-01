import { companyHeader } from './company';
import type {
  ChallanData, ChallanDto, GrnData, PoApprovalDto, PoBatchDto, PoData, PoDto, JobOrderDto, PlanCheckDto, PlanProduceDto, WorkAlerts, PlanData, PlanDto, PlanIssueDto, PlanIssueFixDto, GrnDto, IndentData, IndentDto, InventoryDoc, IqcDto, IssueDto,
  MasterChange, MasterFile, MasterKind, MasterRecord, StockMove, StockReconDto, ItemFigures, AllocLine, MipLine, StockRow,
} from '@meltek/schema';

export interface MasterHistoryEntry { id: string; action: string; at: string; actor: string; actorName: string | null; changes: MasterChange[] }
export interface MasterHistory { entries: MasterHistoryEntry[]; createdAt: string; createdBy: string; createdByName: string | null }
import type { EngineeringSpec } from '@meltek/engine';
import type { FluxBand, ProcessSettings, ReferenceData } from '@meltek/engine';
import type { Permission, CustomRole, Role, CpoDoc, CpoDto, CustomerReturnDoc, CustomerReturnDto, DispatchDoc, DispatchDto, PendencyRow } from '@meltek/schema';

export interface SettingRow {
  key: keyof ProcessSettings;
  value: number | boolean;
  unit: string;
  label: string;
  isConfirmed: boolean;
  sourceNote: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface Customer {
  id: string;
  name: string;
  gstin?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  phone?: string | null;
  /** Only present on the customers endpoint; guards deletion in the UI. */
  designCount?: number;
}

export interface ReferenceResponse extends ReferenceData {
  settings: ProcessSettings;
  settingRows: SettingRow[];
  customers: Customer[];
  storeKind: 'json' | 'postgres';
}

export interface StoredDesignInputs {
  engineering?: EngineeringSpec | null;
  primaryCurrent: number;
  secondaryCurrent: number;
  burdenVA: number;
  accuracyClass: string;
  finishedIdMm: number;
  finishedOdMm: number;
  ctType: 'ring' | 'wound-primary';
  maxWidthMm: number | null;
  wireCombination?: { swg: number; count: number }[] | null;
  layerPitchOverridesMm?: Record<string, number> | null;
  windingPackingFactor?: number | null;
  fluxTriggerT?: number | null;
  fluxCapT?: number | null;
}

export interface Design {
  settingsSnapshot?: ProcessSettings | null;
  referenceSnapshot?: ReferenceData | null;
  id: string;
  designNo: string;
  revision: number;
  customerName: string;
  enquiryNo: string | null;
  poNo: string | null;
  prdNo: string | null;
  quantity: number | null;
  requiredBy: string | null;
  insulationType: string | null;
  inputs: StoredDesignInputs;
  status: 'draft' | 'calculated' | 'approved' | 'in_production' | 'superseded' | 'archived';
  selectedOptionId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  supersededById: string | null;
  supersedesId: string | null;
}

export interface SimilarDesign {
  design: Design;
  score: number;
  matches: string[];
}

export interface AuditEntry {
  id: string;
  action: string;
  actor: string;
  before: unknown;
  after: unknown;
  at: string;
}

export interface BomLine {
  id: string;
  itemType: string;
  itemRef: string | null;
  description: string;
  quantity: number;
  unit: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly issues: { path: string; message: string }[];
  /** Set for the cases the UI handles specially, e.g. a blocked delete. */
  readonly code?: string;
  constructor(
    status: number,
    message: string,
    issues: { path: string; message: string }[] = [],
    code?: string,
  ) {
    super(message);
    this.status = status;
    this.issues = issues;
    if (code) this.code = code;
  }
}

/** For 204 responses, where there is no body to parse. */
async function requestVoid(path: string, init?: RequestInit): Promise<void> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...companyHeader(), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new ApiError(res.status, body.error ?? `The request failed (${res.status}).`, [], body.code);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    // The session cookie identifies the caller. The audit log takes the actor from it
    // server-side, so there is nothing here a client could set to claim another name.
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...companyHeader(), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string; issues?: { path: string; message: string }[]; code?: string;
    };
    throw new ApiError(res.status, body.error ?? `The request failed (${res.status}).`, body.issues ?? [], body.code);
  }
  return (await res.json()) as T;
}

export interface AccountUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  /** The built-in administrator: cannot be deleted, demoted or disabled. */
  isProtected: boolean;
  /** Own access ticks; null = the role's defaults. */
  permissions?: Permission[] | null;
  /** Id of a custom role, if they have one. */
  customRole?: string | null;
  /** Companies (Vertical names) they may work for; empty or null = all. */
  companies?: string[] | null;
  createdAt: string;
  updatedAt: string;
  lastSignInAt: string | null;
}

export const api = {
  /* ── session ── */

  session: () =>
    request<{ needsSetup: boolean; user: AccountUser | null; permissions: Permission[] }>(
      '/auth/session',
    ),

  login: (body: { email: string; password: string }) =>
    request<{ user: AccountUser }>('/auth/login', { method: 'POST', body: JSON.stringify(body) }),

  setup: (body: { name: string; email: string; password: string }) =>
    request<{ user: AccountUser }>('/auth/setup', { method: 'POST', body: JSON.stringify(body) }),

  logout: () => requestVoid('/auth/logout', { method: 'POST' }),

  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ ok: true }>('/auth/password', { method: 'POST', body: JSON.stringify(body) }),

  /* ── accounts ── */

  users: () => request<AccountUser[]>('/users'),

  createUser: (body: unknown) =>
    request<AccountUser>('/users', { method: 'POST', body: JSON.stringify(body) }),

  updateUser: (id: string, body: unknown) =>
    request<AccountUser>(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  deleteUser: (id: string) => requestVoid(`/users/${id}`, { method: 'DELETE' }),

  roles: () => request<CustomRole[]>('/roles'),
  createRole: (body: { name: string; description: string; permissions: Permission[] }) =>
    request<CustomRole>('/roles', { method: 'POST', body: JSON.stringify(body) }),
  updateRole: (id: string, body: { name: string; description: string; permissions: Permission[] }) =>
    request<CustomRole>(`/roles/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteRole: (id: string) => requestVoid(`/roles/${id}`, { method: 'DELETE' }),

  userHistory: (id: string) => request<{ entries: { id: string; action: string; at: string; actor: string; actorName: string | null; changes: { label: string; from: string; to: string }[] }[] }>(`/users/${id}/history`),

  reference: () => request<ReferenceResponse>('/reference'),

  designs: (query: Record<string, string | number | undefined> = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params.set(k, String(v));
    const qs = params.toString();
    return request<{ designs: Design[]; similar: SimilarDesign[] }>(`/designs${qs ? `?${qs}` : ''}`);
  },

  similar: (inputs: Partial<StoredDesignInputs>) =>
    request<{ designs: Design[]; similar: SimilarDesign[] }>(
      `/designs?limit=0&similarTo=${encodeURIComponent(JSON.stringify(inputs))}`,
    ),

  design: (id: string) =>
    request<{ design: Design; options: StoredOptionDto[]; bom: BomLine[]; results: unknown[]; history: AuditEntry[] }>(
      `/designs/${id}`,
    ),

  createDesign: (body: unknown) => request<Design>('/designs', { method: 'POST', body: JSON.stringify(body) }),

  /* ── material masters ── */

  listMaster: (kind: MasterKind) => request<MasterRecord[]>(`/master/${kind}`),

  /* ── inventory ── */

  stock: () => request<{ rows: StockRow[] }>('/stock'),
  stockRegister: () => request<{ figures: Record<string, ItemFigures>; mip: MipLine[]; alloc: AllocLine[]; spare: Record<string, number> }>('/stock/register'),
  returnExcess: (body: { itemId: string; qty: number }) => request<{ returned: number }>('/stock/excess/return', { method: 'POST', body: JSON.stringify(body) }),
  stockMoves: (filter: { itemId?: string; refPrefix?: string; from?: string; to?: string; limit?: number }) =>
    request<StockMove[]>(`/stock/moves?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`),
  grns: () => request<InventoryDoc<GrnData>[]>('/inventory/grn'),
  createGrn: (body: GrnDto) => request<InventoryDoc<GrnData>>('/inventory/grn', { method: 'POST', body: JSON.stringify(body) }),
  editGrn: (id: string, body: GrnDto & { reason: string }) => request<InventoryDoc<GrnData>>(`/inventory/grn/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  cancelGrn: (id: string, reason: string) => request<InventoryDoc<GrnData>>(`/inventory/grn/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  inspectGrn: (id: string, body: IqcDto) => request<InventoryDoc<GrnData>>(`/inventory/grn/${id}/iqc`, { method: 'POST', body: JSON.stringify(body) }),
  challans: () => request<InventoryDoc<ChallanData>[]>('/inventory/challan'),
  createChallan: (body: ChallanDto) => request<InventoryDoc<ChallanData>>('/inventory/challan', { method: 'POST', body: JSON.stringify(body) }),
  cpos: () => request<CpoDoc[]>('/cpo'),
  alerts: () => request<WorkAlerts>('/alerts'),
  cpoPendency: () => request<PendencyRow[]>('/cpo/pendency'),
  cpoPlan: (id: string, key: string) => request<{ row: PendencyRow; stock: { physical: number; allocated: number; available: number } }>(`/cpo/${id}/plan?key=${encodeURIComponent(key)}`),
  allocateCpo: (id: string, body: { key: string; qty: number }) => request<CpoDoc>(`/cpo/${id}/allocate`, { method: 'POST', body: JSON.stringify(body) }),
  /** `company`: the one chosen in the order window, when the top bar is on All companies. */
  createCpo: (body: CpoDto, company?: string) => request<CpoDoc>('/cpo', { method: 'POST', body: JSON.stringify(body), ...(company ? { headers: { 'x-company': encodeURIComponent(company) } } : {}) }),
  updateCpo: (id: string, body: CpoDto) => request<CpoDoc>(`/cpo/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  dispatches: () => request<DispatchDoc[]>('/dispatch'),
  createDispatch: (body: DispatchDto) => request<DispatchDoc>('/dispatch', { method: 'POST', body: JSON.stringify(body) }),
  cancelDispatch: (id: string, reason: string) => request<DispatchDoc>(`/dispatch/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  customerReturns: () => request<CustomerReturnDoc[]>('/dispatch-returns'),
  createCustomerReturn: (dispatchId: string, body: CustomerReturnDto) => request<CustomerReturnDoc>(`/dispatch/${dispatchId}/return`, { method: 'POST', body: JSON.stringify(body) }),
  cancelCustomerReturn: (id: string, reason: string) => request<CustomerReturnDoc>(`/dispatch-returns/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  closeCpo: (id: string, body: { keys: string[]; reason: string }) => request<CpoDoc>(`/cpo/${id}/close`, { method: 'POST', body: JSON.stringify(body) }),
  reopenCpo: (id: string, key: string) => request<CpoDoc>(`/cpo/${id}/reopen`, { method: 'POST', body: JSON.stringify({ key }) }),
  cpoStock: (id: string) => request<Record<string, number>>(`/cpo/${id}/stock`),
  deleteCpo: (id: string) => requestVoid(`/cpo/${id}`, { method: 'DELETE' }),
  indents: () => request<InventoryDoc<IndentData>[]>('/inventory/indent'),
  createIndent: (body: IndentDto) => request<InventoryDoc<IndentData>>('/inventory/indent', { method: 'POST', body: JSON.stringify(body) }),
  issueIndent: (id: string, body: IssueDto) => request<InventoryDoc<IndentData>>(`/inventory/indent/${id}/issue`, { method: 'POST', body: JSON.stringify(body) }),
  cancelIndent: (id: string) => request<InventoryDoc<IndentData>>(`/inventory/indent/${id}/cancel`, { method: 'POST' }),
  plans: () => request<InventoryDoc<PlanData>[]>('/production/plans'),
  createPlan: (body: PlanDto) => request<InventoryDoc<PlanData>>('/production/plans', { method: 'POST', body: JSON.stringify(body) }),
  raiseJobOrders: (body: JobOrderDto) => request<InventoryDoc<PlanData>[]>('/production/job-orders', { method: 'POST', body: JSON.stringify(body) }),
  planStatus: (id: string, status: string) => request<InventoryDoc<PlanData>>(`/production/plans/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  planIssue: (id: string, body: PlanIssueDto) => request<InventoryDoc<PlanData>>(`/production/plans/${id}/issue`, { method: 'POST', body: JSON.stringify(body) }),
  fixPlanIssue: (id: string, body: PlanIssueFixDto) => request<InventoryDoc<PlanData>>(`/production/plans/${id}/issue/fix`, { method: 'POST', body: JSON.stringify(body) }),
  planCheck: (id: string, body: PlanCheckDto) => request<InventoryDoc<PlanData>>(`/production/plans/${id}/check`, { method: 'POST', body: JSON.stringify(body) }),
  planProduce: (id: string, body: PlanProduceDto) => request<InventoryDoc<PlanData>>(`/production/plans/${id}/produce`, { method: 'POST', body: JSON.stringify(body) }),
  pos: () => request<InventoryDoc<PoData>[]>('/inventory/po'),
  createPo: (body: PoDto) => request<InventoryDoc<PoData>>('/inventory/po', { method: 'POST', body: JSON.stringify(body) }),
  createPoBatch: (body: PoBatchDto) => request<InventoryDoc<PoData>[]>('/inventory/po/batch', { method: 'POST', body: JSON.stringify(body) }),
  editPo: (id: string, body: PoDto) => request<InventoryDoc<PoData>>(`/inventory/po/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  cancelPo: (id: string, reason: string) => request<InventoryDoc<PoData>>(`/inventory/po/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  approvePo: (id: string, body: PoApprovalDto) => request<InventoryDoc<PoData>>(`/inventory/po/${id}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  closePo: (id: string) => request<InventoryDoc<PoData>>(`/inventory/po/${id}/close`, { method: 'POST' }),
  stockRecon: (body: StockReconDto) => request<{ ref: string; moves: StockMove[] }>('/stock/recon', { method: 'POST', body: JSON.stringify(body) }),
  createMaster: (kind: MasterKind, body: { data: unknown; status?: string }) =>
    request<MasterRecord>(`/master/${kind}`, { method: 'POST', body: JSON.stringify(body) }),
  updateMaster: (kind: MasterKind, id: string, body: { data?: unknown; status?: string }) =>
    request<MasterRecord>(`/master/${kind}/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  masterHistory: (kind: MasterKind, id: string) => request<MasterHistory>(`/master/${kind}/${id}/history`),
  deleteMaster: (kind: MasterKind, id: string) => requestVoid(`/master/${kind}/${id}`, { method: 'DELETE' }),
  uploadMasterFile: (file: File) =>
    request<MasterFile>(`/master-file?name=${encodeURIComponent(file.name)}`, {
      method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' },
    }),
  importMaster: (kind: MasterKind, rows: unknown[]) =>
    request<{ added: number; updated: number }>(`/master/${kind}/import`, { method: 'POST', body: JSON.stringify({ rows }) }),

  patchDesign: (id: string, body: unknown) =>
    request<Design>(`/designs/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  calculateDesign: (id: string) =>
    request<{ design: Design; options: StoredOptionDto[] }>(`/designs/${id}/calculate`, { method: 'POST' }),

  selectOption: (id: string, optionId: string) =>
    request<{ design: Design; options: StoredOptionDto[] }>(`/designs/${id}/select`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    }),

  // The approver is the signed-in account; the server does not accept a name.
  approve: (id: string) => request<Design>(`/designs/${id}/approve`, { method: 'POST', body: '{}' }),

  revise: (id: string) => request<Design>(`/designs/${id}/revise`, { method: 'POST' }),

  duplicateDesign: (id: string) => request<Design>(`/designs/${id}/duplicate`, { method: 'POST' }),

  archiveDesign: (id: string) => request<Design>(`/designs/${id}/archive`, { method: 'POST' }),

  restoreDesign: (id: string) => request<Design>(`/designs/${id}/restore`, { method: 'POST' }),

  deleteDesign: (id: string) => requestVoid(`/designs/${id}`, { method: 'DELETE' }),

  customers: () => request<Customer[]>('/customers'),

  updateCustomer: (id: string, body: unknown) =>
    request<Customer>(`/customers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  deleteCustomer: (id: string) => requestVoid(`/customers/${id}`, { method: 'DELETE' }),

  deleteGrade: (code: string) =>
    request<ReferenceData>(`/reference/grades/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  deleteGauge: (swg: number) =>
    request<ReferenceData>(`/reference/gauges/${swg}`, { method: 'DELETE' }),

  saveGrade: (code: string, body: unknown) =>
    request<ReferenceData>(`/reference/grades/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify(body) }),

  saveGauge: (swg: number, body: unknown) =>
    request<ReferenceData>(`/reference/gauges/${swg}`, { method: 'PUT', body: JSON.stringify(body) }),

  saveDies: (dies: unknown[]) =>
    request<ReferenceData>('/reference/dies', { method: 'PUT', body: JSON.stringify(dies) }),

  saveFluxBands: (bands: FluxBand[]) =>
    request<ReferenceData>('/reference/flux-bands', { method: 'PUT', body: JSON.stringify({ bands }) }),
  saveSlitWidths: (widths: number[]) =>
    request<ReferenceData>('/reference/slit-widths', { method: 'PUT', body: JSON.stringify({ widths }) }),

  saveCopperRate: (copperRatePerKg: number) =>
    request<ReferenceData>('/reference/rates', { method: 'PUT', body: JSON.stringify({ copperRatePerKg }) }),

  saveSetting: (key: string, value: number | boolean) =>
    request<{ settings: ProcessSettings; settingRows: SettingRow[] }>(`/reference/settings/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
};

/** A stored option as the API returns it - a RankedOption plus its row identity. */
export interface StoredOptionDto {
  id: string;
  designId: string;
  gradeCode: string;
  gradeLabel: string;
  swg: number;
  wireCombinationLabel?: string;
  bRawT: number;
  bUsedT: number;
  wasCapped: boolean;
  coreAreaCm2: number;
  coreWidthMm: number;
  orderedWidthMm: number;
  wireLengthM: number;
  coreWeightKg: number;
  copperWeightKg: number;
  coreCost: number | null;
  copperCost: number;
  totalCost: number | null;
  dieNo: string | null;
  isFeasible: boolean;
  infeasibleReasons: string[];
  isSelected: boolean;
  rank: number | null;
}
