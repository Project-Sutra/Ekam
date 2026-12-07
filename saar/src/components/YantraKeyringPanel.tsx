import React, { useEffect, useState } from 'react';
import {
  ApiProtocol,
  ModelRegistryPanel,
  ModelSpec,
  StorageProvider,
  VaultPanel,
} from '@project-yantra/yantra-sdk';
import {
  getActiveWorkspace,
  getModelsForSaarStage,
  saarAuth,
  saarVault,
  SaarStage,
  saveStageAssignments,
  StageModelAssignment,
} from '../services/saarSdkClient';

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
  onSwitchWorkspace?: () => void;
}

interface StageOptionItem {
  labId: string;
  labName: string;
  model: ModelSpec;
}

interface DriveFolderItem {
  id: string;
  name: string;
}

type ConsoleTab = 'registry' | 'keys' | 'routing';
type VaultActionPanel = 'none' | 'new' | 'open' | 'save';

const STAGES: Array<{ key: SaarStage; label: string; hint: string }> = [
  { key: 'shruti', label: 'Shruti (Capture & Transcription)', hint: 'Speech-to-text and audio intake' },
  { key: 'smaran', label: 'Smaran (Structuring & Recall)', hint: 'Clean notes, tags, and summaries' },
  { key: 'mannan', label: 'Mannan (Deep Reflection)', hint: 'Synthesis, patterns, and insights' },
  { key: 'manthan', label: 'Manthan (Group Churn & Synthesis)', hint: 'Collaborative synthesis across shared tapes' },
];

const STORAGE_TARGETS: Array<{ value: StorageProvider; label: string }> = [
  { value: 'google-drive', label: 'Google Drive' },
  { value: 'onedrive', label: 'Microsoft OneDrive' },
  { value: 'local', label: 'Local Device File' },
];

export const YantraKeyringPanel: React.FC<YantraKeyringPanelProps> = ({
  onVaultChange,
  onSwitchWorkspace,
}) => {
  // Sequence: 1. Model Registry -> 2. API Keys -> 3. Process Allocation
  const [activeConsoleTab, setActiveConsoleTab] = useState<ConsoleTab>('registry');
  const [assignments, setAssignments] = useState<StageModelAssignment>(() =>
    (saarVault.getStageAssignments?.() as StageModelAssignment) || {}
  );
  const [routingFeedback, setRoutingFeedback] = useState('');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [versionTick, setVersionTick] = useState(0);

  // Persistent Key Vault Bar state (New / Open / Save + Nested Drive Folder Picker)
  const initialVaultCfg = saarVault.getKeyVaultStorageConfig?.() || {
    provider: (saarAuth.getDefaultStorageProvider() || 'local') as StorageProvider,
    folderName: 'YantraVault',
    fileName: 'my-key-vault',
  };
  const [vaultAction, setVaultAction] = useState<VaultActionPanel>('none');
  const [vaultProvider, setVaultProvider] = useState<StorageProvider>(initialVaultCfg.provider);
  const [vaultFolderName, setVaultFolderName] = useState<string>(initialVaultCfg.folderName || 'YantraVault');
  const [vaultFileName, setVaultFileName] = useState<string>(initialVaultCfg.fileName || 'my-key-vault');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultConfirmPassphrase, setVaultConfirmPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultBarMsg, setVaultBarMsg] = useState('');

  // Nested Google Drive Folder Picker state
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');

  // Owner-only Add Custom Model form state
  const [showAddModel, setShowAddModel] = useState(false);
  const [customLabId, setCustomLabId] = useState('');
  const [customLabName, setCustomLabName] = useState('');
  const [customModelId, setCustomModelId] = useState('');
  const [customModelLabel, setCustomModelLabel] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customProtocol, setCustomProtocol] = useState<ApiProtocol>('openai-compatible');
  const [customCap, setCustomCap] = useState<'chat' | 'transcription'>('chat');

  useEffect(() => {
    saarVault
      .fetchGlobalCatalog(true)
      .then(() => {
        setAssignments((saarVault.getStageAssignments?.() as StageModelAssignment) || {});
        setVersionTick((v: number) => v + 1);
      })
      .catch(() => {});
  }, []);

  const activeWs = getActiveWorkspace();
  const wsLoc = activeWs
    ? saarVault.listStorageLocations().find((s) => s.id === activeWs.storageId)
    : undefined;
  const isUnlocked = saarVault.isVaultUnlocked();
  const isOwner = saarVault.getRole() === 'owner';

  const loadDriveFolders = async (parentId: string) => {
    const token = saarAuth.getSession()?.accessToken;
    if (!token) {
      setVaultBarMsg('Sign in with Google to browse Google Drive folders.');
      return;
    }
    setLoadingFolders(true);
    try {
      const q = encodeURIComponent(
        `trashed = false and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents`
      );
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=name&fields=files(id,name)&pageSize=50`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(`Drive folder list failed (HTTP ${res.status}).`);
      const data = (await res.json()) as { files?: DriveFolderItem[] };
      setDriveFolders(data.files || []);
    } catch (err) {
      setVaultBarMsg(err instanceof Error ? err.message : 'Unable to load Drive folders.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleOpenFolderPicker = () => {
    setShowFolderPicker(true);
    setFolderTrail([{ id: 'root', name: 'My Drive' }]);
    void loadDriveFolders('root');
  };

  const handleCreateSubfolder = async () => {
    const clean = newSubfolderName.trim();
    const token = saarAuth.getSession()?.accessToken;
    if (!clean || !token) return;
    const parent = folderTrail[folderTrail.length - 1];
    setLoadingFolders(true);
    try {
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: clean,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parent.id],
        }),
      });
      if (!res.ok) throw new Error(`Could not create subfolder (HTTP ${res.status}).`);
      const created = (await res.json()) as DriveFolderItem;
      setNewSubfolderName('');
      setFolderTrail((prev) => [...prev, created]);
      await loadDriveFolders(created.id);
    } catch (err) {
      setVaultBarMsg(err instanceof Error ? err.message : 'Failed to create subfolder.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleUseCurrentFolder = () => {
    const current = folderTrail[folderTrail.length - 1];
    setVaultFolderName(current.id === 'root' ? 'My Drive' : current.name);
    setShowFolderPicker(false);
  };

  const handleNewVault = async () => {
    setVaultBarMsg('');
    if (!vaultPassphrase.trim() || vaultPassphrase.trim().length < 4) {
      setVaultBarMsg('Enter a passphrase of at least 4 characters.');
      return;
    }
    if (vaultPassphrase.trim() !== vaultConfirmPassphrase.trim()) {
      setVaultBarMsg('Passphrases do not match.');
      return;
    }
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      saarVault.createNewOwnerVault(vaultPassphrase.trim());
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder);
      setVaultPassphrase('');
      setVaultConfirmPassphrase('');
      setVaultAction('none');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`New Key Vault created & saved → ${vaultProvider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Failed to create Key Vault.'}`);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleOpenVault = async () => {
    setVaultBarMsg('');
    if (!vaultPassphrase.trim()) {
      setVaultBarMsg('Enter the Key Vault passphrase.');
      return;
    }
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || undefined;
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.unlockOwnerVault(
        vaultPassphrase.trim(),
        vaultProvider,
        undefined,
        cleanFile,
        cleanFolder
      );
      setVaultPassphrase('');
      setVaultAction('none');
      setAssignments((saarVault.getStageAssignments?.() as StageModelAssignment) || {});
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Unlocked Key Vault from ${vaultProvider} / ${cleanFolder || 'Drive'}.`);
    } catch (err) {
      setVaultBarMsg(
        `Error: ${(err as Error).message || 'Incorrect passphrase or vault not found in that folder.'}`
      );
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveVault = async () => {
    if (!isOwner) return;
    setVaultBarMsg('');
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder);
      setVaultAction('none');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Key Vault saved → ${vaultProvider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Failed to save Key Vault.'}`);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleAddCustomModel = async () => {
    if (!isOwner) return;
    if (!customLabId.trim() || !customModelId.trim()) {
      setVaultBarMsg('Enter both Provider ID and Model ID.');
      return;
    }
    try {
      saarVault.addCustomModel({
        labId: customLabId.trim().toLowerCase(),
        labName: customLabName.trim() || customLabId.trim(),
        baseUrl: customBaseUrl.trim(),
        protocol: customProtocol,
        model: {
          id: customModelId.trim(),
          label: customModelLabel.trim() || customModelId.trim(),
          tier: 'standard' as ModelSpec['tier'],
          enabled: true,
          capabilities: [customCap] as ModelSpec['capabilities'],
        },
      });
      await saarVault.saveOwnerVault();
      setCustomLabId('');
      setCustomLabName('');
      setCustomModelId('');
      setCustomModelLabel('');
      setCustomBaseUrl('');
      setShowAddModel(false);
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg('Custom model added to Model Registry and saved in Key Vault.');
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not add custom model.'}`);
    }
  };

  const handleAssignModel = (stage: SaarStage, compositeValue: string) => {
    if (!isOwner) return;
    const next: StageModelAssignment = { ...assignments };
    if (!compositeValue) {
      delete next[stage];
    } else {
      const [labId, modelId] = compositeValue.split('::');
      next[stage] = { labId, modelId };
    }
    setAssignments(next);
    setRoutingFeedback('Unsaved changes — click "Save Stage Routing" to persist to your Key Vault.');
  };

  const handleSaveRouting = async () => {
    if (!isOwner) return;
    setIsSavingRouting(true);
    setRoutingFeedback('');
    try {
      saarVault.setStageAssignments?.(assignments as Record<string, { labId: string; modelId: string }>);
      saveStageAssignments(assignments);
      await saarVault.saveOwnerVault();
      onVaultChange?.();
      setRoutingFeedback('Process-to-model allocation saved inside your encrypted Key Vault.');
    } catch (err) {
      setRoutingFeedback(`Error saving routing: ${(err as Error).message || 'Save failed.'}`);
    } finally {
      setIsSavingRouting(false);
    }
  };

  const handleSignOut = () => {
    saarVault.lockVault?.();
    saarAuth.signOut();
    window.location.reload();
  };

  const inputStyle: React.CSSProperties = {
    padding: '7px 9px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: '12.5px',
    width: '100%',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      {/* Persistent Workspace & Key Vault Bar (Always Visible Across All 3 Tabs) */}
      <div
        style={{
          display: 'grid',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: 'ui-monospace, monospace',
                fontSize: '10.5px',
                letterSpacing: '0.08em',
                color: '#756C62',
              }}
            >
              WORKSPACE: {activeWs ? activeWs.name : 'LOCAL'} ({wsLoc ? `${wsLoc.provider} / ${wsLoc.folderName}` : 'Device'})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: isUnlocked ? '#2E6B3E' : '#B85D3B',
                }}
              />
              <strong style={{ fontSize: '13.5px', color: '#2B2622' }}>
                Key Vault: {isOwner ? `${vaultProvider} / ${vaultFolderName}` : 'Shared Invite (Read-Only)'}
              </strong>
              <span style={{ fontSize: '12px', color: '#756C62' }}>
                ({isUnlocked ? 'Unlocked' : 'Locked'})
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {isOwner && (
              <>
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => setVaultAction(vaultAction === 'new' ? 'none' : 'new')}
                >
                  New Vault
                </button>
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => setVaultAction(vaultAction === 'open' ? 'none' : 'open')}
                >
                  Open Vault
                </button>
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  disabled={!isUnlocked}
                  onClick={() => setVaultAction(vaultAction === 'save' ? 'none' : 'save')}
                >
                  Save Vault
                </button>
              </>
            )}
            {onSwitchWorkspace && (
              <button type="button" className="saar-btn saar-btn-sm" onClick={onSwitchWorkspace}>
                Switch WS
              </button>
            )}
            <button
              type="button"
              className="saar-btn saar-btn-sm"
              style={{ borderColor: '#A33E2B', color: '#A33E2B' }}
              onClick={handleSignOut}
            >
              Log Out
            </button>
          </div>
        </div>

        {/* Owner-Only New / Open / Save Key Vault Drawer */}
        {isOwner && vaultAction !== 'none' && (
          <div
            style={{
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid #B85D3B',
              background: '#F4EFE4',
              display: 'grid',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '13px' }}>
                {vaultAction === 'new'
                  ? 'Create New Key Vault'
                  : vaultAction === 'open'
                  ? 'Open Existing Key Vault'
                  : 'Save Key Vault Location'}
              </strong>
              {wsLoc && (
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => {
                    setVaultProvider(wsLoc.provider);
                    setVaultFolderName(wsLoc.folderName);
                  }}
                >
                  Use WS Folder ({wsLoc.folderName})
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
              <select
                value={vaultProvider}
                onChange={(e) => setVaultProvider(e.target.value as StorageProvider)}
                style={inputStyle}
              >
                {STORAGE_TARGETS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  value={vaultFolderName}
                  onChange={(e) => setVaultFolderName(e.target.value)}
                  placeholder="Folder name"
                  style={inputStyle}
                />
                {vaultProvider === 'google-drive' && (
                  <button
                    type="button"
                    className="saar-btn saar-btn-sm"
                    onClick={handleOpenFolderPicker}
                  >
                    Browse…
                  </button>
                )}
              </div>
              <input
                type="text"
                value={vaultFileName}
                onChange={(e) => setVaultFileName(e.target.value)}
                placeholder="Vault file name"
                style={inputStyle}
              />
            </div>

            {showFolderPicker && vaultProvider === 'google-drive' && (
              <div
                style={{
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid #C8BFB2',
                  background: '#FBF8F1',
                  display: 'grid',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', fontSize: '12px' }}>
                  {folderTrail.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <span>/</span>}
                      <button
                        type="button"
                        onClick={() => {
                          const next = folderTrail.slice(0, idx + 1);
                          setFolderTrail(next);
                          void loadDriveFolders(next[next.length - 1].id);
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          fontWeight: idx === folderTrail.length - 1 ? 700 : 400,
                        }}
                      >
                        {f.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
                <div style={{ maxHeight: 120, overflowY: 'auto', display: 'grid', gap: '4px' }}>
                  {loadingFolders ? (
                    <span style={{ fontSize: '12px', color: '#756C62' }}>Loading folders...</span>
                  ) : driveFolders.length === 0 ? (
                    <span style={{ fontSize: '12px', color: '#756C62' }}>No subfolders here.</span>
                  ) : (
                    driveFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className="saar-btn saar-btn-sm"
                        style={{ textAlign: 'left' }}
                        onClick={() => {
                          setFolderTrail((prev) => [...prev, f]);
                          void loadDriveFolders(f.id);
                        }}
                      >
                        📁 {f.name}
                      </button>
                    ))
                  )}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    value={newSubfolderName}
                    onChange={(e) => setNewSubfolderName(e.target.value)}
                    placeholder="New subfolder name"
                    style={inputStyle}
                  />
                  <button
                    type="button"
                    className="saar-btn saar-btn-sm"
                    disabled={loadingFolders || !newSubfolderName.trim()}
                    onClick={() => void handleCreateSubfolder()}
                  >
                    + Create
                  </button>
                  <button
                    type="button"
                    className="saar-btn saar-btn-terracotta saar-btn-sm"
                    onClick={handleUseCurrentFolder}
                  >
                    Use Folder
                  </button>
                </div>
              </div>
            )}

            {(vaultAction === 'new' || vaultAction === 'open') && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <input
                  type="password"
                  value={vaultPassphrase}
                  onChange={(e) => setVaultPassphrase(e.target.value)}
                  placeholder="Key Vault passphrase"
                  style={inputStyle}
                />
                {vaultAction === 'new' && (
                  <input
                    type="password"
                    value={vaultConfirmPassphrase}
                    onChange={(e) => setVaultConfirmPassphrase(e.target.value)}
                    placeholder="Confirm Key Vault passphrase"
                    style={inputStyle}
                  />
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={() => {
                  setVaultAction('none');
                  setShowFolderPicker(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                disabled={vaultBusy}
                onClick={() =>
                  void (vaultAction === 'new'
                    ? handleNewVault()
                    : vaultAction === 'open'
                    ? handleOpenVault()
                    : handleSaveVault())
                }
              >
                {vaultBusy
                  ? 'Working...'
                  : vaultAction === 'new'
                  ? 'Create & Save Vault'
                  : vaultAction === 'open'
                  ? 'Open & Unlock'
                  : 'Save Vault Here'}
              </button>
            </div>
          </div>
        )}

        {vaultBarMsg && (
          <div style={{ fontSize: '12px', color: vaultBarMsg.startsWith('Error') ? '#8E2D1E' : '#2E6B3E' }}>
            {vaultBarMsg}
          </div>
        )}
      </div>

      {/* 3-Rocker Console Navigation: 1. Model Registry -> 2. API Keys -> 3. Process Allocation */}
      <div
        className="saar-rocker"
        style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
        role="tablist"
        aria-label="Workspace Console"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'registry'}
          className={`saar-rocker-btn ${activeConsoleTab === 'registry' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('registry')}
        >
          1. Model Registry
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'keys'}
          className={`saar-rocker-btn ${activeConsoleTab === 'keys' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('keys')}
        >
          2. API Keys
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'routing'}
          className={`saar-rocker-btn ${activeConsoleTab === 'routing' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('routing')}
        >
          3. Process Allocation
        </button>
      </div>

      {/* Tab 1: Model Registry (Owner-Editable + Add Custom Model) */}
      {activeConsoleTab === 'registry' && (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          {!isOwner ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid #D6CFC4',
                background: '#F4EFE4',
                fontSize: '12.5px',
                color: '#5C5248',
              }}
            >
              Shared Access Mode (Read-Only): Model selection is controlled by the Key Vault owner.
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={() => setShowAddModel((v) => !v)}
              >
                {showAddModel ? 'Close Add Model' : '+ Add Custom Model'}
              </button>
            </div>
          )}

          {isOwner && showAddModel && (
            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #C8BFB2',
                background: '#F4EFE4',
                display: 'grid',
                gap: '8px',
              }}
            >
              <strong style={{ fontSize: '13px' }}>Add Custom Provider / Model</strong>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input
                  type="text"
                  value={customLabId}
                  onChange={(e) => setCustomLabId(e.target.value)}
                  placeholder="Provider ID (e.g. openai, groq)"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={customLabName}
                  onChange={(e) => setCustomLabName(e.target.value)}
                  placeholder="Provider Display Name"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={customModelId}
                  onChange={(e) => setCustomModelId(e.target.value)}
                  placeholder="Model ID (e.g. gpt-4o-mini)"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={customModelLabel}
                  onChange={(e) => setCustomModelLabel(e.target.value)}
                  placeholder="Model Label"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                  placeholder="Base URL (optional if known provider)"
                  style={inputStyle}
                />
                <select
                  value={customCap}
                  onChange={(e) => setCustomCap(e.target.value as 'chat' | 'transcription')}
                  style={inputStyle}
                >
                  <option value="chat">Capability: Chat / Reasoning</option>
                  <option value="transcription">Capability: Audio / Transcription</option>
                </select>
                <select
                  value={customProtocol}
                  onChange={(e) => setCustomProtocol(e.target.value as ApiProtocol)}
                  style={inputStyle}
                >
                  <option value="openai-compatible">OpenAI-Compatible</option>
                  <option value="sarvam">Sarvam</option>
                  <option value="google-gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  onClick={() => void handleAddCustomModel()}
                >
                  Add &amp; Save to Key Vault
                </button>
              </div>
            </div>
          )}

          <div style={!isOwner ? { pointerEvents: 'none', opacity: 0.7 } : undefined}>
            <ModelRegistryPanel
              vaultManager={saarVault}
              onRegistryChange={() => {
                if (isOwner) {
                  void saarVault.saveOwnerVault().catch(() => {});
                }
                setVersionTick((v: number) => v + 1);
                onVaultChange?.();
              }}
            />
          </div>
        </div>
      )}

      {/* Tab 2: Selected Models & API Keys (Dynamically populated from Tab 1) */}
      {activeConsoleTab === 'keys' && (
        <VaultPanel
          auth={saarAuth}
          vaultManager={saarVault}
          onVaultStateChange={() => {
            setAssignments((saarVault.getStageAssignments?.() as StageModelAssignment) || {});
            setVersionTick((v: number) => v + 1);
            onVaultChange?.();
          }}
        />
      )}

      {/* Tab 3: Process Allocation (Owner-Only Edits + Explicit Save to Key Vault) */}
      {activeConsoleTab === 'routing' && (
        <section
          key={versionTick}
          style={{
            padding: '16px',
            border: '1px solid #D6CFC4',
            borderRadius: '10px',
            background: '#FAF7F0',
            display: 'grid',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h3
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '20px',
              }}
            >
              Process-to-Model Allocation
            </h3>
            {isOwner && (
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                disabled={isSavingRouting}
                onClick={() => void handleSaveRouting()}
              >
                {isSavingRouting ? 'Saving...' : 'Save Stage Routing'}
              </button>
            )}
          </div>

          <p style={{ margin: 0, fontSize: '0.9rem', color: '#5C5248' }}>
            {isOwner
              ? 'Assign which active model powers each process, then click Save Stage Routing to store inside your encrypted Key Vault.'
              : 'Shared Access Mode (Read-Only): Process-to-model allocations are determined by the Key Vault owner.'}
          </p>

          <div style={{ display: 'grid', gap: '0.85rem' }}>
            {STAGES.map(({ key, label, hint }) => {
              const options: StageOptionItem[] = getModelsForSaarStage(key);
              const currentVal = assignments[key]
                ? `${assignments[key]!.labId}::${assignments[key]!.modelId}`
                : '';

              return (
                <div key={key} style={{ display: 'grid', gap: '0.25rem' }}>
                  <label style={{ fontWeight: 600, fontSize: '13.5px' }}>
                    {label}
                    <span
                      style={{
                        display: 'block',
                        fontWeight: 400,
                        fontSize: '0.82rem',
                        color: '#6B6055',
                      }}
                    >
                      {hint}
                    </span>
                  </label>
                  <select
                    value={currentVal}
                    disabled={!isOwner}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      handleAssignModel(key, e.target.value)
                    }
                    style={{
                      padding: '0.55rem',
                      borderRadius: '6px',
                      border: '1px solid #C8BFB2',
                      background: isOwner ? '#FBF8F1' : '#EFECE4',
                      color: '#2B2622',
                      cursor: isOwner ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <option value="">-- Select Model --</option>
                    {options.map(({ labId, labName, model }: StageOptionItem) => (
                      <option key={`${labId}::${model.id}`} value={`${labId}::${model.id}`}>
                        {labName} — {model.label} ({model.tier})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {routingFeedback && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: '#F3EFE6',
                border: '1px solid #C8BFB2',
                fontSize: '12.5px',
                color: '#3B342D',
              }}
            >
              {routingFeedback}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default YantraKeyringPanel;
