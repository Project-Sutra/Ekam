import {
  YantraAuth,
  ByodStorage,
  VaultManager,
  ContentManifestItem,
  ExportFormat,
  ModelSpec,
  StorageProvider,
  WorkspaceConfig,
} from '@project-yantra/yantra-sdk';

export type SaarStage = 'shruti' | 'smaran' | 'mannan' | 'manthan';

export interface StageModelAssignment {
  shruti?: { labId: string; modelId: string };
  smaran?: { labId: string; modelId: string };
  mannan?: { labId: string; modelId: string };
  manthan?: { labId: string; modelId: string };
}

const STAGE_ASSIGNMENT_KEY = 'saar_stage_model_assignments_v2';

export const saarAuth = new YantraAuth({
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
  microsoftClientId: import.meta.env.VITE_MICROSOFT_CLIENT_ID || '',
  redirectUri: window.location.origin + window.location.pathname,
  adminEmails: (import.meta.env.VITE_ADMIN_EMAILS || '')
    .split(',')
    .map((e: string) => e.trim())
    .filter(Boolean),
});

export const saarStorage = new ByodStorage(saarAuth);

export const saarVault = new VaultManager(
  saarAuth,
  saarStorage,
  'https://project-yantra.github.io/yantra-kosh/catalog.json'
);

export function getActiveWorkspace(): WorkspaceConfig | null {
  return saarVault.getActiveWorkspace();
}

export function switchWorkspace(workspaceId: string): WorkspaceConfig | null {
  return saarVault.setActiveWorkspace(workspaceId);
}

export function loadStageAssignments(): StageModelAssignment {
  try {
    const raw = localStorage.getItem(STAGE_ASSIGNMENT_KEY);
    return raw ? (JSON.parse(raw) as StageModelAssignment) : {};
  } catch {
    return {};
  }
}

export function saveStageAssignments(assignments: StageModelAssignment): void {
  localStorage.setItem(STAGE_ASSIGNMENT_KEY, JSON.stringify(assignments));
}

export function getModelsForSaarStage(
  stage: SaarStage
): Array<{ labId: string; labName: string; model: ModelSpec }> {
  const capability = stage === 'shruti' ? 'transcription' : 'chat';
  const filtered = saarVault.getEnabledModelsForStage(capability);
  return filtered.length > 0 ? filtered : saarVault.getEnabledModelsForStage();
}

export async function runSaarStageInference(params: {
  stage: SaarStage;
  endpointPath: string;
  body: unknown;
}): Promise<Response> {
  const assignments = loadStageAssignments();
  const chosen = assignments[params.stage];
  if (!chosen) {
    throw new Error(`Select an active model for ${params.stage} in Workspace & Saar Settings first.`);
  }
  return saarVault.executeModelRequest({
    labId: chosen.labId,
    modelId: chosen.modelId,
    endpointPath: params.endpointPath,
    body: params.body,
  });
}

export async function exportSaarOutput(params: {
  title: string;
  content: string | Blob | ArrayBuffer;
  format: ExportFormat;
  provider?: StorageProvider;
}): Promise<{ fileName: string; provider: StorageProvider }> {
  const slug =
    params.title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'saar-note';

  const saved = await saarStorage.saveVaultOrFile(params.content, params.format, {
    purpose: 'export',
    preferredProvider: params.provider,
    suggestedFileName: slug,
  });
  return { fileName: saved.fileName, provider: saved.provider };
}

export async function saveSaarPrivateDraft(params: {
  id: string;
  title: string;
  stage: 'shruti' | 'smaran' | 'manan' | 'manthan';
  content: string;
  format?: ExportFormat;
}): Promise<ContentManifestItem> {
  return saarVault.savePrivateDraft(
    {
      id: params.id,
      title: params.title,
      stage: params.stage,
      fileName: `${params.stage}-${params.id}`,
      format: params.format || 'md',
    },
    params.content
  );
}

export async function publishSaarDraftToShared(
  draft: ContentManifestItem,
  content: string,
  sharedFolderId: string,
  targetProvider?: StorageProvider
): Promise<ContentManifestItem> {
  return saarVault.publishDraftToSharedFolder(draft, content, sharedFolderId, targetProvider);
}
```[cite: 15]

Commit **`VaultManager.ts`** to `Project-Yantra/yantra-sdk` first, then commit this **`saarSdkClient.ts`** to `Project-Sutra/Ekam`.
