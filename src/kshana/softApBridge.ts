import { KshanaClipMeta, KshanaIdentity, PairedKshanaDevice } from '../types/saar';

const DEFAULT_SOFTAP_URL = 'http://192.168.4.1';

export class KshanaSoftApBridge {
  private paired = new Map<string, PairedKshanaDevice>();

  constructor(initialDevices: PairedKshanaDevice[] = []) {
    for (const d of initialDevices) {
      this.paired.set(d.deviceId, d);
    }
  }

  isPaired(deviceId: string): boolean {
    return this.paired.has(deviceId);
  }

  async getIdentity(baseUrl = DEFAULT_SOFTAP_URL): Promise<KshanaIdentity> {
    const resp = await fetch(`${baseUrl}/identity`);
    if (!resp.ok) throw new Error(`Kshana /identity failed: ${resp.status}`);
    return resp.json();
  }

  async pairFromSaar(identity: KshanaIdentity, pairSecret: string, label?: string): Promise<PairedKshanaDevice> {
    const resp = await fetch(`${DEFAULT_SOFTAP_URL}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: identity.deviceId, pairSecret })
    });
    if (!resp.ok) throw new Error(`Kshana /pair failed: ${resp.status}`);
    const entry: PairedKshanaDevice = {
      deviceId: identity.deviceId,
      pairSecret,
      pairedAtIso: new Date().toISOString(),
      label
    };
    this.paired.set(entry.deviceId, entry);
    return entry;
  }

  async listClips(deviceId: string, baseUrl = DEFAULT_SOFTAP_URL): Promise<KshanaClipMeta[]> {
    if (!this.isPaired(deviceId)) {
      throw new Error(`Blocked manifest pull: ${deviceId} is not paired with this Saar vault.`);
    }
    const resp = await fetch(`${baseUrl}/manifest?deviceId=${encodeURIComponent(deviceId)}`);
    if (!resp.ok) throw new Error(`Kshana /manifest failed: ${resp.status}`);
    return resp.json();
  }

  async pullClipBytes(clipId: string, baseUrl = DEFAULT_SOFTAP_URL): Promise<ArrayBuffer> {
    const resp = await fetch(`${baseUrl}/clips/${encodeURIComponent(clipId)}`);
    if (!resp.ok) throw new Error(`Kshana /clips/${clipId} failed: ${resp.status}`);
    return resp.arrayBuffer();
  }

  async ackAndPurge(deviceId: string, syncedClipIds: string[], baseUrl = DEFAULT_SOFTAP_URL): Promise<void> {
    if (!this.isPaired(deviceId)) {
      throw new Error(`Blocked /ack: ${deviceId} is not paired with this Saar vault.`);
    }
    const resp = await fetch(`${baseUrl}/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, syncedClipIds, action: 'purge_synced_clips' })
    });
    if (!resp.ok) throw new Error(`Kshana /ack failed: ${resp.status}`);
  }
}
