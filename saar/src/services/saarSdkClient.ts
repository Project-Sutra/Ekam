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
  translation?: { labId: string; modelId: string };
}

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
  return (saarVault.getStageAssignments() as StageModelAssignment) || {};
}

export function saveStageAssignments(assignments: StageModelAssignment): void {
  saarVault.setStageAssignments(
    assignments as Record<string, { labId: string; modelId: string }>
  );
  void saarVault.pushWorkspacesToCloud().catch(() => {});
}

/**
 * Strict Selected ∩ Keyed models for a Saar stage.
 * Unkeyed or unselected models are excluded.
 */
export function getModelsForSaarStage(
  stage: SaarStage
): Array<{ labId: string; labName: string; model: ModelSpec }> {
  const capability = stage === 'shruti' ? 'transcription' : 'chat';
  return saarVault.getEnabledModelsForStage(capability);
}

export async function runSaarStageInference(params: {
  stage: SaarStage;
  endpointPath: string;
  body: unknown;
}): Promise<Response> {
  const assignments = loadStageAssignments();
  const chosen = assignments[params.stage];
  if (!chosen) {
    throw new Error(`Select an active model for ${params.stage} in Keys → Process Allocation first.`);
  }
  const check = saarVault.isModelRunnable(chosen.modelId);
  if (!check.ok) {
    throw new Error(check.message || `Model ${chosen.modelId} cannot run.`);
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
