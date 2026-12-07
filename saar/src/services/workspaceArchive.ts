import { ByodStorage } from '@project-yantra/yantra-sdk';
import { EMPTY_VAULT_STATE } from '../common/localStore';
import { SaarVaultState } from '../types/saar';
import { yantraAuth, yantraRegistry } from './yantra';

const ARCHIVE_MANIFEST_NAME = 'saar-workspace-archive';

const archiveStorage = new ByodStorage(yantraAuth);

function getActiveWorkspaceLocation() {
  const ws = yantraRegistry.getActiveWorkspace?.();
  if (!ws) return null;
  const loc = yantraRegistry.listStorageLocations?.().find((s) => s.id === ws.storageId);
  if (!loc) return null;
  return { ws, loc };
}

export function getActiveArchiveLabel(): string {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx) return 'Local Device';
  return `${ctx.ws.name} (${ctx.loc.provider} / ${ctx.loc.folderName})`;
}

/**
 * Loads the Workspace Archive manifest (tapes metadata + Shruti/Smaran/Mannan/PDFs)
 * from the active Workspace's BYOD folder (Google Drive / OneDrive).
 * Returns null if local-only or no remote manifest exists yet.
 */
export async function loadWorkspaceArchiveFromCloud(): Promise<SaarVaultState | null> {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx || ctx.loc.provider === 'local') return null;

  try {
    const picked = await archiveStorage.openVaultOrFile({
      purpose: 'content',
      preferredProvider: ctx.loc.provider,
      folderId: ctx.loc.folderId,
      folderName: ctx.loc.folderName,
      acceptFormats: ['json'],
      suggestedFileName: ARCHIVE_MANIFEST_NAME,
    } as Parameters<ByodStorage['openVaultOrFile']>[0]);

    if (!picked.contentText) return null;
    const parsed = JSON.parse(picked.contentText) as Partial<SaarVaultState>;
    return {
      audios: Array.isArray(parsed.audios) ? parsed.audios : [],
      shrutis: Array.isArray(parsed.shrutis) ? parsed.shrutis : [],
      smarans: Array.isArray(parsed.smarans) ? parsed.smarans : [],
      mannans: Array.isArray(parsed.mannans) ? parsed.mannans : [],
      pdfs: Array.isArray(parsed.pdfs) ? parsed.pdfs : [],
    };
  } catch {
    return null;
  }
}

/**
 * Saves the full Workspace Archive manifest to the active Workspace's BYOD folder.
 */
export async function saveWorkspaceArchiveToCloud(state: SaarVaultState): Promise<void> {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx || ctx.loc.provider === 'local') return;

  await archiveStorage.saveVaultOrFile(JSON.stringify(state, null, 2), 'json', {
    purpose: 'content',
    preferredProvider: ctx.loc.provider,
    folderId: ctx.loc.folderId,
    folderName: ctx.loc.folderName,
    suggestedFileName: ARCHIVE_MANIFEST_NAME,
  } as Parameters<ByodStorage['saveVaultOrFile']>[2]);
}

/**
 * Uploads a raw audio recording into the active Workspace's BYOD folder so it is
 * preserved across sessions and devices.
 */
export async function uploadAudioToWorkspaceArchive(
  audioId: string,
  blob: Blob,
  fileName: string
): Promise<{ fileId?: string; shareUrl?: string } | null> {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx || ctx.loc.provider === 'local') return null;

  const ext = (fileName.split('.').pop() || 'wav').toLowerCase();
  const format = ext === 'm4a' || ext === 'webm' || ext === 'wav' ? ext : 'wav';
  const saved = await archiveStorage.saveVaultOrFile(blob, format, {
    purpose: 'content',
    preferredProvider: ctx.loc.provider,
    folderId: ctx.loc.folderId,
    folderName: ctx.loc.folderName,
    suggestedFileName: `tape-${audioId}`,
  } as Parameters<ByodStorage['saveVaultOrFile']>[2]);

  return { fileId: saved.fileId, shareUrl: saved.shareUrl };
}

/**
 * Merges cloud Workspace Archive with local state (cloud takes precedence for matching IDs,
 * local-only items are preserved without data loss).
 */
export function mergeArchiveStates(
  cloud: SaarVaultState | null,
  local: SaarVaultState
): SaarVaultState {
  if (!cloud) return local || EMPTY_VAULT_STATE;
  const mergeById = <T extends { id: string }>(primary: T[], secondary: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of secondary) map.set(item.id, item);
    for (const item of primary) map.set(item.id, item);
    return Array.from(map.values());
  };
  return {
    audios: mergeById(cloud.audios, local.audios),
    shrutis: mergeById(cloud.shrutis, local.shrutis),
    smarans: mergeById(cloud.smarans, local.smarans),
    mannans: mergeById(cloud.mannans, local.mannans),
    pdfs: mergeById(cloud.pdfs, local.pdfs),
  };
}
