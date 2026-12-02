import React, { useEffect, useMemo, useState } from 'react';
import {
  evaluateKshanStorageRag,
  formatBytesCompact,
  StorageRagStatus
} from '../common/storageMonitor';
import {
  acknowledgeKshanImportedClips,
  checkKshanClipDuplicate,
  fetchKshanClipFile,
  KshanClipMeta,
  KshanManifest,
  KshanSyncRow,
  probeKshanDevice
} from '../kshan/kshanProtocol';
import { AudioRecordItem, PostureMode } from '../types/saar';

interface KshanSyncSheetProps {
  isOpen: boolean;
  onClose: () => void;
  vaultAudios: AudioRecordItem[];
  vaultRag: StorageRagStatus;
  pushedManifest: KshanManifest | null;
  onImportVerifiedFile: (file: File, posture: PostureMode, kshanClipId: string) => Promise<boolean>;
  onStatusMessage: (msg: string) => void;
  onLinkStateChanged: (manifest: KshanManifest) => void;
}

const POSTURE_CYCLE: PostureMode[] = ['swayam', 'samwad', 'vyakhya'];

function inferInitialPosture(clip: KshanClipMeta): {
  posture: PostureMode;
  confidence: 'high' | 'medium' | 'low';
} {
  if (clip.devicePostureTag) {
    return { posture: clip.devicePostureTag, confidence: 'high' };
  }
  const lower = clip.fileName.toLowerCase();
  if (/(samwad|meeting|call|sync|chat|discussion)/.test(lower)) {
    return { posture: 'samwad', confidence: 'medium' };
  }
  if (/(vyakhya|lecture|talk|keynote|podcast)/.test(lower)) {
    return { posture: 'vyakhya', confidence: 'medium' };
  }
  return { posture: 'swayam', confidence: 'low' };
}

export const KshanSyncSheet: React.FC<KshanSyncSheetProps> = ({
  isOpen,
  onClose,
  vaultAudios,
  vaultRag,
  pushedManifest,
  onImportVerifiedFile,
  onStatusMessage,
  onLinkStateChanged
}) => {
  const [manifest, setManifest] = useState<KshanManifest | null>(pushedManifest);
  const [rows, setRows] = useState<KshanSyncRow[]>([]);
  const [filterNewOnly, setFilterNewOnly] = useState<boolean>(false);
  const [freeKshanAfterImport, setFreeKshanAfterImport] = useState<boolean>(false); // Default OFF
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isTransferring, setIsTransferring] = useState<boolean>(false);
  const [useSimulator, setUseSimulator] = useState<boolean>(false);

  const hydrateManifest = (m: KshanManifest) => {
    setManifest(m);
    onLinkStateChanged(m);
    const builtRows: KshanSyncRow[] = m.clips.map((clip) => {
      const dup = checkKshanClipDuplicate(clip, vaultAudios);
      const inferred = inferInitialPosture(clip);
      return {
        ...clip,
        duplicateStatus: dup,
        detectedPosture: inferred.posture,
        postureConfidence: inferred.confidence,
        selected: dup === 'new'
      };
    });
    setRows(builtRows);
  };

  const scanDevice = async (simFallback: boolean) => {
    setIsScanning(true);
    try {
      const found = await probeKshanDevice(simFallback);
      hydrateManifest(found);
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (pushedManifest) {
      hydrateManifest(pushedManifest);
      return;
    }
    scanDevice(useSimulator);
  }, [isOpen, pushedManifest]);

  // Re-evaluate duplicate badges if vault changes while drawer is open
  useEffect(() => {
    if (!manifest) return;
    setRows((prev) =>
      prev.map((r) => {
        const dup = checkKshanClipDuplicate(r, vaultAudios);
        return {
          ...r,
          duplicateStatus: dup,
          selected: dup === 'new' ? r.selected : false
        };
      })
    );
  }, [vaultAudios.length]);

  const kshanRag = useMemo(
    () =>
      evaluateKshanStorageRag(
        manifest?.flashUsedBytes ?? 0,
        manifest?.flashUsableBytes
      ),
    [manifest]
  );

  if (!isOpen) return null;

  const visibleRows = filterNewOnly
    ? rows.filter((r) => r.duplicateStatus === 'new')
    : rows;

  const selectedRows = rows.filter((r) => r.selected && r.duplicateStatus === 'new');
  const selectedTotalBytes = selectedRows.reduce((acc, r) => acc + r.sizeBytes, 0);
  const wouldBreachVault =
    vaultRag.usedBytes + selectedTotalBytes > vaultRag.limitBytes;

  const toggleRow = (clipId: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.clipId === clipId && r.duplicateStatus === 'new'
          ? { ...r, selected: !r.selected }
          : r
      )
    );
  };

  const cycleRowPosture = (clipId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRows((prev) =>
      prev.map((r) => {
        if (r.clipId !== clipId) return r;
        const idx = POSTURE_CYCLE.indexOf(r.detectedPosture);
        const nextPosture = POSTURE_CYCLE[(idx + 1) % POSTURE_CYCLE.length];
        return { ...r, detectedPosture: nextPosture, postureConfidence: 'high' };
      })
    );
  };

  const handleImportSelected = async () => {
    if (selectedRows.length === 0 || isTransferring) return;
    if (wouldBreachVault) {
      onStatusMessage(
        'Error: Vault storage limit would be exceeded. Purge distilled audio in Keys or deselect clips.'
      );
      return;
    }

    setIsTransferring(true);
    let importedCount = 0;
    const importedClipIds: string[] = [];

    try {
      for (let i = 0; i < selectedRows.length; i++) {
        const item = selectedRows[i];
        onStatusMessage(
          `KSHAN SYNC (${i + 1}/${selectedRows.length}): Pulling & verifying ${item.fileName}...`
        );
        const file = await fetchKshanClipFile(item, item.detectedPosture);
        const ok = await onImportVerifiedFile(file, item.detectedPosture, item.clipId);
        if (ok) {
          importedCount++;
          importedClipIds.push(item.clipId);
        }
      }

      if (freeKshanAfterImport && importedClipIds.length > 0 && manifest) {
        await acknowledgeKshanImportedClips(manifest.endpointUrl, importedClipIds);
        const freedOnDevice = selectedRows
          .filter((r) => importedClipIds.includes(r.clipId))
          .reduce((sum, r) => sum + r.sizeBytes, 0);
        setManifest({
          ...manifest,
          flashUsedBytes: Math.max(0, manifest.flashUsedBytes - freedOnDevice),
          clips: manifest.clips.filter((c) => !importedClipIds.includes(c.clipId))
        });
      }

      onStatusMessage(
        `KSHAN SYNC COMPLETE: Imported ${importedCount}/${selectedRows.length} verified clip${
          importedCount === 1 ? '' : 's'
        }.`
      );
      if (importedCount > 0) {
        onClose();
      }
    } catch (err) {
      onStatusMessage(
        `Error: ${err instanceof Error ? err.message : 'Kshan transfer interrupted'}`
      );
    } finally {
      setIsTransferring(false);
    }
  };

  const linkLabel =
    manifest?.linkState === 'connected'
      ? 'CONNECTED'
      : manifest?.linkState === 'simulated'
      ? 'SIMULATED DEVICE'
      : 'NOT DETECTED';

  return (
    <div className="saar-modal-backdrop" onClick={onClose}>
      <div
        className="saar-sync-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Kshan Device Transfer"
      >
        <div className="saar-sync-head">
          <div>
            <div className="saar-deck-heading" style={{ marginBottom: 4 }}>
              <span>KSHAN ↔ SAAR BRIDGE · {pushedManifest ? 'INCOMING PUSH' : 'DEVICE PULL'}</span>
            </div>
            <h2 className="saar-paper-title" style={{ fontSize: 21 }}>
              {manifest?.deviceName || 'Kshan Field Recorder'}
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`saar-link-pill is-${manifest?.linkState || 'disconnected'}`}>
              <i />
              {linkLabel}
            </span>
            <button className="saar-btn saar-btn-sm" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {/* Dual RAG Storage Meters (Kshan Flash + Saar Vault) */}
        <div className="saar-rag-grid">
          <div className="saar-rag-card">
            <div className="saar-rag-top">
              <span>KSHAN FLASH (16MB)</span>
              <span className={`saar-rag-badge is-${kshanRag.level}`}>
                {kshanRag.level.toUpperCase()} · {kshanRag.percent}%
              </span>
            </div>
            <div className="saar-rag-bar">
              <div
                className={`saar-rag-fill is-${kshanRag.level}`}
                style={{ width: `${kshanRag.percent}%` }}
              />
            </div>
            <div className="saar-rag-sub">
              {kshanRag.label} used {kshanRag.level !== 'green' ? '· Ring buffer filling' : ''}
            </div>
          </div>

          <div className="saar-rag-card">
            <div className="saar-rag-top">
              <span>SAAR VAULT</span>
              <span className={`saar-rag-badge is-${vaultRag.level}`}>
                {vaultRag.level.toUpperCase()} · {vaultRag.percent}%
              </span>
            </div>
            <div className="saar-rag-bar">
              <div
                className={`saar-rag-fill is-${vaultRag.level}`}
                style={{ width: `${vaultRag.percent}%` }}
              />
            </div>
            <div className="saar-rag-sub">
              {vaultRag.label}
              {selectedTotalBytes > 0 ? ` (+${formatBytesCompact(selectedTotalBytes)} selected)` : ''}
            </div>
          </div>
        </div>

        {/* Zero-config scan / simulator bar */}
        <div className="saar-sync-toolbar">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className="saar-btn saar-btn-sm"
              onClick={() => scanDevice(useSimulator)}
              disabled={isScanning || isTransferring}
            >
              {isScanning ? 'Scanning...' : '↻ Rescan Link'}
            </button>

            {manifest?.linkState !== 'connected' && (
              <button
                className={`saar-btn saar-btn-sm ${useSimulator ? 'saar-btn-terracotta' : ''}`}
                onClick={() => {
                  const next = !useSimulator;
                  setUseSimulator(next);
                  scanDevice(next);
                }}
              >
                {useSimulator ? '● Simulated Kshan Active' : 'Simulate Kshan Device'}
              </button>
            )}
          </div>

          <label className="saar-sync-check">
            <input
              type="checkbox"
              checked={filterNewOnly}
              onChange={(e) => setFilterNewOnly(e.target.checked)}
            />
            <span>New only ({rows.filter((r) => r.duplicateStatus === 'new').length})</span>
          </label>
        </div>

        {/* Clip list with duplicate status + pre-transfer posture badge */}
        <div className="saar-sync-list">
          {visibleRows.length === 0 ? (
            <div className="saar-sync-empty">
              {manifest?.linkState === 'disconnected' ? (
                <>
                  <strong>Kshan not detected on local link.</strong>
                  <span>
                    Power on Kshan near your phone (auto-discovers without Wi-Fi setup) or tap{' '}
                    <strong>Simulate Kshan Device</strong> above to test transfer &amp; validation.
                  </span>
                </>
              ) : (
                <span>No matching clips on Kshan.</span>
              )}
            </div>
          ) : (
            visibleRows.map((row) => {
              const isNew = row.duplicateStatus === 'new';
              return (
                <div
                  key={row.clipId}
                  className={`saar-sync-row ${row.selected ? 'is-selected' : ''} ${
                    !isNew ? 'is-disabled' : ''
                  }`}
                  onClick={() => isNew && toggleRow(row.clipId)}
                >
                  <input
                    type="checkbox"
                    checked={row.selected}
                    disabled={!isNew}
                    onChange={() => toggleRow(row.clipId)}
                  />

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="saar-tape-title">{row.title}</div>
                    <div className="saar-tape-meta">
                      {row.durationSec}s · {formatBytesCompact(row.sizeBytes)} ·{' '}
                      {new Date(row.recordedAtIso).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </div>
                  </div>

                  <div className="saar-sync-pills">
                    <button
                      type="button"
                      className="saar-tag"
                      onClick={(e) => cycleRowPosture(row.clipId, e)}
                      title="Tap to change detected posture before transfer"
                    >
                      {row.detectedPosture.toUpperCase()} ▾
                    </button>

                    <span className={`saar-dup-pill is-${row.duplicateStatus}`}>
                      {row.duplicateStatus === 'new'
                        ? 'NEW'
                        : row.duplicateStatus === 'in_vault'
                        ? 'IN VAULT'
                        : 'INVALID'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer controls */}
        <div className="saar-sync-footer">
          <label className="saar-sync-check" title="Off by default: keeps recordings on Kshan until overwritten by ring buffer">
            <input
              type="checkbox"
              checked={freeKshanAfterImport}
              onChange={(e) => setFreeKshanAfterImport(e.target.checked)}
            />
            <span>Free space on Kshan after verified import</span>
          </label>

          <button
            className="saar-btn saar-btn-terracotta"
            disabled={selectedRows.length === 0 || isTransferring || wouldBreachVault}
            onClick={handleImportSelected}
          >
            {isTransferring
              ? 'Verifying & Importing...'
              : wouldBreachVault
              ? 'Vault Cap Exceeded'
              : `Import Selected (${selectedRows.length})`}
          </button>
        </div>
      </div>
    </div>
  );
};
