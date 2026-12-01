import React, { useEffect, useState } from 'react';
import { CommonCloudVault } from '../common/cloudVault';
import {
  ByokKeys,
  clearVaultState,
  deleteAudioFileFromDisk,
  EMPTY_VAULT_STATE,
  exportTextFile,
  loadByokKeys,
  loadVaultState,
  resolveAudioPlaybackUrl,
  saveByokKeys,
  saveTextToLocalDevice,
  saveVaultState
} from '../common/localStore';
import { CommonProviderClient } from '../common/providerClient';
import { ingestPdfOrTextFile, ingestUploadedAudioFile } from '../ingest/mediaIngestor';
import { MockKshanaClipSource } from '../kshana/mockClips';
import { runMannanSynthesis } from '../mannan/mannanEngine';
import { mixSourcesIntoMannan } from '../mannan/notebookMixer';
import { runShruti } from '../shruti/shrutiEngine';
import { runSmaran } from '../smaran/smaranEngine';
import {
  AudioRecordItem,
  LadderTier,
  MannanSynthesis,
  ModelFamily,
  PdfSourceItem,
  PostureMode,
  SaarVaultState,
  ShrutiArtifact,
  SmaranArtifact
} from '../types/saar';

const mockSource = new MockKshanaClipSource();
const cloudVault = new CommonCloudVault();
const providerClient = new CommonProviderClient();

export const SaarApp: React.FC = () => {
  const [vault, setVault] = useState<SaarVaultState>(EMPTY_VAULT_STATE);
  const [keys, setKeys] = useState<ByokKeys>({ googleApiKey: '', sarvamApiKey: '' });
  const [showKeyBox, setShowKeyBox] = useState<boolean>(false);
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [tier, setTier] = useState<LadderTier>(2);
  const [posture, setPosture] = useState<PostureMode>('swayam');
  const [family, setFamily] = useState<ModelFamily>('google');
  const [languageHint, setLanguageHint] = useState<string>('auto');
  const [mixMode, setMixMode] = useState<'new' | 'existing'>('new');
  const [targetMannanId, setTargetMannanId] = useState<string>('');
  const [selectedAudioIds, setSelectedAudioIds] = useState<string[]>([]);
  const [selectedSmaranIds, setSelectedSmaranIds] = useState<string[]>([]);
  const [selectedPdfIds, setSelectedPdfIds] = useState<string[]>([]);
  const [statusNote, setStatusNote] = useState<string>('Ready — Tier 2 BYOK Saar (add Gemini or Sarvam key to transcribe).');

  useEffect(() => {
    loadVaultState().then((loaded) => {
      setVault(loaded);
      if (loaded.audios[0]) setSelectedAudioId(loaded.audios[0].id);
      if (loaded.mannans[0]) setTargetMannanId(loaded.mannans[0].id);
    });
    loadByokKeys().then((loadedKeys) => {
      setKeys(loadedKeys);
      if (!loadedKeys.googleApiKey && !loadedKeys.sarvamApiKey) {
        setShowKeyBox(true);
      }
    });
  }, []);

  useEffect(() => {
    setShowPlayer(false);
    setPlaybackUrl(null);
  }, [selectedAudioId]);

  function getActiveApiKey(): string {
    if (family === 'sarvam') return keys.sarvamApiKey.trim();
    if (family === 'google') return keys.googleApiKey.trim();
    return keys.googleApiKey.trim();
  }

  async function handleSaveKeys() {
    await saveByokKeys(keys);
    setShowKeyBox(false);
    setStatusNote('API keys saved locally on device.');
  }

  async function persist(next: SaarVaultState, note?: string) {
    try {
      setVault(next);
      await saveVaultState(next);
      if (note) setStatusNote(note);
    } catch (err) {
      setStatusNote(`Save warning: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  async function handleClearVault() {
    await clearVaultState();
    setVault({ ...EMPTY_VAULT_STATE });
    setSelectedAudioId('');
    setTargetMannanId('');
    setSelectedAudioIds([]);
    setSelectedSmaranIds([]);
    setSelectedPdfIds([]);
    setShowPlayer(false);
    setPlaybackUrl(null);
    setStatusNote('Vault cleared. Ready to start fresh.');
  }

  async function handleDeleteAudio(audio: AudioRecordItem) {
    await deleteAudioFileFromDisk(audio.storagePath);
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.filter((a) => a.id !== audio.id),
      shrutis: vault.shrutis.filter((s) => s.audioId !== audio.id),
      smarans: vault.smarans.filter((s) => s.audioId !== audio.id)
    };
    if (selectedAudioId === audio.id) {
      setSelectedAudioId(next.audios[0]?.id || '');
    }
    setSelectedAudioIds((prev) => prev.filter((id) => id !== audio.id));
    await persist(next, `Deleted audio: ${audio.title}`);
  }

  async function handleDeletePdf(pdfId: string) {
    const next: SaarVaultState = {
      ...vault,
      pdfs: vault.pdfs.filter((p) => p.id !== pdfId)
    };
    setSelectedPdfIds((prev) => prev.filter((id) => id !== pdfId));
    await persist(next, 'Deleted PDF/doc.');
  }

  async function handleDeleteMannan(mannanId: string) {
    const next: SaarVaultState = {
      ...vault,
      mannans: vault.mannans.filter((m) => m.id !== mannanId)
    };
    if (targetMannanId === mannanId) {
      setTargetMannanId(next.mannans[0]?.id || '');
    }
    await persist(next, 'Deleted Mannan synthesis.');
  }

  async function handleToggleListen(audio: AudioRecordItem) {
    if (showPlayer) {
      setShowPlayer(false);
      return;
    }
    const url = await resolveAudioPlaybackUrl(audio);
    if (!url) {
      setStatusNote('Audio file unavailable for playback (re-upload if needed).');
      return;
    }
    setPlaybackUrl(url);
    setShowPlayer(true);
  }

  async function handleCopyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatusNote(`Copied ${label} to clipboard.`);
    } catch {
      setStatusNote(`Copy failed — long-press the ${label} text to copy manually.`);
    }
  }

  async function handleShareExport(title: string, text: string) {
    try {
      const msg = await exportTextFile(title, text);
      setStatusNote(msg);
    } catch (err) {
      setStatusNote(`Share error: ${err instanceof Error ? err.message : 'Unable to share'}`);
    }
  }

  async function handleSaveLocalFile(title: string, text: string) {
    try {
      const msg = await saveTextToLocalDevice(title, text);
      setStatusNote(msg);
    } catch (err) {
      setStatusNote(`Local save error: ${err instanceof Error ? err.message : 'Unable to save'}`);
    }
  }

  function addSimulatedClip(clipId: string) {
    const rec = mockSource.importClipAsAudioRecord(clipId, posture);
    if (!rec) return;
    const next: SaarVaultState = { ...vault, audios: [rec, ...vault.audios] };
    setSelectedAudioId(rec.id);
    persist(next, `Added simulated clip: ${rec.title}`);
  }

  async function onAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setStatusNote(`Saving "${file.name}" (${Math.round(file.size / 1024)} KB)...`);
      const item = await ingestUploadedAudioFile(file, { posture, sourceKind: 'upload' });
      const next: SaarVaultState = { ...vault, audios: [item, ...vault.audios] };
      setSelectedAudioId(item.id);
      await persist(next, `Uploaded "${item.title}" — tap Process Selected Audio.`);
    } catch (err) {
      setStatusNote(`Upload error: ${err instanceof Error ? err.message : 'Failed to load file'}`);
    }
  }

  async function onPdfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const pdf = await ingestPdfOrTextFile(file);
      const next: SaarVaultState = { ...vault, pdfs: [pdf, ...vault.pdfs] };
      await persist(next, `Added PDF/doc: ${pdf.fileName}`);
    } catch (err) {
      setStatusNote(`PDF error: ${err instanceof Error ? err.message : 'Failed to read doc'}`);
    }
  }

  async function processSelectedAudio() {
    const audio = vault.audios.find((a) => a.id === selectedAudioId);
    if (!audio || isProcessing) return;

    const apiKey = getActiveApiKey();
    if (tier === 2 && !apiKey) {
      setShowKeyBox(true);
      setStatusNote(`Enter your ${family.toUpperCase()} API key above for Tier 2, or switch to Tier 1.`);
      return;
    }

    setIsProcessing(true);
    try {
      setStatusNote(`1/3 Shruti: Transcribing "${audio.title}"...`);
      const shruti: ShrutiArtifact = await runShruti(audio, {
        tier,
        family,
        apiKey,
        languageHint
      });

      setStatusNote(`2/3 Smaran: Structuring (${audio.posture})...`);
      const smaran: SmaranArtifact = await runSmaran(
        shruti,
        {
          tier,
          posture: audio.posture,
          providerConfig: { family, modelId: 'default', apiKey }
        },
        providerClient
      );

      setStatusNote('3/3 Mannan: Synthesizing...');
      const mannan: MannanSynthesis = await runMannanSynthesis(
        [smaran],
        {
          tier,
          intent: 'digest',
          providerConfig: { family, modelId: 'default', apiKey }
        },
        providerClient
      );

      const next: SaarVaultState = {
        ...vault,
        shrutis: [shruti, ...vault.shrutis],
        smarans: [smaran, ...vault.smarans],
        mannans: [mannan, ...vault.mannans]
      };
      setTargetMannanId(mannan.id);
      await persist(next, `Done! Processed "${audio.title}" via ${shruti.engineUsed}.`);
    } catch (err) {
      setStatusNote(`Processing error: ${err instanceof Error ? err.message : 'Failed'}`);
    } finally {
      setIsProcessing(false);
    }
  }

  async function runNotebookMix() {
    const chosenAudios = vault.audios.filter((a) => selectedAudioIds.includes(a.id));
    const chosenSmarans = vault.smarans.filter((s) => selectedSmaranIds.includes(s.id));
    const chosenPdfs = vault.pdfs.filter((p) => selectedPdfIds.includes(p.id));
    if (chosenAudios.length + chosenSmarans.length + chosenPdfs.length === 0) {
      setStatusNote('Check at least one Audio, Smaran, or PDF box before mixing.');
      return;
    }
    const existing = vault.mannans.find((m) => m.id === targetMannanId);

    const mixed = mixSourcesIntoMannan({
      tier,
      targetMode: mixMode,
      existingMannan: existing,
      audios: chosenAudios,
      smarans: chosenSmarans,
      pdfs: chosenPdfs
    });

    const nextMannans =
      mixMode === 'existing' && existing
        ? vault.mannans.map((m) => (m.id === existing.id ? mixed : m))
        : [mixed, ...vault.mannans];

    setTargetMannanId(mixed.id);
    await persist({ ...vault, mannans: nextMannans }, `Updated Mannan (${mixMode}): ${mixed.title}`);
  }

  async function syncCloudHook() {
    const res = await cloudVault.pushSnapshot(vault);
    setStatusNote(res.message);
  }

  const activeAudio: AudioRecordItem | undefined = vault.audios.find((a) => a.id === selectedAudioId);
  const audioShrutis = vault.shrutis.filter((s) => s.audioId === selectedAudioId);
  const audioSmarans = vault.smarans.filter((s) => s.audioId === selectedAudioId);
  const audioMannans = vault.mannans.filter((m) => m.sourceAudioIds.includes(selectedAudioId));

  return (
    <div
      style={{
        fontFamily: 'sans-serif',
        padding: 'max(28px, env(safe-area-inset-top)) 16px 32px',
        maxWidth: 960,
        margin: '0 auto'
      }}
    >
      <h2>Saar — Tier 2 BYOK Core</h2>
      <p><strong>Status:</strong> {statusNote}</p>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <label>
          Tier:{' '}
          <select value={tier} onChange={(e) => setTier(Number(e.target.value) as LadderTier)}>
            <option value={2}>Tier 2 (Real BYOK)</option>
            <option value={1}>Tier 1 (Offline Stub)</option>
          </select>
        </label>
        <label>
          Posture:{' '}
          <select value={posture} onChange={(e) => setPosture(e.target.value as PostureMode)}>
            <option value="swayam">Swayam</option>
            <option value="samwad">Samwad</option>
            <option value="vyakhya">Vyakhya</option>
          </select>
        </label>
        <label>
          Provider:{' '}
          <select value={family} onChange={(e) => setFamily(e.target.value as ModelFamily)}>
            <option value="google">Google Gemini</option>
            <option value="sarvam">Sarvam AI</option>
            <option value="local_llama">Local (Stub)</option>
          </select>
        </label>
        <label>
          Language:{' '}
          <select value={languageHint} onChange={(e) => setLanguageHint(e.target.value)}>
            <option value="auto">Auto / Hinglish</option>
            <option value="en-IN">English (India)</option>
            <option value="hi-IN">Hindi</option>
            <option value="mr-IN">Marathi</option>
            <option value="ta-IN">Tamil</option>
            <option value="te-IN">Telugu</option>
            <option value="bn-IN">Bengali</option>
          </select>
        </label>
        <button onClick={() => setShowKeyBox((v) => !v)}>
          {showKeyBox ? 'Hide API Keys' : 'API Keys'}
        </button>
        <button onClick={syncCloudHook}>Cloud Sync Hook</button>
        <button onClick={handleClearVault} style={{ color: '#a00' }}>Clear Vault</button>
      </div>

      {showKeyBox && (
        <div style={{ border: '1px solid #d4c9b5', background: '#f3efe6', padding: 12, marginBottom: 14 }}>
          <div style={{ marginBottom: 8 }}>
            <strong>BYOK API Keys</strong> <small>(stored only on this device)</small>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label>
              Google Gemini API Key:{' '}
              <input
                type="password"
                value={keys.googleApiKey}
                onChange={(e) => setKeys({ ...keys, googleApiKey: e.target.value })}
                placeholder="AIza..."
                style={{ width: '100%', maxWidth: 380 }}
              />
            </label>
            <label>
              Sarvam AI API Key:{' '}
              <input
                type="password"
                value={keys.sarvamApiKey}
                onChange={(e) => setKeys({ ...keys, sarvamApiKey: e.target.value })}
                placeholder="Sarvam subscription key..."
                style={{ width: '100%', maxWidth: 380 }}
              />
            </label>
            <div>
              <button onClick={handleSaveKeys}>Save Keys Locally</button>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {mockSource.getClips().map((c) => (
          <button key={c.clipId} onClick={() => addSimulatedClip(c.clipId)}>
            + Sim Clip ({c.clipId})
          </button>
        ))}
        <label>
          Upload Audio: <input type="file" accept="audio/*" onChange={onAudioUpload} />
        </label>
        <label>
          Upload PDF/Doc: <input type="file" accept=".pdf,.txt,.md" onChange={onPdfUpload} />
        </label>
      </div>

      <h3>Open — Audio &amp; Linked Shruti / Smaran / Mannan</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 16 }}>
        <div>
          {vault.audios.length === 0 && <p>No audio items yet.</p>}
          {vault.audios.map((a) => (
            <div
              key={a.id}
              onClick={() => setSelectedAudioId(a.id)}
              style={{
                padding: 8,
                marginBottom: 6,
                border: '1px solid #ccc',
                background: a.id === selectedAudioId ? '#f3efe6' : '#fff',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8
              }}
            >
              <div>
                <div><strong>{a.title}</strong></div>
                <small>{a.sourceKind} · {a.posture} · {Math.round(a.sizeBytes / 1024)} KB</small>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteAudio(a);
                }}
                title="Delete audio"
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <div>
          {activeAudio ? (
            <div>
              <h4 style={{ marginTop: 0 }}>{activeAudio.title}</h4>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <button
                  onClick={processSelectedAudio}
                  disabled={isProcessing}
                  style={{ fontWeight: 'bold' }}
                >
                  {isProcessing ? 'Processing...' : 'Process Selected Audio'}
                </button>
                <button onClick={() => handleToggleListen(activeAudio)}>
                  {showPlayer ? 'Hide Player' : 'Listen (Optional)'}
                </button>
              </div>

              {statusNote && (
                <div
                  style={{
                    marginBottom: 10,
                    padding: '6px 10px',
                    fontSize: 13,
                    background: statusNote.toLowerCase().includes('error') ? '#fdecea' : '#f3efe6',
                    border: statusNote.toLowerCase().includes('error') ? '1px solid #d93025' : '1px solid #d4c9b5',
                    color: statusNote.toLowerCase().includes('error') ? '#a50e0e' : '#1c1e21'
                  }}
                >
                  {statusNote}
                </div>
              )}

              {showPlayer && playbackUrl && (
                <div style={{ marginBottom: 10 }}>
                  <audio controls controlsList="nodownload" src={playbackUrl} style={{ width: '100%' }} />
                </div>
              )}

              <div style={{ marginBottom: 10 }}>
                <strong>Shruti ({audioShrutis.length}):</strong>
                {audioShrutis[0] && (
                  <span style={{ marginLeft: 8 }}>
                    <button onClick={() => handleCopyText('Shruti', audioShrutis[0].transcript)}>Copy</button>{' '}
                    <button onClick={() => handleSaveLocalFile(`Shruti_${activeAudio.title}`, audioShrutis[0].transcript)}>Save Local</button>{' '}
                    <button onClick={() => handleShareExport(`Shruti_${activeAudio.title}`, audioShrutis[0].transcript)}>Share .txt</button>
                  </span>
                )}
                <pre style={{ whiteSpace: 'pre-wrap', margin: '4px 0', fontFamily: 'inherit' }}>
                  {audioShrutis[0]?.transcript || '—'}
                </pre>
              </div>

              <div style={{ marginBottom: 10 }}>
                <strong>Smaran ({audioSmarans.length}):</strong>
                {audioSmarans[0] && (
                  <span style={{ marginLeft: 8 }}>
                    <button onClick={() => handleCopyText('Smaran', audioSmarans[0].summary)}>Copy</button>{' '}
                    <button onClick={() => handleSaveLocalFile(`Smaran_${activeAudio.title}`, audioSmarans[0].summary)}>Save Local</button>{' '}
                    <button onClick={() => handleShareExport(`Smaran_${activeAudio.title}`, audioSmarans[0].summary)}>Share .txt</button>
                  </span>
                )}
                <pre style={{ whiteSpace: 'pre-wrap', margin: '4px 0', fontFamily: 'inherit' }}>
                  {audioSmarans[0]?.summary || '—'}
                </pre>
              </div>

              <p><strong>Mannan ({audioMannans.length}):</strong> {audioMannans[0]?.title || '—'}</p>
            </div>
          ) : (
            <p>Select or add an audio clip to process.</p>
          )}
        </div>
      </div>

      <h3 style={{ marginTop: 24 }}>Notebook Mixer — Combine Audios, Smaran &amp; PDFs into Mannan</h3>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        <select value={mixMode} onChange={(e) => setMixMode(e.target.value as 'new' | 'existing')}>
          <option value="new">Create New Mannan</option>
          <option value="existing">Append to Existing Mannan</option>
        </select>
        {mixMode === 'existing' && (
          <select value={targetMannanId} onChange={(e) => setTargetMannanId(e.target.value)}>
            {vault.mannans.map((m) => (
              <option key={m.id} value={m.id}>{m.title}</option>
            ))}
          </select>
        )}
        <button onClick={runNotebookMix}>Mix into Mannan</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
        <div>
          <strong>Audios</strong>
          {vault.audios.map((a: AudioRecordItem) => (
            <div key={a.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selectedAudioIds.includes(a.id)}
                  onChange={(e) =>
                    setSelectedAudioIds((prev) =>
                      e.target.checked ? [...prev, a.id] : prev.filter((x) => x !== a.id)
                    )
                  }
                />{' '}
                {a.title}
              </label>
            </div>
          ))}
        </div>
        <div>
          <strong>Smaran</strong>
          {vault.smarans.map((s: SmaranArtifact) => (
            <div key={s.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selectedSmaranIds.includes(s.id)}
                  onChange={(e) =>
                    setSelectedSmaranIds((prev) =>
                      e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)
                    )
                  }
                />{' '}
                {s.title}
              </label>
            </div>
          ))}
        </div>
        <div>
          <strong>PDFs / Docs</strong>
          {vault.pdfs.map((p: PdfSourceItem) => (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <label>
                <input
                  type="checkbox"
                  checked={selectedPdfIds.includes(p.id)}
                  onChange={(e) =>
                    setSelectedPdfIds((prev) =>
                      e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                    )
                  }
                />{' '}
                {p.fileName}
              </label>
              <button onClick={() => handleDeletePdf(p.id)} title="Delete PDF">✕</button>
            </div>
          ))}
        </div>
      </div>

      <h3 style={{ marginTop: 20 }}>Saved Mannan Syntheses ({vault.mannans.length})</h3>
      {vault.mannans.map((m) => (
        <div key={m.id} style={{ border: '1px solid #ddd', padding: 10, marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong>{m.title}</strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => handleCopyText('Mannan', m.bodyMarkdown)}>Copy</button>
              <button onClick={() => handleSaveLocalFile(m.title, m.bodyMarkdown)}>Save Local</button>
              <button onClick={() => handleShareExport(m.title, m.bodyMarkdown)}>Share .txt</button>
              <button onClick={() => handleDeleteMannan(m.id)} title="Delete Mannan">✕</button>
            </div>
          </div>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{m.bodyMarkdown}</pre>
        </div>
      ))}
    </div>
  );
};
