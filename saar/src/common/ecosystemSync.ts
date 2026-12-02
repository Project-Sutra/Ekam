import { buildMindmapTree, exportSutramandalJson } from '../export/mindmapExporter';
import { SaarVaultState } from '../types/saar';

export interface EcosystemSyncConfig {
  googleOAuthClientId: string;
  sutramandalUrl: string;
}

const ECOSYSTEM_CFG_KEY = 'saar_ecosystem_sync_cfg_v1';
const GDRIVE_TOKEN_KEY = 'saar_gdrive_access_token_v1';

export function loadEcosystemSyncConfig(): EcosystemSyncConfig {
  try {
    const raw = window.localStorage.getItem(ECOSYSTEM_CFG_KEY);
    if (!raw) {
      return {
        googleOAuthClientId: '',
        sutramandalUrl: 'https://sutramandal.netlify.app'
      };
    }
    const parsed = JSON.parse(raw) as Partial<EcosystemSyncConfig>;
    return {
      googleOAuthClientId: parsed.googleOAuthClientId || '',
      sutramandalUrl: parsed.sutramandalUrl || 'https://sutramandal.netlify.app'
    };
  } catch {
    return {
      googleOAuthClientId: '',
      sutramandalUrl: 'https://sutramandal.netlify.app'
    };
  }
}

export function saveEcosystemSyncConfig(cfg: EcosystemSyncConfig): void {
  try {
    window.localStorage.setItem(ECOSYSTEM_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

/**
 * Exports a portable JSON backup of the entire Saar Vault (metadata, Shruti, Smaran, Mannan, PDFs).
 */
export function buildVaultBackupJson(vault: SaarVaultState): string {
  return JSON.stringify(
    {
      schema: 'saar.vault.backup',
      schemaVersion: '1.0',
      exportedAtIso: new Date().toISOString(),
      vault
    },
    null,
    2
  );
}

/**
 * Parses and merges an imported Saar Vault backup JSON without duplicating existing artifacts.
 */
export function mergeVaultBackupJson(
  current: SaarVaultState,
  rawJson: string
): { merged: SaarVaultState; addedCount: number } {
  const parsed = JSON.parse(rawJson) as { vault?: Partial<SaarVaultState> } & Partial<SaarVaultState>;
  const incoming: Partial<SaarVaultState> = parsed.vault ?? parsed;

  const mergeById = <T extends { id: string }>(existingList: T[], newList?: T[]): T[] => {
    if (!Array.isArray(newList)) return existingList;
    const seen = new Set(existingList.map((x) => x.id));
    const additions = newList.filter((item) => item && typeof item.id === 'string' && !seen.has(item.id));
    return [...additions, ...existingList];
  };

  const audios = mergeById(current.audios, incoming.audios);
  const shrutis = mergeById(current.shrutis, incoming.shrutis);
  const smarans = mergeById(current.smarans, incoming.smarans);
  const mannans = mergeById(current.mannans, incoming.mannans);
  const pdfs = mergeById(current.pdfs, incoming.pdfs);

  const addedCount =
    audios.length -
    current.audios.length +
    (shrutis.length - current.shrutis.length) +
    (smarans.length - current.smarans.length) +
    (mannans.length - current.mannans.length) +
    (pdfs.length - current.pdfs.length);

  return {
    merged: { audios, shrutis, smarans, mannans, pdfs },
    addedCount
  };
}

/**
 * Requests a Google Drive OAuth access token via Google Identity Services (works with personal Gmail,
 * zero Google Workspace required) and uploads saar-vault-backup.json to Google Drive.
 */
export async function backupVaultToGoogleDrive(
  vault: SaarVaultState,
  clientId: string
): Promise<string> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new Error('Enter your Google OAuth Client ID in Keys first, or use Local Snapshot Backup.');
  }

  const token = await requestGoogleDriveToken(trimmedId);
  const payload = buildVaultBackupJson(vault);
  const fileName = 'saar-vault-backup.json';

  // Search for existing backup file in user's Google Drive
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `name='${fileName}' and trashed=false`
    )}&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  if (!searchRes.ok) {
    throw new Error(`Google Drive lookup failed (${searchRes.status}).`);
  }
  const searchJson = (await searchRes.json()) as { files?: Array<{ id: string }> };
  const existingId = searchJson.files?.[0]?.id;

  const metadata = {
    name: fileName,
    mimeType: 'application/json'
  };
  const boundary = 'saar_drive_boundary_7f9a';
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    payload,
    `--${boundary}--`
  ].join('\r\n');

  const uploadUrl = existingId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const uploadRes = await fetch(uploadUrl, {
    method: existingId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body: multipartBody
  });

  if (!uploadRes.ok) {
    throw new Error(`Google Drive upload failed (${uploadRes.status}).`);
  }

  return `GOOGLE DRIVE SYNCED: Backed up ${vault.audios.length} tapes & ${vault.mannans.length} syntheses.`;
}

export async function restoreVaultFromGoogleDrive(
  currentVault: SaarVaultState,
  clientId: string
): Promise<{ merged: SaarVaultState; message: string }> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new Error('Enter your Google OAuth Client ID in Keys first.');
  }

  const token = await requestGoogleDriveToken(trimmedId);
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      "name='saar-vault-backup.json' and trashed=false"
    )}&fields=files(id,name,modifiedTime)`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  if (!searchRes.ok) {
    throw new Error(`Google Drive search failed (${searchRes.status}).`);
  }
  const searchJson = (await searchRes.json()) as { files?: Array<{ id: string }> };
  const fileId = searchJson.files?.[0]?.id;
  if (!fileId) {
    throw new Error('No saar-vault-backup.json found in Google Drive yet.');
  }

  const dlRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  if (!dlRes.ok) {
    throw new Error(`Google Drive download failed (${dlRes.status}).`);
  }

  const rawText = await dlRes.text();
  const { merged, addedCount } = mergeVaultBackupJson(currentVault, rawText);
  return {
    merged,
    message: `GOOGLE DRIVE RESTORED: Merged ${addedCount} new item(s) into Vault.`
  };
}

function requestGoogleDriveToken(clientId: string): Promise<string> {
  const cached = window.sessionStorage.getItem(GDRIVE_TOKEN_KEY);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve, reject) => {
    const existingGoogle = (
      window as unknown as {
        google?: {
          accounts?: {
            oauth2?: {
              initTokenClient: (cfg: {
                client_id: string;
                scope: string;
                callback: (resp: { access_token?: string; error?: string }) => void;
              }) => { requestAccessToken: () => void };
            };
          };
        };
      }
    ).google;

    const triggerFlow = () => {
      const g = (
        window as unknown as {
          google?: {
            accounts?: {
              oauth2?: {
                initTokenClient: (cfg: {
                  client_id: string;
                  scope: string;
                  callback: (resp: { access_token?: string; error?: string }) => void;
                }) => { requestAccessToken: () => void };
              };
            };
          };
        }
      ).google;

      if (!g?.accounts?.oauth2) {
        reject(new Error('Google Identity script unavailable offline. Use Local Snapshot Backup.'));
        return;
      }

      const client = g.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (resp) => {
          if (resp.access_token) {
            window.sessionStorage.setItem(GDRIVE_TOKEN_KEY, resp.access_token);
            resolve(resp.access_token);
          } else {
            reject(new Error(resp.error || 'Google Drive sign-in cancelled.'));
          }
        }
      });
      client.requestAccessToken();
    };

    if (existingGoogle?.accounts?.oauth2) {
      triggerFlow();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = triggerFlow;
    script.onerror = () =>
      reject(new Error('Could not load Google sign-in SDK. Check network or use Local Backup.'));
    document.head.appendChild(script);
  });
}

/**
 * Direct Sutramandal Ecosystem Handoff:
 * Packages any Saar distillation into a Sutramandal mindmap payload, copies it to clipboard,
 * and opens Sutramandal with the payload hash ready for 1-click canvas import.
 */
export async function handoffToSutramandal(
  title: string,
  markdown: string,
  stage: 'shruti' | 'smaran' | 'mannan',
  sutramandalBaseUrl: string
): Promise<string> {
  const doc = buildMindmapTree(title, markdown, stage);
  const jsonStr = exportSutramandalJson(doc);

  try {
    await navigator.clipboard?.writeText(jsonStr);
  } catch {
    // clipboard may require user gesture on some WebViews
  }

  const cleanBase = (sutramandalBaseUrl || 'https://sutramandal.netlify.app').replace(/\/+$/, '');
  const encoded = encodeURIComponent(jsonStr);
  // Keep URL hash safe for mobile browsers (< 16 KB); larger trees still transfer via clipboard
  if (encoded.length <= 14000) {
    window.open(`${cleanBase}/#saar_import=${encoded}`, '_blank', 'noopener,noreferrer');
    return `SENT TO SUTRAMANDAL: "${title}" (opened + copied to clipboard).`;
  }

  window.open(cleanBase, '_blank', 'noopener,noreferrer');
  return `SUTRAMANDAL OPENED: Large map copied to clipboard — paste inside Sutramandal.`;
}
