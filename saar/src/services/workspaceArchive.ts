import { ByodStorage } from '@project-yantra/yantra-sdk';
import { EMPTY_VAULT_STATE } from '../common/localStore';
import { AudioRecordItem, SaarVaultState } from '../types/saar';
import { yantraAuth, yantraRegistry } from './yantra';

const ARCHIVE_MANIFEST_NAME = 'saar-workspace-archive';

const archiveStorage = new ByodStorage(yantraAuth);

function isExcludedVaultOrInviteFile(name?: string): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return (
    lower.endsWith('.yantra-vault') ||
    lower.endsWith('.yantra-invite') ||
    lower.includes('.yantra-vault.') ||
    lower.includes('.yantra-invite.')
  );
}

function sanitizeAudioItems(items?: AudioRecordItem[]): AudioRecordItem[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => !isExcludedVaultOrInviteFile(item?.title));
}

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

function getLeafFolderName(folderName?: string): string | undefined {
  if (!folderName) return undefined;
  const leaf = folderName
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== 'my drive')
    .pop();
  return leaf || undefined;
}

async function discoverGoogleDriveAudioFiles(folderId?: string, folderName?: string): Promise<AudioRecordItem[]> {
  const token =
    yantraAuth.getCloudAccessToken?.('google-drive') || yantraAuth.getSession()?.accessToken;
  if (!token) return [];
  try {
    let targetFolderId = folderId;
    const leafName = getLeafFolderName(folderName);
    if (!targetFolderId && leafName) {
      const fq = encodeURIComponent(
        `trashed = false and mimeType = 'application/vnd.google-apps.folder' and name = '${leafName.replace(/'/g, "\\'")}'`
      );
      const fres = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${fq}&fields=files(id)&pageSize=1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (fres.ok) {
        const fdata = (await fres.json()) as { files?: Array<{ id: string }> };
        targetFolderId = fdata.files?.[0]?.id;
      }
    }
    if (!targetFolderId) return [];

    const q = encodeURIComponent(
      `trashed = false and '${targetFolderId}' in parents and not name contains '.yantra-vault' and not name contains '.yantra-invite' and (mimeType contains 'audio/' or name contains '.wav' or name contains '.m4a' or name contains '.webm' or name contains '.mp3')`
    );
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,size,modifiedTime)&pageSize=50`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      files?: Array<{ id: string; name: string; mimeType?: string; size?: string; modifiedTime?: string }>;
    };
    return (data.files || [])
      .filter((f) => !isExcludedVaultOrInviteFile(f.name))
      .map((f) => ({
        id: `gdrive_${f.id}`,
        title: f.name,
        posture: 'swayam',
        sourceKind: 'upload',
        mimeType: f.mimeType || 'audio/wav',
        sizeBytes: Number(f.size || 0),
        storagePath: '',
        createdAtIso: f.modifiedTime || new Date().toISOString(),
      })) as unknown as AudioRecordItem[];
  } catch {
    return [];
  }
}

/**
 * Loads the plaintext Workspace Archive manifest (tapes metadata + Shruti/Smaran/Mannan/PDFs)
 * from the active Workspace's BYOD folder (Google Drive / OneDrive).
 * No passphrase is required because API keys live separately in the encrypted Ecosystem Key Vault.
 */
export async function loadWorkspaceArchiveFromCloud(): Promise<SaarVaultState | null> {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx || ctx.loc.provider === 'local') return null;

  let manifestState: SaarVaultState | null = null;
  try {
    const picked = await archiveStorage.openVaultOrFile({
      purpose: 'content',
      preferredProvider: ctx.loc.provider,
      folderId: ctx.loc.folderId,
      folderName: ctx.loc.folderName,
      acceptFormats: ['json'],
      suggestedFileName: ARCHIVE_MANIFEST_NAME,
    });

    if (picked.contentText) {
      const parsed = JSON.parse(picked.contentText) as Partial<SaarVaultState>;
      manifestState = {
        audios: sanitizeAudioItems(parsed.audios),
        shrutis: Array.isArray(parsed.shrutis) ? parsed.shrutis : [],
        smarans: Array.isArray(parsed.smarans) ? parsed.smarans : [],
        mannans: Array.isArray(parsed.mannans) ? parsed.mannans : [],
        pdfs: Array.isArray(parsed.pdfs) ? parsed.pdfs : [],
      };
    }
  } catch {
    manifestState = null;
  }

  if (ctx.loc.provider === 'google-drive') {
    const discovered = await discoverGoogleDriveAudioFiles(ctx.loc.folderId, ctx.loc.folderName);
    if (discovered.length > 0) {
      const base = manifestState || { ...EMPTY_VAULT_STATE };
      const existingTitles = new Set(base.audios.map((a) => a.title));
      const newOnes = discovered.filter((d) => !existingTitles.has(d.title));
      return { ...base, audios: sanitizeAudioItems([...base.audios, ...newOnes]) };
    }
  }

  return manifestState;
}

/**
 * Saves the plaintext Workspace Archive manifest to the active Workspace's BYOD folder.
 */
export async function saveWorkspaceArchiveToCloud(state: SaarVaultState): Promise<void> {
  const ctx = getActiveWorkspaceLocation();
  if (!ctx || ctx.loc.provider === 'local') return;

  const cleanState: SaarVaultState = {
    ...state,
    audios: sanitizeAudioItems(state.audios),
  };

  await archiveStorage.saveVaultOrFile(JSON.stringify(cleanState, null, 2), 'json', {
    purpose: 'content',
    preferredProvider: ctx.loc.provider,
    folderId: ctx.loc.folderId,
    folderName: ctx.loc.folderName,
    suggestedFileName: ARCHIVE_MANIFEST_NAME,
  });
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
  });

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
  if (!cloud) {
    return local ? { ...local, audios: sanitizeAudioItems(local.audios) } : EMPTY_VAULT_STATE;
  }
  const mergeById = <T extends { id: string }>(primary: T[], secondary: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of secondary) map.set(item.id, item);
    for (const item of primary) map.set(item.id, item);
    return Array.from(map.values());
  };
  return {
    audios: sanitizeAudioItems(mergeById(cloud.audios, local.audios)),
    shrutis: mergeById(cloud.shrutis, local.shrutis),
    smarans: mergeById(cloud.smarans, local.smarans),
    mannans: mergeById(cloud.mannans, local.mannans),
    pdfs: mergeById(cloud.pdfs, local.pdfs),
  };
}
