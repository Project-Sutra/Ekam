import React, { useState } from 'react';
import {
  CatalogModel,
  ModelCapability,
  StorageLocation,
  StorageTarget,
  YantraProvider,
} from '@project-yantra/yantra-sdk';
import {
  loadStorageLocation,
  SAAR_APP_ID,
  SAAR_STAGES,
  saveStorageLocation,
  yantraAuth,
  yantraRegistry,
  yantraStorage,
} from '../services/yantra';

const PROVIDERS: { id: YantraProvider; label: string; placeholder: string }[] = [
  { id: 'sarvam', label: 'Sarvam AI', placeholder: 'Sarvam subscription key...' },
  { id: 'gemini', label: 'Google Gemini', placeholder: 'AIza...' },
  { id: 'subq-savant', label: 'SubQ Savant (4M Context)', placeholder: 'SubQ API key...' },
  { id: 'anthropic', label: 'Anthropic Claude', placeholder: 'sk-ant-...' },
  { id: 'openai', label: 'OpenAI', placeholder: 'sk-...' },
];

export const YantraKeyringPanel: React.FC = () => {
  const [password, setPassword] = useState<string>('');
  const [unlocked, setUnlocked] = useState<boolean>(() => yantraAuth.isUnlocked());
  const [hasPasskey, setHasPasskey] = useState<boolean>(() => yantraAuth.hasPasskey());
  const [loc, setLoc] = useState<StorageLocation>(() => loadStorageLocation());
  const [status, setStatus] = useState<string>('Unlock with Master Password or Passkey to load/save keys.');
  const [isError, setIsError] = useState<boolean>(false);
  const [, setTick] = useState<number>(0);

  // Custom model CRUD form state
  const [showCustomForm, setShowCustomForm] = useState<boolean>(false);
  const [customLabel, setCustomLabel] = useState<string>('');
  const [customProvider, setCustomProvider] = useState<YantraProvider>('openai-compatible');
  const [customModelId, setCustomModelId] = useState<string>('');
  const [customBaseUrl, setCustomBaseUrl] = useState<string>('');
  const [customCap, setCustomCap] = useState<ModelCapability>('synthesis');

  function refresh() {
    setTick((t) => t + 1);
  }

  function note(msg: string, err = false) {
    setStatus(msg);
    setIsError(err);
  }

  async function handleUnlockPassword() {
    try {
      if (!password.trim()) {
        note('Enter your Master Password first.', true);
        return;
      }
      saveStorageLocation(loc);
      const loaded = await yantraRegistry.loadEncrypted(yantraAuth, yantraStorage, loc, password);
      if (!loaded) {
        await yantraAuth.unlockWithPassword(password);
        note('Unlocked new Yantra Vault. Add your provider keys and click Save Encrypted.');
      } else {
        note(`Unlocked & loaded encrypted registry from ${loc.target} (${loc.folderName}).`);
      }
      setUnlocked(true);
      refresh();
    } catch (err) {
      note(err instanceof Error ? err.message : 'Unlock failed — check password.', true);
    }
  }

  async function handleUnlockPasskey() {
    try {
      const ok = await yantraAuth.unlockWithPasskey();
      if (!ok) {
        note('Passkey unlock cancelled.', true);
        return;
      }
      const loaded = await yantraRegistry.loadEncrypted(yantraAuth, yantraStorage, loc);
      setUnlocked(true);
      refresh();
      note(
        loaded
          ? `Unlocked via Passkey & loaded registry from ${loc.target} (${loc.folderName}).`
          : 'Unlocked via Passkey.'
      );
    } catch (err) {
      note(err instanceof Error ? err.message : 'Passkey unlock failed.', true);
    }
  }

  async function handleEnablePasskey() {
    try {
      const ok = await yantraAuth.registerPasskey('Saar User');
      if (ok) {
        setHasPasskey(true);
        note('Passkey enabled on this device for 1-tap biometric unlock.');
      }
    } catch (err) {
      note(err instanceof Error ? err.message : 'Passkey setup failed.', true);
    }
  }

  async function handleSaveEncrypted() {
    try {
      if (!yantraAuth.isUnlocked()) {
        note('Unlock the vault before saving.', true);
        return;
      }
      saveStorageLocation(loc);
      await yantraRegistry.saveEncrypted(yantraAuth, yantraStorage, loc);
      note(`Saved AES-256-GCM encrypted registry to ${loc.target} / ${loc.folderName}.`);
    } catch (err) {
      note(err instanceof Error ? err.message : 'Failed to save encrypted registry.', true);
    }
  }

  function handleLock() {
    yantraAuth.lock();
    setUnlocked(false);
    setPassword('');
    note('Vault locked. Session encryption key cleared from memory.');
  }

  function handleAddCustomModel() {
    if (!customLabel.trim() || !customModelId.trim() || !customBaseUrl.trim()) {
      note('Fill in Label, Model ID, and Base URL to add a custom model.', true);
      return;
    }
    const model: CatalogModel = {
      id: `custom-${Date.now()}`,
      label: customLabel.trim(),
      provider: customProvider,
      modelId: customModelId.trim(),
      baseUrl: customBaseUrl.trim(),
      capabilities: [customCap],
      isCustom: true,
    };
    yantraRegistry.upsertCustomModel(model);
    setCustomLabel('');
    setCustomModelId('');
    setCustomBaseUrl('');
    setShowCustomForm(false);
    refresh();
    note(`Added custom model "${model.label}". Click Save Encrypted to persist.`);
  }

  return (
    <div
      style={{
        border: '1px solid var(--paper-border)',
        borderRadius: 10,
        padding: 16,
        background: 'var(--paper-bg, #faf8f5)',
      }}
    >
      <div className="saar-deck-heading" style={{ marginBottom: 10 }}>
        <span>Yantra Auth, Storage &amp; Master Model Registry</span>
        <span
          style={{
            fontSize: 10,
            fontFamily: 'var(--font-mono)',
            color: unlocked ? '#1e7e34' : 'var(--ink-muted)',
          }}
        >
          {unlocked ? '● UNLOCKED' : '○ LOCKED'}
        </span>
      </div>

      {/* Status Line */}
      <div
        style={{
          fontSize: 12,
          marginBottom: 12,
          padding: '8px 10px',
          borderRadius: 6,
          background: isError ? 'rgba(180, 35, 24, 0.08)' : 'rgba(0, 0, 0, 0.04)',
          color: isError ? '#b42318' : 'var(--ink)',
        }}
      >
        {status}
      </div>

      {/* 1. Storage Target & Folder Name */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
        <label className="saar-field" style={{ margin: 0 }}>
          <span>Storage Target</span>
          <select
            className="saar-input"
            value={loc.target}
            onChange={(e) => setLoc({ ...loc, target: e.target.value as StorageTarget })}
          >
            <option value="local">Local Device</option>
            <option value="google-drive">Google Drive</option>
            <option value="onedrive">OneDrive</option>
          </select>
        </label>

        <label className="saar-field" style={{ margin: 0 }}>
          <span>Folder Name</span>
          <input
            className="saar-input"
            type="text"
            value={loc.folderName}
            onChange={(e) => setLoc({ ...loc, folderName: e.target.value })}
            placeholder="YantraVault"
          />
        </label>
      </div>

      {/* 2. Master Password & Passkey Unlock */}
      {!unlocked ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
          <label className="saar-field" style={{ flex: 1, minWidth: 200, margin: 0 }}>
            <span>Master Password</span>
            <input
              className="saar-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter Master Password..."
            />
          </label>
          <button type="button" className="saar-btn saar-btn-terracotta" onClick={handleUnlockPassword}>
            Unlock Vault
          </button>
          {hasPasskey && (
            <button type="button" className="saar-btn" onClick={handleUnlockPasskey}>
              Unlock with Passkey
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Unlocked Controls */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            <button type="button" className="saar-btn saar-btn-terracotta" onClick={handleSaveEncrypted}>
              Save Encrypted Registry
            </button>
            {!hasPasskey && (
              <button type="button" className="saar-btn" onClick={handleEnablePasskey}>
                Enable Passkey (1-Tap)
              </button>
            )}
            <button type="button" className="saar-btn" onClick={handleLock}>
              Lock Vault
            </button>
          </div>

          {/* 3. Provider API Keys (1 Key per Provider) */}
          <div style={{ marginBottom: 16 }}>
            <div className="saar-deck-heading" style={{ marginBottom: 8 }}>
              <span>Provider API Keys (Enter Once per Provider)</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {PROVIDERS.map((p) => (
                <label key={p.id} className="saar-field" style={{ margin: 0 }}>
                  <span>{p.label}</span>
                  <input
                    className="saar-input"
                    type="password"
                    value={yantraRegistry.getProviderKey(p.id)}
                    onChange={(e) => {
                      yantraRegistry.setProviderKey(p.id, e.target.value);
                      refresh();
                    }}
                    placeholder={p.placeholder}
                  />
                </label>
              ))}
            </div>
          </div>

          {/* 4. Multi-Model Selection per Saar Function */}
          <div style={{ marginBottom: 16 }}>
            <div className="saar-deck-heading" style={{ marginBottom: 8 }}>
              <span>Enabled Models per Saar Function (Multi-Select)</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {SAAR_STAGES.map((stage) => {
                const candidates = yantraRegistry.listCatalog(stage.capability);
                const selectedIds = yantraRegistry.getFunctionModelIds(SAAR_APP_ID, stage.id);
                return (
                  <div
                    key={stage.id}
                    style={{
                      border: '1px solid var(--paper-border)',
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        fontWeight: 700,
                        marginBottom: 6,
                      }}
                    >
                      {stage.label} ({selectedIds.length} selected)
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {candidates.map((m) => {
                        const checked = selectedIds.includes(m.id);
                        return (
                          <label
                            key={m.id}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              fontSize: 12,
                              padding: '4px 8px',
                              borderRadius: 6,
                              cursor: 'pointer',
                              border: checked
                                ? '1px solid var(--accent, #b85d3b)'
                                : '1px solid var(--paper-border)',
                              background: checked ? 'rgba(184, 93, 59, 0.08)' : 'transparent',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                yantraRegistry.toggleFunctionModel(SAAR_APP_ID, stage.id, m.id);
                                refresh();
                              }}
                            />
                            <span>{m.label}</span>
                            {m.isCustom && (
                              <button
                                type="button"
                                className="saar-btn saar-btn-sm saar-btn-ghost"
                                onClick={(e) => {
                                  e.preventDefault();
                                  yantraRegistry.deleteCustomModel(m.id);
                                  refresh();
                                }}
                                title="Delete custom model"
                              >
                                ✕
                              </button>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5. Custom Model CRUD */}
          <div>
            <button
              type="button"
              className="saar-btn saar-btn-sm"
              onClick={() => setShowCustomForm((v) => !v)}
            >
              {showCustomForm ? '− Hide Custom Model Form' : '+ Add Custom Model'}
            </button>

            {showCustomForm && (
              <div
                style={{
                  marginTop: 10,
                  padding: 12,
                  border: '1px solid var(--paper-border)',
                  borderRadius: 8,
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 8,
                }}
              >
                <input
                  className="saar-input"
                  placeholder="Display Label"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                />
                <input
                  className="saar-input"
                  placeholder="Model ID (e.g. gpt-5-mini)"
                  value={customModelId}
                  onChange={(e) => setCustomModelId(e.target.value)}
                />
                <input
                  className="saar-input"
                  placeholder="Base URL (e.g. https://api.openai.com/v1)"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                />
                <select
                  className="saar-input"
                  value={customCap}
                  onChange={(e) => setCustomCap(e.target.value as ModelCapability)}
                >
                  <option value="transcription">Transcription (Shruti)</option>
                  <option value="reflection">Reflection (Smaran)</option>
                  <option value="synthesis">Synthesis (Mannan)</option>
                  <option value="translation">Translation</option>
                </select>
                <select
                  className="saar-input"
                  value={customProvider}
                  onChange={(e) => setCustomProvider(e.target.value as YantraProvider)}
                >
                  <option value="openai-compatible">OpenAI-Compatible</option>
                  <option value="sarvam">Sarvam</option>
                  <option value="gemini">Gemini</option>
                  <option value="subq-savant">SubQ Savant</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                </select>
                <button type="button" className="saar-btn saar-btn-terracotta" onClick={handleAddCustomModel}>
                  Add to Registry
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
