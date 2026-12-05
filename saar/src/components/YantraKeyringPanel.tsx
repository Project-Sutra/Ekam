import React, { useState } from 'react';
import type {
  KeyringModelProfile,
  KeyValidationResult,
  ModelCategory,
  ModelProvider,
} from '@project-yantra/yantra-sdk';
import {
  SAAR_PRODUCT_ID,
  type SaarStage,
  saarKeyring,
  unlockSaarKeyring,
  syncSaarKeyring,
  configureSubqSavantForSaar,
  getSaarModel,
} from '../services/yantra';

const DEFAULT_BASE_URLS: Record<ModelProvider, string> = {
  'subq-savant': 'https://api.subq.ai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  sarvam: 'https://api.sarvam.ai',
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  'openai-compatible': 'https://api.openai.com/v1',
};

const SAAR_STAGES: Array<{ id: SaarStage; label: string }> = [
  { id: '01_shruti', label: '01 · SHRUTI (Transcript Cleanup)' },
  { id: '02_smaran', label: '02 · SMARAN (Memory & Notes)' },
  { id: '03_mannan', label: '03 · MANNAN (Deep Synthesis)' },
  { id: 'manthan', label: 'Manthan (Cross-Note Mixing)' },
  { id: 'translation', label: 'Translation (Text-In → Text-Out)' },
];

const styles = {
  wrap: {
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#2C2825',
    background: '#FAF7F2',
    border: '1px solid #E2D9CE',
    borderRadius: 12,
    padding: 16,
    maxWidth: 720,
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 16,
  },
  card: {
    background: '#FFFFFF',
    border: '1px solid #E5DDD3',
    borderRadius: 10,
    padding: 14,
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 10,
  },
  heading: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
    color: '#3D2E24',
  },
  row: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap' as const,
    alignItems: 'center',
  },
  input: {
    flex: '1 1 180px',
    padding: '8px 10px',
    borderRadius: 6,
    border: '1px solid #D5CBBF',
    fontSize: 14,
    background: '#FDFBF8',
    color: '#2C2825',
  },
  btnPrimary: {
    padding: '8px 14px',
    borderRadius: 6,
    border: 'none',
    background: '#B85D3B',
    color: '#FFFFFF',
    fontWeight: 600,
    fontSize: 13,
    cursor: 'pointer',
  },
  btnSecondary: {
    padding: '8px 12px',
    borderRadius: 6,
    border: '1px solid #C8BBAE',
    background: '#F4EFE8',
    color: '#3D2E24',
    fontWeight: 500,
    fontSize: 13,
    cursor: 'pointer',
  },
  btnDanger: {
    padding: '6px 10px',
    borderRadius: 6,
    border: '1px solid #E4B4B4',
    background: '#FDF2F2',
    color: '#9B2C2C',
    fontSize: 12,
    cursor: 'pointer',
  },
  status: {
    fontSize: 13,
    padding: '8px 10px',
    borderRadius: 6,
    background: '#F2ECE4',
    color: '#4A3B31',
  },
};

export const YantraKeyringPanel: React.FC = () => {
  const [profiles, setProfiles] = useState<KeyringModelProfile[]>(() => saarKeyring.listProfiles());
  const [passphrase, setPassphrase] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Quick SubQ Savant state
  const [subqKey, setSubqKey] = useState('');
  const [subqModel, setSubqModel] = useState<'subq-savant-1.4' | 'subq-savant-latest'>('subq-savant-1.4');

  // Custom profile form state
  const [provider, setProvider] = useState<ModelProvider>('gemini');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URLS.gemini);
  const [modelId, setModelId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [category, setCategory] = useState<ModelCategory>('fast-reasoning');

  // Validation results per profile ID
  const [validations, setValidations] = useState<Record<string, KeyValidationResult>>({});
  const [, setTick] = useState(0);

  const refresh = () => {
    setProfiles(saarKeyring.listProfiles());
    setTick((t) => t + 1);
  };

  const handleUnlock = async () => {
    if (!passphrase.trim()) {
      setStatusMsg('Enter your vault passphrase first.');
      return;
    }
    setBusy(true);
    const res = await unlockSaarKeyring(passphrase);
    setBusy(false);
    if (!res.ok) {
      setStatusMsg(`Unlock failed: ${res.error.message}`);
      return;
    }
    refresh();
    setStatusMsg(res.data ? 'Keyring unlocked from vault.' : 'No saved keyring found yet—ready to create one.');
  };

  const handleSync = async () => {
    if (!passphrase.trim()) {
      setStatusMsg('Enter a passphrase to encrypt & save your keyring.');
      return;
    }
    setBusy(true);
    const res = await syncSaarKeyring(passphrase);
    setBusy(false);
    setStatusMsg(res.ok ? 'Keyring encrypted and synced to vault.' : `Sync failed: ${res.error.message}`);
  };

  const handleAddSubq = () => {
    if (!subqKey.trim()) {
      setStatusMsg('Paste your SubQ API key first.');
      return;
    }
    configureSubqSavantForSaar(subqKey.trim(), subqModel);
    setSubqKey('');
    refresh();
    setStatusMsg(`SubQ Savant (${subqModel}) saved and assigned to 03 · MANNAN & Manthan.`);
  };

  const handleAddCustom = () => {
    if (!label.trim() || !modelId.trim() || !apiKey.trim()) {
      setStatusMsg('Fill in Label, Model ID, and API Key.');
      return;
    }
    const now = new Date().toISOString();
    saarKeyring.upsertProfile({
      id: `${provider}-${Date.now()}`,
      label: label.trim(),
      provider,
      category,
      baseUrl: baseUrl.trim() || DEFAULT_BASE_URLS[provider],
      modelId: modelId.trim(),
      apiKey: apiKey.trim(),
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
    setLabel('');
    setModelId('');
    setApiKey('');
    refresh();
    setStatusMsg('Model profile added to keyring.');
  };

  const handleValidate = async (id: string) => {
    setStatusMsg('Testing key...');
    const res = await saarKeyring.validateProfile(id);
    setValidations((prev) => ({ ...prev, [id]: res }));
    setStatusMsg(res.valid ? `Key valid (${res.latencyMs} ms).` : `Validation failed: ${res.message}`);
  };

  const handleDelete = (id: string) => {
    saarKeyring.deleteProfile(id);
    refresh();
    setStatusMsg('Profile removed.');
  };

  const handleAssignStage = (stage: SaarStage, profileId: string) => {
    if (!profileId) return;
    saarKeyring.assignModel(SAAR_PRODUCT_ID, stage, profileId);
    refresh();
  };

  return (
    <div style={styles.wrap}>
      <h2 style={{ margin: 0, fontSize: 18, color: '#3D2E24' }}>Yantra Keyring (BYOK)</h2>

      {statusMsg && <div style={styles.status}>{statusMsg}</div>}

      {/* 1. Vault Unlock & Sync */}
      <div style={styles.card}>
        <h3 style={styles.heading}>1. Encrypted Vault Sync</h3>
        <div style={styles.row}>
          <input
            type="password"
            placeholder="Vault passphrase"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            style={styles.input}
          />
          <button type="button" onClick={handleUnlock} disabled={busy} style={styles.btnSecondary}>
            Unlock
          </button>
          <button type="button" onClick={handleSync} disabled={busy} style={styles.btnPrimary}>
            Encrypt &amp; Save
          </button>
        </div>
      </div>

      {/* 2. Quick-Add SubQ Savant */}
      <div style={styles.card}>
        <h3 style={styles.heading}>2. SubQ Savant Preset (4M Context)</h3>
        <div style={styles.row}>
          <input
            type="password"
            placeholder="SubQ API Key"
            value={subqKey}
            onChange={(e) => setSubqKey(e.target.value)}
            style={styles.input}
          />
          <select
            value={subqModel}
            onChange={(e) => setSubqModel(e.target.value as 'subq-savant-1.4' | 'subq-savant-latest')}
            style={styles.input}
          >
            <option value="subq-savant-1.4">subq-savant-1.4 (pinned)</option>
            <option value="subq-savant-latest">subq-savant-latest</option>
          </select>
          <button type="button" onClick={handleAddSubq} style={styles.btnPrimary}>
            Wire Savant
          </button>
        </div>
      </div>

      {/* 3. Add Other Provider */}
      <div style={styles.card}>
        <h3 style={styles.heading}>3. Add Model Profile</h3>
        <div style={styles.row}>
          <select
            value={provider}
            onChange={(e) => {
              const p = e.target.value as ModelProvider;
              setProvider(p);
              setBaseUrl(DEFAULT_BASE_URLS[p]);
            }}
            style={styles.input}
          >
            <option value="gemini">Gemini</option>
            <option value="sarvam">Sarvam</option>
            <option value="anthropic">Anthropic</option>
            <option value="openai">OpenAI</option>
            <option value="openai-compatible">OpenAI-Compatible</option>
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ModelCategory)}
            style={styles.input}
          >
            <option value="fast-reasoning">Fast Reasoning</option>
            <option value="long-context-synthesis">Long-Context Synthesis</option>
            <option value="translation">Translation</option>
            <option value="general-chat">General Chat</option>
          </select>
        </div>
        <div style={styles.row}>
          <input
            placeholder="Label (e.g. Sarvam Mayura)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            style={styles.input}
          />
          <input
            placeholder="Model ID (e.g. gemini-2.5-flash)"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            style={styles.input}
          />
        </div>
        <div style={styles.row}>
          <input
            placeholder="Base URL"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            style={styles.input}
          />
          <input
            type="password"
            placeholder="API Key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            style={styles.input}
          />
          <button type="button" onClick={handleAddCustom} style={styles.btnPrimary}>
            Add
          </button>
        </div>
      </div>

      {/* 4. Saved Profiles */}
      <div style={styles.card}>
        <h3 style={styles.heading}>4. Saved Profiles ({profiles.length})</h3>
        {profiles.length === 0 && (
          <div style={{ fontSize: 13, color: '#7A6E63' }}>No models added yet.</div>
        )}
        {profiles.map((p) => {
          const val = validations[p.id];
          return (
            <div
              key={p.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 8,
                background: '#FAF7F2',
                border: '1px solid #EAE2D7',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: 13 }}>
                <strong>{p.label}</strong> · <code>{p.modelId}</code> ({p.provider})
                {val && (
                  <div style={{ fontSize: 12, color: val.valid ? '#2F6F4E' : '#9B2C2C' }}>
                    {val.valid ? `✓ ${val.message}` : `✕ ${val.message}`}
                  </div>
                )}
              </div>
              <div style={styles.row}>
                <button type="button" onClick={() => handleValidate(p.id)} style={styles.btnSecondary}>
                  Test Key
                </button>
                <button type="button" onClick={() => handleDelete(p.id)} style={styles.btnDanger}>
                  Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 5. Saar Stage Assignments */}
      <div style={styles.card}>
        <h3 style={styles.heading}>5. Saar Stage Assignments</h3>
        {SAAR_STAGES.map((stage) => {
          const assigned = getSaarModel(stage.id);
          return (
            <div key={stage.id} style={styles.row}>
              <label style={{ flex: '1 1 200px', fontSize: 13, fontWeight: 500 }}>
                {stage.label}
              </label>
              <select
                value={assigned?.id ?? ''}
                onChange={(e) => handleAssignStage(stage.id, e.target.value)}
                style={styles.input}
              >
                <option value="">— Unassigned —</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.modelId})
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
};
