import { SaarVaultState } from '../types/saar';

export interface CloudSyncResult {
  provider: 'local_snapshot' | 'google_drive_hook';
  syncedAtIso: string;
  itemCount: number;
  message: string;
}

export interface CloudVaultPort {
  pushSnapshot(state: SaarVaultState): Promise<CloudSyncResult>;
  pullSnapshot(): Promise<SaarVaultState | null>;
}

/**
 * Step-laddered common cloud hook.
 * Tier 1 keeps a clean local JSON backup slot; Tier 2 can attach Google Drive auth/file sync.
 */
export class CommonCloudVault implements CloudVaultPort {
  private memoryBackup: SaarVaultState | null = null;

  async pushSnapshot(state: SaarVaultState): Promise<CloudSyncResult> {
    this.memoryBackup = JSON.parse(JSON.stringify(state)) as SaarVaultState;
    const totalItems =
      state.audios.length +
      state.pdfs.length +
      state.shrutis.length +
      state.smarans.length +
      state.mannans.length;

    return {
      provider: 'local_snapshot',
      syncedAtIso: new Date().toISOString(),
      itemCount: totalItems,
      message: `Snapshot staged (${totalItems} items) via common cloud hook.`
    };
  }

  async pullSnapshot(): Promise<SaarVaultState | null> {
    return this.memoryBackup ? (JSON.parse(JSON.stringify(this.memoryBackup)) as SaarVaultState) : null;
  }
}
