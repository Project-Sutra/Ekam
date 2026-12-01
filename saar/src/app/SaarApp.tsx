import React, { useEffect, useState } from 'react';
import { CommonCloudVault } from '../common/cloudVault';
import {
  clearVaultState,
  deleteAudioFileFromDisk,
  EMPTY_VAULT_STATE,
  exportMarkdownFile,
  loadVaultState,
  resolveAudioPlaybackUrl,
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
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [tier, setTier] = useState<LadderTier>(1);
  const [posture, setPosture] = useState<PostureMode>('swayam');
  const [family, setFamily] = useState<ModelFamily>('google');
  const [mixMode, setMixMode] = useState<'new' | 'existing'>('new');
  const [targetMannanId, setTargetMannanId] = useState<string>('');
  const [selectedAudioIds, setSelectedAudioIds] = useState<string[]>([]);
  const [selectedSmaranIds, setSelectedSmaranIds] = useState<string[]>([]);
  const [selectedPdfIds, setSelectedPdfIds] = useState<string[]>([]);
  const [statusNote, setStatusNote] = useState<string>('Ready — Crash-proof Tier 1 Saar.');

  useEffect(() => {
    loadVaultState().then((loaded) => {
      setVault(loaded);
      if (loaded.audios[0]) setSelectedAudioId(loaded.audios[0].id);
      if (loaded.mannans[0]) setTargetMannanId(loaded.mannans[0].id);
    });
  }, []);

  useEffect(() => {
    setShowPlayer(false);
    setPlaybackUrl(null);
  }, [selectedAudioId]);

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

  async function handleExportMarkdown(title: string, markdown: string) {
    try {
      const msg = await exportMarkdownFile(`${title}.md`, markdown);
      setStatusNote(msg);
    } catch (err) {
      setStatusNote(`Export error: ${err instanceof Error ? err.message : 'Unable to export'}`);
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
      await persist(next, `Uploaded "${item.title}" — ready to process (playback optional).`);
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
    if (!audio) return;

    try {
      const shruti: ShrutiArtifact = runShruti(audio, { tier });
      const smaran: SmaranArtifact = await runSmaran(
        shruti,
        {
          tier,
          posture: audio.posture,
          providerConfig: { family, modelId: 'default' }
        },
        providerClient
      );
      const mannan: MannanSynthesis = await runMannanSynthesis(
        [smaran],
        {
          tier,
          intent: 'digest',
          providerConfig: { family, modelId: 'default' }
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
      await persist(next, `Processed "${audio.title}" through Shruti → Smaran → Mannan (Tier ${tier}).`);
    } catch (err) {
      setStatusNote(`Processing error: ${err instanceof Error ? err.message : 'Failed'}`);
    }
  }

  async function runNotebookMix() {
    const chosenAudios = vault.audios.filter((a) => selectedAudioIds.includes(a.id));
    const chosenSmarans = vault.smarans.filter((s) => selectedSmaranIds.includes(s.id));
    const chosenPdfs = vault.pdfs.filter((p) => selectedPdfIds.includes(p.id));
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
      <h2>Saar — Step-Laddered Core</h2>
      <p><strong>Status:</strong> {statusNote}</p>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <label>
          Step Tier:{' '}
          <select value={tier} onChange={(e) => setTier(Number(e.target.value) as LadderTier)}>
            <option value={1}>Tier 1 (Basic / Fast)</option>
            <option value={2}>Tier 2 (ASR / BYOK Hook)</option>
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
          Model Family:{' '}
          <select value={family} onChange={(e) => setFamily(e.target.value as ModelFamily)}>
            <option value="google">Google</option>
            <option value="sarvam">Sarvam</option>
            <option value="claude">Claude</option>
            <option value="qwen">Qwen</option>
            <option value="ai2">AI2</option>
            <option value="inkling">Inkling</option>
            <option value="meta">Meta</option>
            <option value="mistral">Mistral</option>
            <option value="deepseek">DeepSeek</option>
            <option value="local_llama">Local llama.cpp</option>
          </select>
        </label>
        <button onClick={() => persist(vault, 'Saved local vault snapshot.')}>Save Local</button>
        <button onClick={syncCloudHook}>Cloud Sync Hook</button>
        <button onClick={handleClearVault} style={{ color: '#a00' }}>Clear Vault</button>
      </div>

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
                <button onClick={processSelectedAudio} style={{ fontWeight: 'bold' }}>
                  Process Selected Audio
                </button>
                <button onClick={() => handleToggleListen(activeAudio)}>
                  {showPlayer ? 'Hide Player' : 'Listen (Optional)'}
                </button>
              </div>

              {showPlayer && playbackUrl && (
                <div style={{ marginBottom: 10 }}>
                  <audio controls controlsList="nodownload" src={playbackUrl} style={{ width: '100%' }} />
                </div>
              )}

              <p>
                <strong>Shruti ({audioShrutis.length}):</strong> {audioShrutis[0]?.transcript || '—'}
                {audioShrutis[0] && (
                  <>
                    <button
                      style={{ marginLeft: 8 }}
                      onClick={() => handleCopyText('Shruti', audioShrutis[0].transcript)}
                    >
                      Copy
                    </button>
                    <button
                      style={{ marginLeft: 6 }}
                      onClick={() =>
                        handleExportMarkdown(`Shruti_${activeAudio.title}`, `# Shruti\n\n${audioShrutis[0].transcript}`)
                      }
                    >
                      Export .md
                    </button>
                  </>
                )}
              </p>
              <p>
                <strong>Smaran ({audioSmarans.length}):</strong> {audioSmarans[0]?.summary || '—'}
                {audioSmarans[0] && (
                  <>
                    <button
                      style={{ marginLeft: 8 }}
                      onClick={() => handleCopyText('Smaran', audioSmarans[0].summary)}
                    >
                      Copy
                    </button>
                    <button
                      style={{ marginLeft: 6 }}
                      onClick={() =>
                        handleExportMarkdown(
                          `Smaran_${activeAudio.title}`,
                          `# ${audioSmarans[0].title}\n\n${audioSmarans[0].summary}\n\n${audioSmarans[0].wikiLinks.join(' ')}`
                        )
                      }
                    >
                      Export .md
                    </button>
                  </>
                )}
              </p>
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
              <button onClick={() => handleExportMarkdown(m.title, m.bodyMarkdown)}>Export .md</button>
              <button onClick={() => handleDeleteMannan(m.id)} title="Delete Mannan">✕</button>
            </div>
          </div>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{m.bodyMarkdown}</pre>
        </div>
      ))}
    </div>
  );
};
