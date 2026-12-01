import React, { useEffect, useState } from 'react';
import './saarTheme.css';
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
  saveVaultState
} from '../common/localStore';
import { CommonProviderClient } from '../common/providerClient';
import { ingestPdfOrTextFile, ingestUploadedAudioFile } from '../ingest/mediaIngestor';
import {
  cancelInAppRecording,
  pauseInAppRecording,
  resumeInAppRecording,
  startInAppRecording,
  stopAndSaveInAppRecording
} from '../ingest/voiceRecorder';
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

type ActiveTab = 'vault' | 'mixer' | 'settings';

export const SaarApp: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('vault');
  const [vault, setVault] = useState<SaarVaultState>(EMPTY_VAULT_STATE);
  const [keys, setKeys] = useState<ByokKeys>({ googleApiKey: '', sarvamApiKey: '' });
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [recSeconds, setRecSeconds] = useState<number>(0);
  const [tier, setTier] = useState<LadderTier>(2);
  const [posture, setPosture] = useState<PostureMode>('swayam');
  const [family, setFamily] = useState<ModelFamily>('sarvam');
  const [languageHint, setLanguageHint] = useState<string>('auto');
  const [mixMode, setMixMode] = useState<'new' | 'existing'>('new');
  const [targetMannanId, setTargetMannanId] = useState<string>('');
  const [selectedAudioIds, setSelectedAudioIds] = useState<string[]>([]);
  const [selectedSmaranIds, setSelectedSmaranIds] = useState<string[]>([]);
  const [selectedPdfIds, setSelectedPdfIds] = useState<string[]>([]);
  const [statusNote, setStatusNote] = useState<string>('Ready — Upload audio to begin Shruti → Smaran → Mannan.');

  useEffect(() => {
    loadVaultState().then((loaded) => {
      setVault(loaded);
      if (loaded.audios[0]) setSelectedAudioId(loaded.audios[0].id);
      if (loaded.mannans[0]) setTargetMannanId(loaded.mannans[0].id);
    });
    loadByokKeys().then((loadedKeys) => {
      setKeys(loadedKeys);
    });
  }, []);

  useEffect(() => {
    setShowPlayer(false);
    setPlaybackUrl(null);
  }, [selectedAudioId]);

  useEffect(() => {
    if (recState !== 'recording') return;
    const timer = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recState]);

  function formatTimer(totalSec: number): string {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  async function handleStartRecording() {
    try {
      await startInAppRecording();
      setRecSeconds(0);
      setRecState('recording');
      setStatusNote(`Recording (${posture})...`);
    } catch (err) {
      setStatusNote(`Mic error: ${err instanceof Error ? err.message : 'Unable to start recording'}`);
    }
  }

  async function handlePauseResumeRecording() {
    try {
      if (recState === 'recording') {
        await pauseInAppRecording();
        setRecState('paused');
        setStatusNote('Recording paused.');
      } else if (recState === 'paused') {
        await resumeInAppRecording();
        setRecState('recording');
        setStatusNote(`Recording (${posture})...`);
      }
    } catch (err) {
      setStatusNote(`Mic error: ${err instanceof Error ? err.message : 'Pause/resume failed'}`);
    }
  }

  async function handleStopAndSaveRecording() {
    try {
      setStatusNote('Saving recording...');
      const item = await stopAndSaveInAppRecording(posture);
      setRecState('idle');
      setRecSeconds(0);
      const next: SaarVaultState = { ...vault, audios: [item, ...vault.audios] };
      setSelectedAudioId(item.id);
      await persist(next, `Saved recording "${item.title}" — ready to process.`);
    } catch (err) {
      setRecState('idle');
      setStatusNote(`Recording error: ${err instanceof Error ? err.message : 'Failed to save recording'}`);
    }
  }

  async function handleCancelRecording() {
    await cancelInAppRecording();
    setRecState('idle');
    setRecSeconds(0);
    setStatusNote('Recording cancelled.');
  }

  function getActiveApiKey(): string {
    if (family === 'sarvam') return keys.sarvamApiKey.trim();
    if (family === 'google') return keys.googleApiKey.trim();
    return keys.googleApiKey.trim();
  }

  async function handleSaveKeys() {
    await saveByokKeys(keys);
    setStatusNote('API keys saved securely on this device.');
    setActiveTab('vault');
  }

  async function persist(next: SaarVaultState, note?: string) {
    try {
      setVault(next);
      await saveVaultState(next);
      if (note) setStatusNote(note);
    } catch (err) {
      setStatusNote(`Save error: ${err instanceof Error ? err.message : 'Unknown error'}`);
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
    await persist(next, 'Deleted document.');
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
      setActiveTab('vault');
      await persist(next, `Uploaded "${item.title}" — ready to process.`);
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
      await persist(next, `Added document: ${pdf.fileName}`);
    } catch (err) {
      setStatusNote(`Document error: ${err instanceof Error ? err.message : 'Failed to read doc'}`);
    }
  }

  async function processSelectedAudio() {
    const audio = vault.audios.find((a) => a.id === selectedAudioId);
    if (!audio || isProcessing) return;

    const isOfflineWhisper = family === 'local_llama';
    const effectiveTier: LadderTier = isOfflineWhisper ? 1 : tier;
    const apiKey = isOfflineWhisper ? '' : getActiveApiKey();

    if (effectiveTier === 2 && !apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${family.toUpperCase()} API key in Settings for Tier 2.`);
      return;
    }

    setIsProcessing(true);
    try {
      const shruti: ShrutiArtifact = await runShruti(audio, {
        tier: effectiveTier,
        family,
        apiKey,
        languageHint,
        onProgress: (msg) => setStatusNote(msg)
      });

      setStatusNote(`2/3 Smaran: Structuring (${audio.posture})...`);
      const smaran: SmaranArtifact = await runSmaran(
        shruti,
        {
          tier: effectiveTier,
          posture: audio.posture,
          providerConfig: { family, modelId: 'default', apiKey }
        },
        providerClient
      );

      setStatusNote('3/3 Mannan: Synthesizing...');
      const mannan: MannanSynthesis = await runMannanSynthesis(
        [smaran],
        {
          tier: effectiveTier,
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
      await persist(next, `Done — Processed "${audio.title}" via ${shruti.engineUsed}.`);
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
      setStatusNote('Error: Check at least one Audio, Smaran, or Document before mixing.');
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

  const isError = statusNote.toLowerCase().includes('error');
  const activeAudio: AudioRecordItem | undefined = vault.audios.find((a) => a.id === selectedAudioId);
  const audioShrutis = vault.shrutis.filter((s) => s.audioId === selectedAudioId);
  const audioSmarans = vault.smarans.filter((s) => s.audioId === selectedAudioId);
  const audioMannans = vault.mannans.filter((m) => m.sourceAudioIds.includes(selectedAudioId));

  return (
    <div className="saar-shell">
      <header className="saar-header">
        <div className="saar-brand">
          <div className="saar-bindu" aria-hidden="true">
            <div className="saar-bindu-dot" />
          </div>
          <div>
            <h1 className="saar-title">Saar</h1>
            <p className="saar-subtitle">Shruti · Smaran · Mannan</p>
          </div>
        </div>
        <span className="saar-badge">
          {family === 'local_llama' ? 'Offline Whisper · On-Device' : tier === 2 ? `${family === 'sarvam' ? 'Sarvam' : 'Gemini'} · Tier 2` : 'Offline · Tier 1'}
        </span>
      </header>

      <nav className="saar-tabs" aria-label="Saar Sections">
        <button
          className={`saar-tab ${activeTab === 'vault' ? 'active' : ''}`}
          onClick={() => setActiveTab('vault')}
        >
          Vault ({vault.audios.length})
        </button>
        <button
          className={`saar-tab ${activeTab === 'mixer' ? 'active' : ''}`}
          onClick={() => setActiveTab('mixer')}
        >
          Mannan Mixer ({vault.mannans.length})
        </button>
        <button
          className={`saar-tab ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          Keys &amp; Settings
        </button>
      </nav>

      <div className={`saar-status ${isError ? 'error' : ''}`}>{statusNote}</div>

      {activeTab === 'vault' && (
        <>
          <section className="saar-card">
            {recState !== 'idle' && (
              <div className="saar-rec-bar">
                <div className="saar-rec-indicator">
                  <span className={`saar-rec-dot ${recState === 'paused' ? 'paused' : ''}`} />
                  <span>
                    {recState === 'paused' ? 'Paused' : 'Recording'} ({posture}) · {formatTimer(recSeconds)}
                  </span>
                </div>
                <div className="saar-controls-row">
                  <button className="saar-btn saar-btn-sm" onClick={handlePauseResumeRecording}>
                    {recState === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                  <button className="saar-btn saar-btn-primary saar-btn-sm" onClick={handleStopAndSaveRecording}>
                    Stop &amp; Save
                  </button>
                  <button className="saar-btn saar-btn-sm" onClick={handleCancelRecording}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="saar-controls-row">
              {recState === 'idle' && (
                <button className="saar-btn saar-btn-record" onClick={handleStartRecording}>
                  ● Record
                </button>
              )}
              <label className="saar-upload-label">
                + Upload Audio
                <input type="file" accept="audio/*" onChange={onAudioUpload} />
              </label>

              <div className="saar-field">
                <span>Posture</span>
                <select
                  className="saar-select"
                  value={posture}
                  onChange={(e) => setPosture(e.target.value as PostureMode)}
                >
                  <option value="swayam">Swayam (Solo)</option>
                  <option value="samwad">Samwad (Group)</option>
                  <option value="vyakhya">Vyakhya (Talk)</option>
                </select>
              </div>

              <div className="saar-field">
                <span>Provider</span>
                <select
                  className="saar-select"
                  value={family}
                  onChange={(e) => setFamily(e.target.value as ModelFamily)}
                >
                  <option value="sarvam">Sarvam AI (Long Audio)</option>
                  <option value="google">Google Gemini</option>
                  <option value="local_llama">Offline Whisper (On-Device)</option>
                </select>
              </div>

              <div className="saar-field">
                <span>Language</span>
                <select
                  className="saar-select"
                  value={languageHint}
                  onChange={(e) => setLanguageHint(e.target.value)}
                >
                  <option value="auto">Auto / Hinglish</option>
                  <option value="en-IN">English (India)</option>
                  <option value="hi-IN">Hindi</option>
                  <option value="mr-IN">Marathi</option>
                  <option value="ta-IN">Tamil</option>
                  <option value="te-IN">Telugu</option>
                  <option value="bn-IN">Bengali</option>
                </select>
              </div>
            </div>
          </section>

          <div className="saar-workspace">
            <section className="saar-card">
              <h2 className="saar-section-title">Recordings</h2>
              {vault.audios.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--charcoal-muted)', margin: 0 }}>
                  No audio yet. Tap <strong>+ Upload Audio</strong> above to begin.
                </p>
              ) : (
                vault.audios.map((a) => (
                  <div
                    key={a.id}
                    onClick={() => setSelectedAudioId(a.id)}
                    className={`saar-audio-item ${a.id === selectedAudioId ? 'selected' : ''}`}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {a.title}
                      </div>
                      <small style={{ color: 'var(--charcoal-muted)' }}>
                        {a.posture} · {Math.round(a.sizeBytes / 1024)} KB
                      </small>
                    </div>
                    <button
                      className="saar-btn saar-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteAudio(a);
                      }}
                      title="Delete audio"
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
            </section>

            <section className="saar-card">
              {activeAudio ? (
                <div>
                  <h2 className="saar-section-title">{activeAudio.title}</h2>
                  <div className="saar-controls-row" style={{ marginBottom: 12 }}>
                    <button
                      className="saar-btn saar-btn-primary"
                      onClick={processSelectedAudio}
                      disabled={isProcessing}
                    >
                      {isProcessing ? 'Processing...' : 'Process Audio'}
                    </button>
                    <button className="saar-btn" onClick={() => handleToggleListen(activeAudio)}>
                      {showPlayer ? 'Hide Player' : 'Listen (Optional)'}
                    </button>
                  </div>

                  {showPlayer && playbackUrl && (
                    <div style={{ marginBottom: 12 }}>
                      <audio controls controlsList="nodownload" src={playbackUrl} style={{ width: '100%' }} />
                    </div>
                  )}

                  <div className="saar-artifact">
                    <div className="saar-artifact-head">
                      <span className="saar-artifact-label">Shruti · Transcript</span>
                      {audioShrutis[0] && (
                        <div className="saar-controls-row">
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleCopyText('Shruti', audioShrutis[0].transcript)}
                          >
                            Copy
                          </button>
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleShareExport(`Shruti_${activeAudio.title}`, audioShrutis[0].transcript)}
                          >
                            Share .txt
                          </button>
                        </div>
                      )}
                    </div>
                    <pre className="saar-pre">{audioShrutis[0]?.transcript || '—'}</pre>
                  </div>

                  <div className="saar-artifact">
                    <div className="saar-artifact-head">
                      <span className="saar-artifact-label">Smaran · Reflection</span>
                      {audioSmarans[0] && (
                        <div className="saar-controls-row">
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleCopyText('Smaran', audioSmarans[0].summary)}
                          >
                            Copy
                          </button>
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleShareExport(`Smaran_${activeAudio.title}`, audioSmarans[0].summary)}
                          >
                            Share .txt
                          </button>
                        </div>
                      )}
                    </div>
                    <pre className="saar-pre">{audioSmarans[0]?.summary || '—'}</pre>
                  </div>

                  {audioMannans[0] && (
                    <div className="saar-artifact">
                      <div className="saar-artifact-head">
                        <span className="saar-artifact-label">Mannan · Synthesis</span>
                        <div className="saar-controls-row">
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleCopyText('Mannan', audioMannans[0].bodyMarkdown)}
                          >
                            Copy
                          </button>
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={() => handleShareExport(audioMannans[0].title, audioMannans[0].bodyMarkdown)}
                          >
                            Share .txt
                          </button>
                        </div>
                      </div>
                      <pre className="saar-pre">{audioMannans[0].bodyMarkdown}</pre>
                    </div>
                  )}
                </div>
              ) : (
                <p style={{ fontSize: 14, color: 'var(--charcoal-muted)', margin: 0 }}>
                  Select or upload a recording to run Shruti, Smaran, and Mannan.
                </p>
              )}
            </section>
          </div>
        </>
      )}

      {activeTab === 'mixer' && (
        <>
          <section className="saar-card">
            <h2 className="saar-section-title">Notebook Mixer</h2>
            <div className="saar-controls-row">
              <label className="saar-upload-label">
                + Upload PDF / Doc
                <input type="file" accept=".pdf,.txt,.md" onChange={onPdfUpload} />
              </label>
              <select
                className="saar-select"
                value={mixMode}
                onChange={(e) => setMixMode(e.target.value as 'new' | 'existing')}
              >
                <option value="new">Create New Mannan</option>
                <option value="existing">Append to Existing</option>
              </select>
              {mixMode === 'existing' && (
                <select
                  className="saar-select"
                  value={targetMannanId}
                  onChange={(e) => setTargetMannanId(e.target.value)}
                >
                  {vault.mannans.map((m) => (
                    <option key={m.id} value={m.id}>{m.title}</option>
                  ))}
                </select>
              )}
              <button className="saar-btn saar-btn-primary" onClick={runNotebookMix}>
                Mix into Mannan
              </button>
            </div>

            <div className="saar-mixer-grid">
              <div>
                <strong style={{ fontSize: 13 }}>Audios</strong>
                {vault.audios.map((a) => (
                  <label key={a.id} className="saar-check-row">
                    <span>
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
                    </span>
                  </label>
                ))}
              </div>

              <div>
                <strong style={{ fontSize: 13 }}>Smaran Notes</strong>
                {vault.smarans.map((s) => (
                  <label key={s.id} className="saar-check-row">
                    <span>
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
                    </span>
                  </label>
                ))}
              </div>

              <div>
                <strong style={{ fontSize: 13 }}>PDFs / Docs</strong>
                {vault.pdfs.map((p: PdfSourceItem) => (
                  <div key={p.id} className="saar-check-row">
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
                    <button className="saar-btn saar-btn-sm" onClick={() => handleDeletePdf(p.id)}>✕</button>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="saar-card">
            <h2 className="saar-section-title">Saved Mannan Syntheses ({vault.mannans.length})</h2>
            {vault.mannans.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--charcoal-muted)', margin: 0 }}>
                No Mannan syntheses yet.
              </p>
            ) : (
              vault.mannans.map((m) => (
                <div key={m.id} className="saar-artifact">
                  <div className="saar-artifact-head">
                    <span className="saar-artifact-label">{m.title}</span>
                    <div className="saar-controls-row">
                      <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Mannan', m.bodyMarkdown)}>
                        Copy
                      </button>
                      <button
                        className="saar-btn saar-btn-sm"
                        onClick={() => handleShareExport(m.title, m.bodyMarkdown)}
                      >
                        Share .txt
                      </button>
                      <button className="saar-btn saar-btn-sm" onClick={() => handleDeleteMannan(m.id)}>
                        ✕
                      </button>
                    </div>
                  </div>
                  <pre className="saar-pre">{m.bodyMarkdown}</pre>
                </div>
              ))
            )}
          </section>
        </>
      )}

      {activeTab === 'settings' && (
        <section className="saar-card">
          <h2 className="saar-section-title">BYOK Keys &amp; Vault Settings</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 440 }}>
            <label className="saar-field">
              <span>Sarvam AI API Key (stored only on this device)</span>
              <input
                className="saar-input"
                type="password"
                value={keys.sarvamApiKey}
                onChange={(e) => setKeys({ ...keys, sarvamApiKey: e.target.value })}
                placeholder="Sarvam subscription key..."
              />
            </label>

            <label className="saar-field">
              <span>Google Gemini API Key (stored only on this device)</span>
              <input
                className="saar-input"
                type="password"
                value={keys.googleApiKey}
                onChange={(e) => setKeys({ ...keys, googleApiKey: e.target.value })}
                placeholder="AIza..."
              />
            </label>

            <label className="saar-field">
              <span>Processing Tier</span>
              <select
                className="saar-select"
                value={tier}
                onChange={(e) => setTier(Number(e.target.value) as LadderTier)}
              >
                <option value={2}>Tier 2 (Live BYOK — Sarvam / Gemini)</option>
                <option value={1}>Tier 1 (Offline Stub)</option>
              </select>
            </label>

            <div className="saar-controls-row" style={{ marginTop: 4 }}>
              <button className="saar-btn saar-btn-primary" onClick={handleSaveKeys}>
                Save Keys
              </button>
              <button className="saar-btn" onClick={syncCloudHook}>
                Cloud Sync Hook
              </button>
              <button className="saar-btn saar-btn-danger" onClick={handleClearVault}>
                Clear Vault
              </button>
            </div>

            <div className="saar-artifact">
              <span className="saar-artifact-label" style={{ fontSize: 15 }}>Simulated Test Clips</span>
              <div className="saar-controls-row" style={{ marginTop: 8 }}>
                {mockSource.getClips().map((c) => (
                  <button
                    key={c.clipId}
                    className="saar-btn saar-btn-sm"
                    onClick={() => {
                      addSimulatedClip(c.clipId);
                      setActiveTab('vault');
                    }}
                  >
                    + {c.clipId}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
