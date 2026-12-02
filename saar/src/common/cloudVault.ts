import { saveAndShareMindmapFile } from '../export/mindmapExporter';
import { SaarVaultState } from '../types/saar';
import {
  backupVaultToGoogleDrive,
  buildVaultBackupJson,
  loadEcosystemSyncConfig,
  restoreVaultFromGoogleDrive
} from './ecosystemSync';

export interface CloudSyncResult {
  ok: boolean;
  message: string;
}

export class CommonCloudVault {
  async pushSnapshot(vault: SaarVaultState): Promise<CloudSyncResult> {
    const cfg = loadEcosystemSyncConfig();
    if (cfg.googleOAuthClientId.trim()) {
      try {
        const msg = await backupVaultToGoogleDrive(vault, cfg.googleOAuthClientId);
        return { ok: true, message: msg };
      } catch (err) {
        return {
          ok: false,
          message: `Error: ${err instanceof Error ? err.message : 'Google Drive push failed'}`
        };
      }
    }

    // Zero-config fallback: package Vault JSON and invoke native Android Share Sheet (Save to Drive / Files)
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const json = buildVaultBackupJson(vault);
      const res = await saveAndShareMindmapFile(
        `saar-vault-${stamp}.saar-vault.json`,
        json,
        'application/json'
      );
      return {
        ok: true,
        message: `${res} (Tip: add Google OAuth Client ID in Keys for 1-tap silent Drive API sync).`
      };
    } catch (err) {
      return {
        ok: false,
        message: `Error: ${err instanceof Error ? err.message : 'Cloud snapshot failed'}`
      };
    }
  }

  async pullSnapshot(
    currentVault: SaarVaultState
  ): Promise<{ ok: boolean; vault: SaarVaultState; message: string }> {
    const cfg = loadEcosystemSyncConfig();
    if (!cfg.googleOAuthClientId.trim()) {
      return {
        ok: false,
        vault: currentVault,
        message: 'Error: Enter your Google OAuth Client ID in Keys to pull from Google Drive.'
      };
    }
    try {
      const res = await restoreVaultFromGoogleDrive(currentVault, cfg.googleOAuthClientId);
      return { ok: true, vault: res.merged, message: res.message };
    } catch (err) {
      return {
        ok: false,
        vault: currentVault,
        message: `Error: ${err instanceof Error ? err.message : 'Google Drive pull failed'}`
      };
    }
  }
}
