import React, { useEffect, useState } from 'react';
import './saarTheme.css';
import { CommonCloudVault } from '../common/cloudVault';
import { exportArtifactFormatted, ExportFormat } from '../common/exportFormats';
import {
  ByokKeys,
  clearVaultState,
  deleteAudioFileFromDisk,
  EMPTY_VAULT_STATE,
  loadByokKeys,
  loadVaultState,
  resolveAudioPlaybackUrl,
  saveByokKeys,
  saveVaultState
} from '../common/localStore';
import { CommonProviderClient } from '../common/providerClient';
import {
  DEFAULT_VAULT_CAP_MB,
  evaluateKshanStorageRag,
  evaluateVaultStorageRag,
  formatBytesCompact,
  loadVaultCapMb,
  purgeDistilledTapeAudio,
  saveVaultCapMb,
  StorageRagStatus
} from '../common/storageMonitor';
import {
  buildMindmapTree,
  exportFreeMindMm,
  exportOpml,
  exportSutramandalJson,
  saveAndShareMindmapFile
} from '../export/mindmapExporter';
import { validateAudioFile } from '../ingest/audioGuard';
import { ingestPdfOrTextFile, ingestUploadedAudioFile } from '../ingest/mediaIngestor';
import { detectPostureFromBlob, PostureSelection } from '../ingest/postureClassifier';
import {
  cancelInAppRecording,
  pauseInAppRecording,
  resumeInAppRecording,
  startInAppRecording,
  stopAndSaveInAppRecording
} from '../ingest/voiceRecorder';
import { KshanManifest, probeKshanDevice } from '../kshan/kshanProtocol';
import { MockKshanaClipSource } from '../kshana/mockClips';
import { runMannanSynthesis } from '../mannan/mannanEngine';
import { runLiveNotebookMix } from '../mannan/notebookMixer';
import { DiarizedShrutiArtifact, runShruti, WhisperModelSize } from '../shruti/shrutiEngine';
import { applySpeakerMap, extractSpeakersFromTranscript } from '../shruti/speakerUtils';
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
import {
  backupVaultToGoogleDrive,
  buildVaultBackupJson,
  EcosystemSyncConfig,
  handoffToSutramandal,
  loadEcosystemSyncConfig,
  mergeVaultBackupJson,
  restoreVaultFromGoogleDrive,
  saveEcosystemSyncConfig
} from '../common/ecosystemSync';
import {
  DEFAULT_PER_STAGE_CONFIG,
  loadPerStageModelConfig,
  MODEL_CATALOG,
  PerStageModelConfig,
  resolveStageExecution,
  runSmaranResilient,
  savePerStageModelConfig
} from '../common/modelCatalog';
import {
  detectPwaEnvironment,
  registerSaarPwaServiceWorker,
  unlockIosWebAudio
} from '../ingest/iosAudioHelper';
import {
  loadCustomLogoUrl,
  SaarLogoMark,
  saveCustomLogoUrl
} from './SaarLogoMark';
import { FolioReader, FolioRunItem, FolioSheet } from './FolioReader';
import { KshanSyncSheet } from './KshanSyncSheet';
import { useFormFactor } from './useFormFactor';
import { YantraKeyringPanel } from '../components/YantraKeyringPanel';
import { getSaarProviderKeys } from '../services/yantra';
const mockSource = new MockKshanaClipSource();
const cloudVault = new CommonCloudVault();
const providerClient = new CommonProviderClient();

type ActiveTab = 'vault' | 'manthan' | 'settings';
type RunMode = 'shruti_only' | 'shruti_smaran' | 'all_3';
type CaptureMode = 'record' | 'import';

function getCodecBadge(audio?: AudioRecordItem): string {
  if (!audio) return 'IDLE';
  if (audio.sizeBytes === 0) return 'TEXT';
  const ext = audio.title.split('.').pop()?.toUpperCase();
  if (ext && ext.length <= 4 && ext !== audio.title.toUpperCase()) return ext;
  const mime = (audio.mimeType || '').toLowerCase();
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('aac')) return 'AAC';
  if (mime.includes('ogg')) return 'OGG';
  if (mime.includes('webm')) return 'WEBM';
  return 'PCM';
}

export const SaarApp: React.FC = () => {
  const formFactor = useFormFactor();
  const [activeTab, setActiveTab] = useState<ActiveTab>('vault');
  const [captureMode, setCaptureMode] = useState<CaptureMode>('record');
  const [activeSheet, setActiveSheet] = useState<FolioSheet>('shruti');
  const [vault, setVault] = useState<SaarVaultState>(EMPTY_VAULT_STATE);
  const [keys, setKeys] = useState<ByokKeys>({ googleApiKey: '', sarvamApiKey: '' });
  const [vaultCapMb, setVaultCapMb] = useState<number>(() => loadVaultCapMb());
  const [vaultRag, setVaultRag] = useState<StorageRagStatus>(() => ({
    level: 'green',
    usedBytes: 0,
    limitBytes: DEFAULT_VAULT_CAP_MB * 1024 * 1024,
    percent: 0,
    label: `0 KB / ${DEFAULT_VAULT_CAP_MB} MB`,
    reclaimableAudioBytes: 0,
    reclaimableTapeCount: 0
  }));
  const [kshanManifest, setKshanManifest] = useState<KshanManifest | null>(null);
  const [isKshanSyncOpen, setIsKshanSyncOpen] = useState<boolean>(false);
  const [pushedManifest, setPushedManifest] = useState<KshanManifest | null>(null);
  const [stageModels, setStageModels] = useState<PerStageModelConfig>(() =>
    loadPerStageModelConfig()
  );
  const [ecosystemCfg, setEcosystemCfg] = useState<EcosystemSyncConfig>(() =>
    loadEcosystemSyncConfig()
  );
  const [customLogoUrl, setCustomLogoUrl] = useState<string>(() => loadCustomLogoUrl());
  const [isDriveSyncing, setIsDriveSyncing] = useState<boolean>(false);
  const pwaEnv = detectPwaEnvironment();

  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [recSeconds, setRecSeconds] = useState<number>(0);
  const [tier, setTier] = useState<LadderTier>(2);
  // Default posture to 'auto' so Saar classifies Swayam / Samwad / Vyakhya automatically
  const [postureSelection, setPostureSelection] = useState<PostureSelection>('auto');
  const [family, setFamily] = useState<ModelFamily>('sarvam');
  const [languageHint, setLanguageHint] = useState<string>('auto');
  const [whisperModel, setWhisperModel] = useState<WhisperModelSize>('base');
  const [vyakhyaDiarize, setVyakhyaDiarize] = useState<boolean>(false);
  const [mixMode, setMixMode] = useState<'new' | 'existing'>('new');
  const [targetMannanId, setTargetMannanId] = useState<string>('');
  // Default rotary knob detent to 'shruti_smaran' so running a tape produces Shruti + Smaran together
  const [runMode, setRunMode] = useState<RunMode>('shruti_smaran');
  const [isMixing, setIsMixing] = useState<boolean>(false);
  const [selectedShrutiIds, setSelectedShrutiIds] = useState<string[]>([]);
  const [selectedSmaranIds, setSelectedSmaranIds] = useState<string[]>([]);
  const [selectedPdfIds, setSelectedPdfIds] = useState<string[]>([]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string>(
    'READY — Flip lever to REC/IMP or open Kshan Sync.'
  );

  useEffect(() => {
    loadVaultState().then((loaded) => {
      setVault(loaded);
      if (loaded.audios[0]) setSelectedAudioId(loaded.audios[0].id);
      if (loaded.mannans[0]) setTargetMannanId(loaded.mannans[0].id);
    });
    loadByokKeys().then((loadedKeys) => {
      setKeys(loadedKeys);
    });
    // Register offline PWA service worker on web/iOS Safari
    registerSaarPwaServiceWorker();
    // Zero-config background Kshan probe on startup
    probeKshanDevice(false).then((m) => setKshanManifest(m));
  }, []);

  // Listen for incoming Kshan push events and open the exact same KshanSyncSheet UI
  useEffect(() => {
    const handleKshanPush = (e: Event) => {
      const detail = (e as CustomEvent<KshanManifest>).detail;
      if (detail && Array.isArray(detail.clips)) {
        setPushedManifest(detail);
        setKshanManifest(detail);
        setIsKshanSyncOpen(true);
        setStatusNote(`KSHAN PUSH: ${detail.clips.length} clip(s) ready for review.`);
      }
    };
    window.addEventListener('kshan:push', handleKshanPush);
    return () => window.removeEventListener('kshan:push', handleKshanPush);
  }, []);

  useEffect(() => {
    evaluateVaultStorageRag(vault, vaultCapMb).then(setVaultRag);
  }, [vault, vaultCapMb]);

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

  function cycleRunMode() {
    setRunMode((prev) =>
      prev === 'shruti_only' ? 'shruti_smaran' : prev === 'shruti_smaran' ? 'all_3' : 'shruti_only'
    );
  }

  function knobRotationDeg(): number {
    if (runMode === 'shruti_only') return -42;
    if (runMode === 'shruti_smaran') return 0;
    return 42;
  }

  async function handleStartRecording() {
    try {
      await unlockIosWebAudio();
      await startInAppRecording();
      setRecSeconds(0);
      setRecState('recording');
      setStatusNote(`REC LIVE · ${postureSelection.toUpperCase()} · Capturing audio...`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Unable to start recording'}`);
    }
  }

  async function handlePauseResumeRecording() {
    try {
      if (recState === 'recording') {
        await pauseInAppRecording();
        setRecState('paused');
        setStatusNote('REC PAUSED.');
      } else if (recState === 'paused') {
        await resumeInAppRecording();
        setRecState('recording');
        setStatusNote(`REC LIVE · ${postureSelection.toUpperCase()} · Capturing audio...`);
      }
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Pause/resume failed'}`);
    }
  }

  async function handleStopAndSaveRecording() {
    try {
      setStatusNote('ANALYZING & SAVING RECORDING...');
      const initialPosture: PostureMode =
        postureSelection === 'auto' ? 'swayam' : postureSelection;
      const item = await stopAndSaveInAppRecording(initialPosture);
      setRecState('idle');
      setRecSeconds(0);

      let resolvedPosture = initialPosture;
      let detectNote = '';
      if (postureSelection === 'auto') {
        const url = await resolveAudioPlaybackUrl(item);
        if (url) {
          const blob = await (await fetch(url)).blob();
          const detected = await detectPostureFromBlob(blob, item.title);
          resolvedPosture = detected.posture;
          item.posture = resolvedPosture;
          detectNote = ` · Auto-detected ${resolvedPosture.toUpperCase()}`;
        }
      }

      const next: SaarVaultState = { ...vault, audios: [item, ...vault.audios] };
      setSelectedAudioId(item.id);
      await persist(
        next,
        `SAVED "${item.title}"${detectNote} — Ready for ${
          runMode === 'shruti_only'
            ? 'Shruti'
            : runMode === 'shruti_smaran'
            ? 'Shruti + Smaran'
            : 'All 3 Stages'
        }.`
      );
    } catch (err) {
      setRecState('idle');
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Failed to save recording'}`);
    }
  }

  async function handleCancelRecording() {
    await cancelInAppRecording();
    setRecState('idle');
    setRecSeconds(0);
    setStatusNote('RECORDING CANCELLED.');
  }
  
function getEffectiveKeys(): ByokKeys {
    const yk = getSaarProviderKeys();
    return {
      sarvamApiKey: yk.sarvamApiKey || keys.sarvamApiKey.trim(),
      googleApiKey: yk.googleApiKey || keys.googleApiKey.trim(),
    };
}
  
  function getActiveApiKey(): string {
    if (family === 'sarvam') return keys.sarvamApiKey.trim();
    if (family === 'google') return keys.googleApiKey.trim();
    return keys.googleApiKey.trim();
  }

  async function handleSaveKeys() {
    await saveByokKeys(keys);
    savePerStageModelConfig(stageModels);
    saveEcosystemSyncConfig(ecosystemCfg);
    saveCustomLogoUrl(customLogoUrl);
    const savedCap = saveVaultCapMb(vaultCapMb);
    setVaultCapMb(savedCap);
    setStatusNote(`SETTINGS SAVED (VAULT CAP: ${savedCap} MB).`);
    setActiveTab('vault');
  }

  async function handlePurgeDistilledAudio() {
    const res = await purgeDistilledTapeAudio(vault);
    if (res.purgedCount === 0) {
      setStatusNote('NO DISTILLED AUDIO TO PURGE — All existing text preserved.');
      return;
    }
    await persist(
      res.nextVault,
      `RECLAIMED ${formatBytesCompact(res.freedBytes)} across ${res.purgedCount} distilled tape(s).`
    );
  }

  async function persist(next: SaarVaultState, note?: string) {
    try {
      setVault(next);
      await saveVaultState(next);
      if (note) setStatusNote(note);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Save failed'}`);
    }
  }

  async function handleClearVault() {
    await clearVaultState();
    setVault({ ...EMPTY_VAULT_STATE });
    setSelectedAudioId('');
    setTargetMannanId('');
    setSelectedShrutiIds([]);
    setSelectedSmaranIds([]);
    setSelectedPdfIds([]);
    setShowPlayer(false);
    setPlaybackUrl(null);
    setStatusNote('VAULT CLEARED.');
  }

  async function handleDeleteAudio(audio: AudioRecordItem) {
    if (audio.storagePath) {
      await deleteAudioFileFromDisk(audio.storagePath);
    }
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.filter((a) => a.id !== audio.id),
      shrutis: vault.shrutis.filter((s) => s.audioId !== audio.id),
      smarans: vault.smarans.filter((s) => s.audioId !== audio.id)
    };
    if (selectedAudioId === audio.id) {
      setSelectedAudioId(next.audios[0]?.id || '');
    }
    setSelectedShrutiIds((prev) =>
      prev.filter((id) => !vault.shrutis.some((s) => s.id === id && s.audioId === audio.id))
    );
    await persist(next, `DELETED "${audio.title}".`);
  }

  async function handleCycleTapePosture(audio: AudioRecordItem) {
    const order: PostureMode[] = ['swayam', 'samwad', 'vyakhya'];
    const nextPosture = order[(order.indexOf(audio.posture) + 1) % order.length];
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.map((a) => (a.id === audio.id ? { ...a, posture: nextPosture } : a))
    };
    await persist(next, `POSTURE SET TO ${nextPosture.toUpperCase()} FOR "${audio.title}".`);
  }

  async function handleDeletePdf(pdfId: string) {
    const next: SaarVaultState = {
      ...vault,
      pdfs: vault.pdfs.filter((p) => p.id !== pdfId)
    };
    setSelectedPdfIds((prev) => prev.filter((id) => id !== pdfId));
    await persist(next, 'DELETED DOCUMENT.');
  }

  async function handleDeleteMannan(mannanId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      mannans: vault.mannans.filter((m) => m.id !== mannanId)
    };
    if (targetMannanId === mannanId) {
      setTargetMannanId(next.mannans[0]?.id || '');
    }
    await persist(next, 'DELETED MANNAN SYNTHESIS.');
  }

  async function handleToggleListen(audio: AudioRecordItem) {
    if (audio.sizeBytes === 0 || !audio.storagePath) {
      setStatusNote('Raw audio purged to save Vault space — full text remains in Folio.');
      return;
    }
    if (showPlayer) {
      setShowPlayer(false);
      return;
    }
    const url = await resolveAudioPlaybackUrl(audio);
    if (!url) {
      setStatusNote('Audio file unavailable for playback.');
      return;
    }
    setPlaybackUrl(url);
    setShowPlayer(true);
  }

  async function handleCopyText(label: string, text: string) {
    setOpenMenuId(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setStatusNote(`COPIED ${label.toUpperCase()} TO CLIPBOARD.`);
        return;
      }
    } catch {
      // fall through to textarea copy fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      setStatusNote(
        ok
          ? `COPIED ${label.toUpperCase()} TO CLIPBOARD.`
          : 'Copy unavailable — long-press text to copy.'
      );
    } catch {
      setStatusNote('Copy unavailable — long-press text to copy.');
    }
  }

  async function handleFormattedExport(title: string, text: string, format: ExportFormat) {
    setOpenMenuId(null);
    try {
      const msg = await exportArtifactFormatted(title, text, format);
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Export failed'}`);
    }
  }

  async function handleMindmapExport(
    title: string,
    text: string,
    stage: FolioSheet,
    kind: 'mm' | 'opml' | 'sutramandal'
  ) {
    setOpenMenuId(null);
    try {
      const doc = buildMindmapTree(title, text, stage);
      let msg = '';
      if (kind === 'mm') {
        msg = await saveAndShareMindmapFile(`${title}.mm`, exportFreeMindMm(doc), 'application/xml');
      } else if (kind === 'opml') {
        msg = await saveAndShareMindmapFile(`${title}.opml`, exportOpml(doc), 'text/x-opml');
      } else {
        msg = await saveAndShareMindmapFile(
          `${title}.sutramandal.json`,
          exportSutramandalJson(doc),
          'application/json'
        );
      }
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Mindmap export failed'}`);
    }
  }

  async function handleRenameAudio(audio: AudioRecordItem) {
    const nextName = window.prompt('Rename recording:', audio.title);
    if (!nextName || !nextName.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.map((a) => (a.id === audio.id ? { ...a, title: nextName.trim() } : a))
    };
    await persist(next, `RENAMED TO "${nextName.trim()}".`);
  }

  async function handleRenameShruti(shruti: ShrutiArtifact) {
    setOpenMenuId(null);
    const nextLabel = window.prompt('Rename Shruti run label:', shruti.engineUsed);
    if (!nextLabel || !nextLabel.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.map((s) =>
        s.id === shruti.id ? { ...s, engineUsed: nextLabel.trim() } : s
      )
    };
    await persist(next, `RENAMED SHRUTI TO "${nextLabel.trim()}".`);
  }

  async function handleDeleteShruti(shrutiId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.filter((s) => s.id !== shrutiId)
    };
    setSelectedShrutiIds((prev) => prev.filter((id) => id !== shrutiId));
    await persist(next, 'DELETED SHRUTI RUN.');
  }

  async function handleRenameSmaran(smaran: SmaranArtifact) {
    setOpenMenuId(null);
    const nextTitle = window.prompt('Rename Smaran reflection:', smaran.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      smarans: vault.smarans.map((s) =>
        s.id === smaran.id ? { ...s, title: nextTitle.trim() } : s
      )
    };
    await persist(next, `RENAMED SMARAN TO "${nextTitle.trim()}".`);
  }

  async function handleDeleteSmaran(smaranId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      smarans: vault.smarans.filter((s) => s.id !== smaranId)
    };
    setSelectedSmaranIds((prev) => prev.filter((id) => id !== smaranId));
    await persist(next, 'DELETED SMARAN.');
  }

  async function handleRenameMannan(mannan: MannanSynthesis) {
    setOpenMenuId(null);
    const nextTitle = window.prompt('Rename Mannan synthesis:', mannan.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      mannans: vault.mannans.map((m) =>
        m.id === mannan.id ? { ...m, title: nextTitle.trim() } : m
      )
    };
    await persist(next, `RENAMED MANNAN TO "${nextTitle.trim()}".`);
  }

  function resolveShrutiTranscript(sh: ShrutiArtifact): string {
    const map = (sh as DiarizedShrutiArtifact).speakerMap;
    return applySpeakerMap(sh.transcript, map);
  }

  async function handleRenameSpeaker(shruti: ShrutiArtifact, rawSpeaker: string) {
    const currentMap = { ...((shruti as DiarizedShrutiArtifact).speakerMap || {}) };
    const existingName = currentMap[rawSpeaker] || '';
    const nextName = window.prompt(
      `Assign name for ${rawSpeaker} (leave blank to reset):`,
      existingName
    );
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (trimmed) {
      currentMap[rawSpeaker] = trimmed;
    } else {
      delete currentMap[rawSpeaker];
    }
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.map((s) =>
        s.id === shruti.id ? ({ ...s, speakerMap: currentMap } as DiarizedShrutiArtifact) : s
      )
    };
    await persist(
      next,
      trimmed
        ? `MAPPED ${rawSpeaker.toUpperCase()} → ${trimmed.toUpperCase()}.`
        : `RESET ${rawSpeaker.toUpperCase()}.`
    );
  }

  async function handleRunSmaranFromShruti(shruti: ShrutiArtifact, audio: AudioRecordItem) {
    setOpenMenuId(null);
    if (isProcessing) return;
    const effectiveKeys = getEffectiveKeys();
    const smaranExec = resolveStageExecution('smaran', family, tier, keys, stageModels);

    if (smaranExec.tier === 2 && !smaranExec.apiKey && !keys.googleApiKey.trim()) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${smaranExec.family.toUpperCase()} API key in Keys.`);
      return;
    }

    setIsProcessing(true);
    try {
      setStatusNote(`SMARAN: Structuring from ${shruti.engineUsed}...`);
      const resolvedShruti: ShrutiArtifact = {
        ...shruti,
        transcript: resolveShrutiTranscript(shruti)
      };
      const smaran: SmaranArtifact = await runSmaranResilient(
        resolvedShruti,
        {
          tier: smaranExec.tier,
          posture: audio.posture,
          family: smaranExec.family,
          modelId: smaranExec.modelId,
          apiKey: smaranExec.apiKey,
          keys: effectiveKeys
        },
        providerClient
      );
      const taggedSmaran: SmaranArtifact = {
        ...smaran,
        title: `${audio.title} · ${smaranExec.family === 'local_llama' ? 'Offline' : smaranExec.family}`
      };
      const next: SaarVaultState = {
        ...vault,
        smarans: [taggedSmaran, ...vault.smarans]
      };
      setActiveSheet('smaran');
      await persist(next, `CREATED SMARAN FROM "${shruti.engineUsed}".`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Smaran failed'}`);
    } finally {
      setIsProcessing(false);
    }
  }

  function addSimulatedClip(clipId: string) {
    const fallbackPosture: PostureMode =
      postureSelection === 'auto' ? 'swayam' : postureSelection;
    const rec = mockSource.importClipAsAudioRecord(clipId, fallbackPosture);
    if (!rec) return;
    const next: SaarVaultState = { ...vault, audios: [rec, ...vault.audios] };
    setSelectedAudioId(rec.id);
    persist(next, `IMPORTED KSHAN CLIP: ${rec.title}`);
  }

  async function ingestVerifiedAudioFile(
    file: File,
    explicitPosture?: PostureMode,
    kshanClipId?: string
  ): Promise<boolean> {
    if (vaultRag.usedBytes + file.size > vaultRag.limitBytes) {
      setStatusNote(
        `Error: Vault storage cap (${vaultCapMb} MB) reached. Purge distilled audio in Keys first.`
      );
      return false;
    }

    const guard = await validateAudioFile(file);
    if (!guard.ok) {
      setStatusNote(`Error: ${guard.reason || 'Audio file rejected.'}`);
      return false;
    }

    let resolvedPosture: PostureMode;
    let detectLabel = '';
    if (explicitPosture) {
      resolvedPosture = explicitPosture;
      detectLabel = resolvedPosture.toUpperCase();
    } else if (postureSelection === 'auto') {
      const detected = await detectPostureFromBlob(file, file.name);
      resolvedPosture = detected.posture;
      detectLabel = `AUTO → ${resolvedPosture.toUpperCase()}`;
    } else {
      resolvedPosture = postureSelection;
      detectLabel = resolvedPosture.toUpperCase();
    }

    const item = await ingestUploadedAudioFile(file, {
      posture: resolvedPosture,
      sourceKind: 'upload'
    });
    if (kshanClipId) {
      item.id = `aud_${kshanClipId}_${Date.now()}`;
    }

    setVault((prev) => {
      const next: SaarVaultState = { ...prev, audios: [item, ...prev.audios] };
      saveVaultState(next).catch(() => {});
      return next;
    });
    setSelectedAudioId(item.id);
    setActiveTab('vault');
    setStatusNote(`IMPORTED "${item.title}" [${detectLabel}] — Voice verified.`);
    return true;
  }

  async function onAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setStatusNote(`VALIDATING & DETECTING POSTURE FOR "${file.name}"...`);
      await ingestVerifiedAudioFile(file);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Upload failed safely'}`);
    }
  }

  async function onPdfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setStatusNote(`EXTRACTING TEXT FROM "${file.name}"...`);
      const pdf = await ingestPdfOrTextFile(file);
      const charCount = pdf.extractedText.trim().length;
      const next: SaarVaultState = { ...vault, pdfs: [pdf, ...vault.pdfs] };
      await persist(
        next,
        charCount > 0
          ? `ADDED "${pdf.fileName}" (${charCount.toLocaleString()} chars extracted).`
          : `Error: "${pdf.fileName}" extracted 0 characters.`
      );
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Failed to read document'}`);
    }
  }

  async function processSelectedAudio() {
    const audio = vault.audios.find((a) => a.id === selectedAudioId);
    if (!audio || isProcessing) return;

    const effectiveKeys = getEffectiveKeys();
    const shrutiExec = resolveStageExecution('shruti', family, tier, keys, stageModels);
    const smaranExec = resolveStageExecution('smaran', family, tier, keys, stageModels);
    const mannanExec = resolveStageExecution('mannan', family, tier, keys, stageModels);

    if (shrutiExec.tier === 2 && !shrutiExec.apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${shrutiExec.family.toUpperCase()} API key in Keys.`);
      return;
    }

    setIsProcessing(true);
    try {
      const enableDiarization =
        audio.posture === 'samwad' || (audio.posture === 'vyakhya' && vyakhyaDiarize);

      const effectiveWhisperSize: WhisperModelSize =
        shrutiExec.modelId === 'whisper-small' ? 'small' : whisperModel;

      const shruti: ShrutiArtifact = await runShruti(audio, {
        tier: shrutiExec.tier,
        family: shrutiExec.family,
        apiKey: shrutiExec.apiKey,
        languageHint,
        whisperModel: effectiveWhisperSize,
        enableDiarization,
        onProgress: (msg) => setStatusNote(msg)
      });

      let nextSmarans = vault.smarans;
      let nextMannans = vault.mannans;

      if (runMode === 'shruti_smaran' || runMode === 'all_3') {
        setStatusNote(`SMARAN: Structuring reflection (${audio.posture.toUpperCase()})...`);
        const smaran: SmaranArtifact = await runSmaranResilient(
          shruti,
          {
            tier: smaranExec.tier,
            posture: audio.posture,
            family: smaranExec.family,
            modelId: smaranExec.modelId,
            apiKey: smaranExec.apiKey,
            keys: effectiveKeys
          },
          providerClient
        );
        const taggedSmaran: SmaranArtifact = {
          ...smaran,
          title: `${audio.title} · ${smaranExec.family === 'local_llama' ? 'Offline' : smaranExec.family}`
        };
        nextSmarans = [taggedSmaran, ...vault.smarans];

        if (runMode === 'all_3') {
          setStatusNote('MANNAN: Synthesizing essence...');
          const mannan: MannanSynthesis = await runMannanSynthesis(
            [taggedSmaran],
            {
              tier: mannanExec.tier,
              intent: 'digest',
              providerConfig: {
                family: mannanExec.family,
                modelId: mannanExec.modelId,
                apiKey: mannanExec.apiKey
              }
            },
            providerClient
          );
          nextMannans = [mannan, ...vault.mannans];
          setTargetMannanId(mannan.id);
        }
      }

      const next: SaarVaultState = {
        ...vault,
        shrutis: [shruti, ...vault.shrutis],
        smarans: nextSmarans,
        mannans: nextMannans
      };
      setActiveSheet(runMode === 'all_3' ? 'mannan' : runMode === 'shruti_smaran' ? 'smaran' : 'shruti');
      await persist(next, `DONE · "${audio.title}" via ${shruti.engineUsed}.`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Processing failed'}`);
    } finally {
      setIsProcessing(false);
    }
  }

  async function runManthanMix() {
    if (isMixing) return;
    const chosenShrutis = vault.shrutis
      .filter((s) => selectedShrutiIds.includes(s.id))
      .map((s) => ({ ...s, transcript: resolveShrutiTranscript(s) }));
    const chosenSmarans = vault.smarans.filter((s) => selectedSmaranIds.includes(s.id));
    const chosenPdfs = vault.pdfs.filter((p) => selectedPdfIds.includes(p.id));

    if (chosenShrutis.length + chosenSmarans.length + chosenPdfs.length === 0) {
      setStatusNote('Error: Select at least one Shruti, Smaran, or Document to churn.');
      return;
    }

    const effectiveKeys = getEffectiveKeys();
    const mannanExec = resolveStageExecution('mannan', family, tier, keys, stageModels);

    if (mannanExec.tier === 2 && !mannanExec.apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${mannanExec.family.toUpperCase()} API key in Keys.`);
      return;
    }

    const existing = vault.mannans.find((m) => m.id === targetMannanId);
    setIsMixing(true);
    try {
      setStatusNote(
        mannanExec.tier === 2
          ? `MANTHAN (${mannanExec.family.toUpperCase()}): ${
              mixMode === 'existing' && existing ? 'Merging into' : 'Churning'
            } ${chosenShrutis.length} Shruti · ${chosenSmarans.length} Smaran · ${
              chosenPdfs.length
            } PDF...`
          : 'MANTHAN: Bundling offline sources...'
      );

      const mixed = await runLiveNotebookMix(
        {
          tier: mannanExec.tier,
          targetMode: mixMode,
          existingMannan: existing,
          audios: [],
          shrutis: chosenShrutis,
          smarans: chosenSmarans,
          pdfs: chosenPdfs,
          providerConfig: {
            family: mannanExec.family,
            modelId: mannanExec.modelId,
            apiKey: mannanExec.apiKey
          }
        },
        providerClient
      );

      const nextMannans =
        mixMode === 'existing' && existing
          ? vault.mannans.map((m) => (m.id === existing.id ? mixed : m))
          : [mixed, ...vault.mannans];

      setTargetMannanId(mixed.id);
      await persist(
        { ...vault, mannans: nextMannans },
        `${mixMode === 'existing' && existing ? 'MERGED' : 'CREATED'} MANNAN: ${mixed.title}`
      );
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Manthan synthesis failed'}`);
    } finally {
      setIsMixing(false);
    }
  }

  async function syncCloudHook() {
    const res = await cloudVault.pushSnapshot(vault);
    setStatusNote(res.message);
  }

  async function handleGoogleDriveBackup() {
    if (isDriveSyncing) return;
    setIsDriveSyncing(true);
    try {
      saveEcosystemSyncConfig(ecosystemCfg);
      const msg = await backupVaultToGoogleDrive(vault, ecosystemCfg.googleOAuthClientId);
      setStatusNote(msg);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Google Drive backup failed'}`);
    } finally {
      setIsDriveSyncing(false);
    }
  }

  async function handleGoogleDriveRestore() {
    if (isDriveSyncing) return;
    setIsDriveSyncing(true);
    try {
      saveEcosystemSyncConfig(ecosystemCfg);
      const res = await restoreVaultFromGoogleDrive(vault, ecosystemCfg.googleOAuthClientId);
      await persist(res.merged, res.message);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Google Drive restore failed'}`);
    } finally {
      setIsDriveSyncing(false);
    }
  }

  async function handleLocalVaultExport() {
    try {
      const payload = buildVaultBackupJson(vault);
      const stamp = new Date().toISOString().slice(0, 10);
      const msg = await saveAndShareMindmapFile(
        `saar-vault-${stamp}.saar-vault.json`,
        payload,
        'application/json'
      );
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Backup export failed'}`);
    }
  }

  async function handleLocalVaultRestore(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const { merged, addedCount } = mergeVaultBackupJson(vault, text);
      await persist(merged, `VAULT RESTORED: Merged ${addedCount} new item(s) from ${file.name}.`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Invalid backup JSON'}`);
    }
  }

  async function handleSendToSutramandal(title: string, content: string, stage: FolioSheet) {
    setOpenMenuId(null);
    try {
      const msg = await handoffToSutramandal(
        title,
        content,
        stage,
        ecosystemCfg.sutramandalUrl
      );
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Sutramandal handoff failed'}`);
    }
  }

  function handleCustomLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) {
        setCustomLogoUrl(result);
        saveCustomLogoUrl(result);
        setStatusNote('UPDATED SAAR LOGO MARK.');
      }
    };
    reader.readAsDataURL(file);
  }

  const isError = statusNote.toLowerCase().includes('error');
  const activeAudio: AudioRecordItem | undefined = vault.audios.find((a) => a.id === selectedAudioId);
  const audioShrutis = vault.shrutis.filter((s) => s.audioId === selectedAudioId);
  const audioSmarans = vault.smarans.filter((s) => s.audioId === selectedAudioId);
  const audioMannans = vault.mannans.filter((m) => m.sourceAudioIds.includes(selectedAudioId));

  const kshanRag = evaluateKshanStorageRag(
    kshanManifest?.flashUsedBytes ?? 0,
    kshanManifest?.flashUsableBytes
  );
  const kshanLinkState = kshanManifest?.linkState || 'disconnected';

  const providerLabel =
    family === 'sarvam' ? 'SARVAM' : family === 'google' ? 'GEMINI' : 'WHISPER';

  function renderExportMenu(menuKey: string, title: string, content: string, stage: FolioSheet) {
    if (openMenuId !== menuKey) return null;
    return (
      <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'txt')}>
          <span>Plain Text</span>
          <small>.TXT</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'docx')}>
          <span>Word Document</span>
          <small>.DOCX</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'pdf')}>
          <span>PDF Document</span>
          <small>.PDF</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleMindmapExport(title, content, stage, 'mm')}>
          <span>FreeMind Map</span>
          <small>.MM</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleMindmapExport(title, content, stage, 'opml')}>
          <span>OPML Outline</span>
          <small>.OPML</small>
        </button>
        <button
          className="saar-menu-item"
          onClick={() => handleMindmapExport(title, content, stage, 'sutramandal')}
        >
          <span>Sutramandal File</span>
          <small>.JSON</small>
        </button>
        <button
          className="saar-menu-item"
          onClick={() => handleSendToSutramandal(title, content, stage)}
        >
          <span>Open in Sutramandal</span>
          <small>↗ APP</small>
        </button>
      </div>
    );
  }

  const shrutiFolioRuns: FolioRunItem[] = activeAudio
    ? audioShrutis.map((sh) => {
        const expKey = `exp_sh_${sh.id}`;
        const moreKey = `more_sh_${sh.id}`;
        const resolvedText = resolveShrutiTranscript(sh);
        const speakers = extractSpeakersFromTranscript(sh.transcript);
        const speakerMap = (sh as DiarizedShrutiArtifact).speakerMap || {};
        return {
          id: sh.id,
          label: sh.engineUsed,
          text: resolvedText,
          speakerRoster:
            speakers.length > 0 ? (
              <div className="saar-speaker-bar" aria-label="Samwad Speakers">
                <span className="saar-speaker-label">Speakers:</span>
                {speakers.map((sp) => {
                  const mapped = speakerMap[sp]?.trim();
                  return (
                    <button
                      key={sp}
                      type="button"
                      className={`saar-speaker-chip ${mapped ? 'is-named' : ''}`}
                      onClick={() => handleRenameSpeaker(sh, sp)}
                      title={`Tap to assign a name to ${sp}`}
                    >
                      <span>{mapped ? `${mapped} (${sp})` : sp}</span>
                      <span>✎</span>
                    </button>
                  );
                })}
              </div>
            ) : undefined,
          actions: (
            <>
              <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Shruti', resolvedText)}>
                Copy
              </button>
              <div className="saar-menu-wrap">
                <button
                  className="saar-btn saar-btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuId(openMenuId === expKey ? null : expKey);
                  }}
                >
                  Export ▾
                </button>
                {renderExportMenu(
                  expKey,
                  `Shruti_${sh.engineUsed}_${activeAudio.title}`,
                  resolvedText,
                  'shruti'
                )}
              </div>
              <div className="saar-menu-wrap">
                <button
                  className="saar-btn saar-btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuId(openMenuId === moreKey ? null : moreKey);
                  }}
                >
                  ⋯
                </button>
                {openMenuId === moreKey && (
                  <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="saar-menu-item"
                      onClick={() => handleRunSmaranFromShruti(sh, activeAudio)}
                      disabled={isProcessing}
                    >
                      <span>+ Run Smaran</span>
                    </button>
                    <button className="saar-menu-item" onClick={() => handleRenameShruti(sh)}>
                      <span>Rename Label</span>
                    </button>
                    <button className="saar-menu-item danger" onClick={() => handleDeleteShruti(sh.id)}>
                      <span>Delete Run</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )
        };
      })
    : [];

  const smaranFolioRuns: FolioRunItem[] = audioSmarans.map((sm) => {
    const expKey = `exp_sm_${sm.id}`;
    const moreKey = `more_sm_${sm.id}`;
    return {
      id: sm.id,
      label: sm.title,
      text: sm.summary,
      actions: (
        <>
          <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Smaran', sm.summary)}>
            Copy
          </button>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === expKey ? null : expKey);
              }}
            >
              Export ▾
            </button>
            {renderExportMenu(expKey, sm.title, sm.summary, 'smaran')}
          </div>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === moreKey ? null : moreKey);
              }}
            >
              ⋯
            </button>
            {openMenuId === moreKey && (
              <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                <button className="saar-menu-item" onClick={() => handleRenameSmaran(sm)}>
                  <span>Rename</span>
                </button>
                <button className="saar-menu-item danger" onClick={() => handleDeleteSmaran(sm.id)}>
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        </>
      )
    };
  });

  const mannanFolioRuns: FolioRunItem[] = audioMannans.map((mn) => {
    const expKey = `exp_mn_v_${mn.id}`;
    return {
      id: mn.id,
      label: mn.title,
      text: mn.bodyMarkdown,
      actions: (
        <>
          <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Mannan', mn.bodyMarkdown)}>
            Copy
          </button>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === expKey ? null : expKey);
              }}
            >
              Export ▾
            </button>
            {renderExportMenu(expKey, mn.title, mn.bodyMarkdown, 'mannan')}
          </div>
        </>
      )
    };
  });

  // All Mannan syntheses formatted for the 3D Book Folio inside Manthan
  const manthanFolioRuns: FolioRunItem[] = vault.mannans.map((m) => {
    const expKey = `exp_mn_${m.id}`;
    const moreKey = `more_mn_${m.id}`;
    return {
      id: m.id,
      label: m.title,
      text: m.bodyMarkdown,
      actions: (
        <>
          <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Mannan', m.bodyMarkdown)}>
            Copy
          </button>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === expKey ? null : expKey);
              }}
            >
              Export ▾
            </button>
            {renderExportMenu(expKey, m.title, m.bodyMarkdown, 'mannan')}
          </div>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === moreKey ? null : moreKey);
              }}
            >
              ⋯
            </button>
            {openMenuId === moreKey && (
              <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                <button className="saar-menu-item" onClick={() => handleRenameMannan(m)}>
                  <span>Rename</span>
                </button>
                <button className="saar-menu-item danger" onClick={() => handleDeleteMannan(m.id)}>
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        </>
      )
    };
  });

  return (
    <div
      className="saar-shell"
      data-form-factor={formFactor}
      onClick={() => openMenuId && setOpenMenuId(null)}
    >
      <header className="saar-topbar">
        <div className="saar-brand">
          <SaarLogoMark size={30} customLogoUrl={customLogoUrl} />
          <div>
            <h1 className="saar-title">Saar</h1>
            <p className="saar-subtitle">Shruti · Smaran · Mannan</p>
          </div>
        </div>

        <div className="saar-topbar-right">
          {/* Live Kshan Hardware Connection Indicator */}
          <button
            type="button"
            className={`saar-link-pill is-${kshanLinkState}`}
            onClick={() => {
              setPushedManifest(null);
              setIsKshanSyncOpen(true);
            }}
            title="Open Kshan ↔ Saar Device Transfer & Storage Monitor"
          >
            <i />
            <span>
              KSHAN ·{' '}
              {kshanLinkState === 'connected'
                ? 'LINKED'
                : kshanLinkState === 'simulated'
                ? 'SIM'
                : 'OFFLINE'}
            </span>
          </button>

          <nav className="saar-nav" aria-label="Saar Sections">
            <button
              className={`saar-nav-btn ${activeTab === 'vault' ? 'active' : ''}`}
              onClick={() => setActiveTab('vault')}
            >
              Vault ({vault.audios.length})
            </button>
            <button
              className={`saar-nav-btn ${activeTab === 'manthan' ? 'active' : ''}`}
              onClick={() => setActiveTab('manthan')}
            >
              Manthan ({vault.mannans.length})
            </button>
            <button
              className={`saar-nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
            >
              Keys
            </button>
          </nav>

          <div className="saar-braun-matrix" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, i) => (
              <span key={i} />
            ))}
          </div>
        </div>
      </header>

      {activeTab === 'vault' && (
        <div className="saar-atelier">
          {/* LEFT / TOP: Braun-Inspired Instrument Deck + Tape Archive */}
          <aside className="saar-deck">
            <div className="saar-aperture">
              <div className="saar-aperture-top">
                <span>
                  {getCodecBadge(activeAudio)}
                  {activeAudio ? ` · ${formatBytesCompact(activeAudio.sizeBytes)}` : ''} ·{' '}
                  {providerLabel}
                </span>
                <div className="saar-leds">
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioShrutis.length > 0 ? 'on' : ''}`} />
                    SHR
                  </span>
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioSmarans.length > 0 ? 'on' : ''}`} />
                    SMR
                  </span>
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioMannans.length > 0 ? 'on' : ''}`} />
                    MNN
                  </span>
                </div>
              </div>

              <div className={`saar-aperture-stream ${isError ? 'error' : ''}`}>
                <span>
                  {recState !== 'idle'
                    ? `${recState === 'paused' ? 'PAUSED' : 'REC'} ${formatTimer(
                        recSeconds
                      )} · ${postureSelection.toUpperCase()}`
                    : statusNote}
                </span>
                {(recState === 'recording' || isProcessing) && (
                  <span className="saar-vu" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span />
                  </span>
                )}
              </div>
            </div>

            {/* Dual RAG Storage Strip (Kshan Flash + Saar Vault) */}
            <div className="saar-deck-rags">
              <div
                className="saar-mini-rag"
                onClick={() => {
                  setPushedManifest(null);
                  setIsKshanSyncOpen(true);
                }}
                title="Tap to open Kshan transfer & storage monitor"
              >
                <div className="saar-mini-rag-row">
                  <span>KSHAN FLASH</span>
                  <span className={`saar-rag-dot is-${kshanRag.level}`} />
                </div>
                <strong style={{ fontSize: 10, color: 'var(--ink)' }}>
                  {kshanLinkState === 'disconnected'
                    ? 'Tap to Sync'
                    : `${kshanRag.percent}% · ${formatBytesCompact(kshanRag.usedBytes)}`}
                </strong>
              </div>

              <div
                className="saar-mini-rag"
                onClick={() => setActiveTab('settings')}
                title="Tap to manage Vault cap or purge distilled audio"
              >
                <div className="saar-mini-rag-row">
                  <span>SAAR VAULT</span>
                  <span className={`saar-rag-dot is-${vaultRag.level}`} />
                </div>
                <strong style={{ fontSize: 10, color: 'var(--ink)' }}>
                  {vaultRag.percent}% · {formatBytesCompact(vaultRag.usedBytes)}
                </strong>
              </div>
            </div>

            {/* 3-Detent Rotary Knob + 2-Position Record/Import Flip Lever */}
            <div className="saar-instrument-row">
              <div className="saar-dial-wrap">
                <div className="saar-dial-labels">
                  <span
                    className={`saar-dial-label ${runMode === 'shruti_only' ? 'active' : ''}`}
                    onClick={() => setRunMode('shruti_only')}
                  >
                    SHR
                  </span>
                  <span
                    className={`saar-dial-label ${runMode === 'shruti_smaran' ? 'active' : ''}`}
                    onClick={() => setRunMode('shruti_smaran')}
                  >
                    SMR
                  </span>
                  <span
                    className={`saar-dial-label ${runMode === 'all_3' ? 'active' : ''}`}
                    onClick={() => setRunMode('all_3')}
                  >
                    MNN
                  </span>
                </div>
                <button
                  type="button"
                  className="saar-knob"
                  style={{ transform: `rotate(${knobRotationDeg()}deg)` }}
                  onClick={cycleRunMode}
                  title="Tap to switch Shruti / Smaran / Mannan depth"
                  aria-label="Distillation depth knob"
                />
                <span className="saar-knob-caption">
                  {runMode === 'shruti_only'
                    ? 'Shruti Only'
                    : runMode === 'shruti_smaran'
                    ? 'Shruti + Smaran'
                    : 'All 3 Stages'}
                </span>
              </div>

              <div className="saar-actions-col">
                {recState === 'idle' ? (
                  <div className="saar-lever-row">
                    <div
                      className="saar-lever-switch"
                      data-pos={captureMode}
                      role="switch"
                      aria-checked={captureMode === 'import'}
                      aria-label="Toggle between Record and Import"
                      onClick={() =>
                        setCaptureMode((m) => (m === 'record' ? 'import' : 'record'))
                      }
                    >
                      <div className="saar-lever-track">
                        <div className="saar-lever-stalk" />
                      </div>
                      <div className="saar-lever-labels">
                        <span className={captureMode === 'record' ? 'is-selected' : ''}>REC</span>
                        <span className={captureMode === 'import' ? 'is-selected' : ''}>IMP</span>
                      </div>
                    </div>

                    {captureMode === 'record' ? (
                      <button
                        className="saar-btn saar-btn-terracotta"
                        style={{ flex: 1 }}
                        onClick={handleStartRecording}
                      >
                        ● Record
                      </button>
                    ) : (
                      <label className="saar-btn saar-btn-terracotta" style={{ flex: 1 }}>
                        + Import Voice
                        <input
                          type="file"
                          accept=".wav,.m4a,.aac,.ogg,.webm,.flac,audio/wav,audio/mp4,audio/aac,audio/ogg,audio/webm,audio/flac"
                          className="saar-file-input"
                          onChange={onAudioUpload}
                        />
                      </label>
                    )}
                  </div>
                ) : (
                  <div className="saar-capture-pair">
                    <button
                      className="saar-btn saar-btn-terracotta"
                      onClick={handleStopAndSaveRecording}
                    >
                      ■ Save
                    </button>
                    <button className="saar-btn" onClick={handlePauseResumeRecording}>
                      {recState === 'paused' ? 'Resume' : 'Pause'}
                    </button>
                  </div>
                )}

                <div className="saar-capture-pair">
                  <button
                    className="saar-btn"
                    onClick={recState !== 'idle' ? handleCancelRecording : processSelectedAudio}
                    disabled={recState === 'idle' && (!activeAudio || isProcessing)}
                  >
                    {recState !== 'idle'
                      ? 'Cancel'
                      : isProcessing
                      ? 'Distilling...'
                      : 'Run Tape'}
                  </button>

                  <button
                    className="saar-btn"
                    onClick={() => {
                      setPushedManifest(null);
                      setIsKshanSyncOpen(true);
                    }}
                  >
                    ⇄ Kshan
                  </button>
                </div>
              </div>
            </div>

            {/* Flush 3-Way Metallic Rocker (Provider) */}
            <div className="saar-rocker-group">
              <div className="saar-rocker" role="group" aria-label="AI Engine">
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'sarvam' ? 'active' : ''}`}
                  onClick={() => setFamily('sarvam')}
                >
                  Sarvam
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'google' ? 'active' : ''}`}
                  onClick={() => setFamily('google')}
                >
                  Gemini
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'local_llama' ? 'active' : ''}`}
                  onClick={() => setFamily('local_llama')}
                >
                  Whisper
                </button>
              </div>

              <div className="saar-meta-strip">
                <label style={{ minWidth: 0, maxWidth: '100%' }}>
                  LANG:{' '}
                  <select
                    className="saar-inline-select"
                    value={languageHint}
                    onChange={(e) => setLanguageHint(e.target.value)}
                  >
                    <option value="auto">Auto / Hinglish</option>
                    <option value="en-IN">English (IN)</option>
                    <option value="hi-IN">Hindi</option>
                    <option value="mr-IN">Marathi</option>
                    <option value="ta-IN">Tamil</option>
                    <option value="te-IN">Telugu</option>
                    <option value="bn-IN">Bengali</option>
                  </select>
                </label>

                <label style={{ minWidth: 0, maxWidth: '100%' }}>
                  KSHAN:{' '}
                  <select
                    className="saar-inline-select"
                    value={postureSelection}
                    onChange={(e) => setPostureSelection(e.target.value as PostureSelection)}
                  >
                    <option value="auto">Auto-Detect</option>
                    <option value="swayam">Swayam</option>
                    <option value="samwad">Samwad</option>
                    <option value="vyakhya">Vyakhya</option>
                  </select>
                </label>
              </div>

              {(family === 'local_llama' ||
                activeAudio?.posture === 'vyakhya' ||
                postureSelection === 'vyakhya') && (
                <div className="saar-meta-strip" style={{ paddingTop: 2 }}>
                  {family === 'local_llama' && (
                    <label style={{ minWidth: 0, maxWidth: '100%' }}>
                      WHISPER:{' '}
                      <select
                        className="saar-inline-select"
                        value={whisperModel}
                        onChange={(e) => setWhisperModel(e.target.value as WhisperModelSize)}
                      >
                        <option value="base">Base (Fast)</option>
                        <option value="small">Small (Hinglish)</option>
                      </select>
                    </label>
                  )}

                  {(activeAudio?.posture === 'vyakhya' || postureSelection === 'vyakhya') && (
                    <label style={{ minWidth: 0, maxWidth: '100%' }}>
                      SPEAKERS:{' '}
                      <select
                        className="saar-inline-select"
                        value={vyakhyaDiarize ? 'on' : 'off'}
                        onChange={(e) => setVyakhyaDiarize(e.target.value === 'on')}
                      >
                        <option value="off">Single</option>
                        <option value="on">Multi-Speaker</option>
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* Tape Archive */}
            <div className="saar-tapes">
              <div className="saar-deck-heading">
                <span>Tape Archive ({vault.audios.length})</span>
                <div className="saar-grille" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              </div>

              {vault.audios.length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', margin: '6px 0 0' }}>
                  No recordings yet. Flip the lever to <strong>REC</strong>/<strong>IMP</strong> or
                  tap <strong>⇄ Kshan</strong>.
                </p>
              ) : (
                <div className="saar-tape-list">
                  {vault.audios.map((a) => (
                    <div
                      key={a.id}
                      onClick={() => setSelectedAudioId(a.id)}
                      className={`saar-tape-item ${a.id === selectedAudioId ? 'selected' : ''}`}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="saar-tape-title">{a.title}</div>
                        <div className="saar-tape-meta">
                          {getCodecBadge(a)} · {a.posture} · {formatBytesCompact(a.sizeBytes)}
                        </div>
                      </div>
                      <button
                        className="saar-btn saar-btn-sm saar-btn-ghost"
                        style={{ flexShrink: 0 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteAudio(a);
                        }}
                        title="Delete tape"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>

          {/* RIGHT / BOTTOM: 3D Book-Fold Folio Reader */}
          <main className="saar-paper">
            {activeAudio ? (
              <>
                <div className="saar-paper-head">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h2 className="saar-paper-title">{activeAudio.title}</h2>
                    <div className="saar-tape-meta" style={{ marginTop: 4 }}>
                      {getCodecBadge(activeAudio)} · {formatBytesCompact(activeAudio.sizeBytes)} ·
                      POSTURE:{' '}
                      <button
                        type="button"
                        className="saar-inline-select"
                        onClick={() => handleCycleTapePosture(activeAudio)}
                        title="Tap to switch Swayam / Samwad / Vyakhya"
                      >
                        {activeAudio.posture.toUpperCase()} ▾
                      </button>
                    </div>
                  </div>
                  <div className="saar-run-actions">
                    <button
                      className="saar-btn saar-btn-sm"
                      onClick={() => handleToggleListen(activeAudio)}
                    >
                      {showPlayer ? 'Hide Audio' : 'Listen'}
                    </button>
                    <button
                      className="saar-btn saar-btn-sm"
                      onClick={() => handleRenameAudio(activeAudio)}
                    >
                      Rename
                    </button>
                  </div>
                </div>

                {showPlayer && playbackUrl && (
                  <div style={{ marginBottom: 14 }}>
                    <audio
                      controls
                      controlsList="nodownload"
                      src={playbackUrl}
                      style={{ width: '100%' }}
                    />
                  </div>
                )}

                <FolioReader
                  shrutiRuns={shrutiFolioRuns}
                  smaranRuns={smaranFolioRuns}
                  mannanRuns={mannanFolioRuns}
                  activeSheet={activeSheet}
                  onChangeSheet={setActiveSheet}
                  formFactor={formFactor}
                />
              </>
            ) : (
              <div style={{ padding: '24px 0', color: 'var(--ink-muted)' }}>
                <h2 className="saar-paper-title" style={{ marginBottom: 8 }}>
                  Ready for Distillation
                </h2>
                <p className="saar-prose" style={{ color: 'var(--ink-muted)' }}>
                  Flip the lever on the instrument deck to record a voice note, import a compliant
                  audio file, or tap <strong>⇄ Kshan</strong> to pull recordings from your Kshan
                  device.
                </p>
              </div>
            )}
          </main>
        </div>
      )}

      {activeTab === 'manthan' && (
        <div className="saar-atelier">
          {/* LEFT / TOP: Manthan Churning Deck (mirrors Vault Fold Console) */}
          <aside className="saar-deck">
            <div className="saar-aperture">
              <div className="saar-aperture-top">
                <span>MANTHAN CHURN · {providerLabel}</span>
                <span>
                  {selectedShrutiIds.length} SHR · {selectedSmaranIds.length} SMR ·{' '}
                  {selectedPdfIds.length} PDF
                </span>
              </div>
              <div className={`saar-aperture-stream ${isError ? 'error' : ''}`}>
                <span>{statusNote}</span>
                {isMixing && (
                  <span className="saar-vu" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span />
                  </span>
                )}
              </div>
            </div>

            <div className="saar-rocker-group">
              <div className="saar-rocker" role="group" aria-label="Manthan AI Engine">
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'sarvam' ? 'active' : ''}`}
                  onClick={() => setFamily('sarvam')}
                >
                  Sarvam 105B
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'google' ? 'active' : ''}`}
                  onClick={() => setFamily('google')}
                >
                  Gemini
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'local_llama' ? 'active' : ''}`}
                  onClick={() => setFamily('local_llama')}
                >
                  Offline
                </button>
              </div>

              <div
                className="saar-rocker"
                style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}
                role="group"
                aria-label="Manthan Mode"
              >
                <button
                  type="button"
                  className={`saar-rocker-btn ${mixMode === 'new' ? 'active' : ''}`}
                  onClick={() => setMixMode('new')}
                >
                  New Mannan
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${mixMode === 'existing' ? 'active' : ''}`}
                  onClick={() => setMixMode('existing')}
                >
                  Merge Existing
                </button>
              </div>

              <div className="saar-capture-pair" style={{ marginTop: 2 }}>
                <label className="saar-btn">
                  + PDF / Doc
                  <input
                    type="file"
                    accept=".pdf,.txt,.md"
                    className="saar-file-input"
                    onChange={onPdfUpload}
                  />
                </label>
                <button
                  className="saar-btn saar-btn-terracotta"
                  onClick={runManthanMix}
                  disabled={isMixing}
                >
                  {isMixing
                    ? 'Churning...'
                    : mixMode === 'existing'
                    ? 'Merge Mannan'
                    : 'Churn Mannan'}
                </button>
              </div>
            </div>

            {mixMode === 'existing' && vault.mannans.length > 0 && (
              <div className="saar-meta-strip" style={{ marginTop: 8 }}>
                <label style={{ width: '100%' }}>
                  TARGET MANNAN:{' '}
                  <select
                    className="saar-inline-select"
                    value={targetMannanId}
                    onChange={(e) => setTargetMannanId(e.target.value)}
                  >
                    {vault.mannans.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="saar-manthan-groups">
              <div className="saar-source-col">
                <div className="saar-deck-heading">Shruti Transcripts ({vault.shrutis.length})</div>
                {vault.shrutis.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>None yet.</p>
                ) : (
                  vault.shrutis.map((sh) => {
                    const parentAudio = vault.audios.find((a) => a.id === sh.audioId);
                    return (
                      <label key={sh.id} className="saar-check-row">
                        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                          <input
                            type="checkbox"
                            checked={selectedShrutiIds.includes(sh.id)}
                            onChange={(e) =>
                              setSelectedShrutiIds((prev) =>
                                e.target.checked
                                  ? [...prev, sh.id]
                                  : prev.filter((x) => x !== sh.id)
                              )
                            }
                          />{' '}
                          <strong>{sh.engineUsed}</strong>
                          {parentAudio ? ` · ${parentAudio.title}` : ''}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="saar-source-col">
                <div className="saar-deck-heading">Smaran Reflections ({vault.smarans.length})</div>
                {vault.smarans.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>None yet.</p>
                ) : (
                  vault.smarans.map((s) => (
                    <label key={s.id} className="saar-check-row">
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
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
                  ))
                )}
              </div>

              <div className="saar-source-col">
                <div className="saar-deck-heading">PDFs &amp; Documents ({vault.pdfs.length})</div>
                {vault.pdfs.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>
                    Tap + PDF / Doc above.
                  </p>
                ) : (
                  vault.pdfs.map((p: PdfSourceItem) => (
                    <div key={p.id} className="saar-check-row">
                      <label style={{ cursor: 'pointer', minWidth: 0, overflowWrap: 'anywhere' }}>
                        <input
                          type="checkbox"
                          checked={selectedPdfIds.includes(p.id)}
                          onChange={(e) =>
                            setSelectedPdfIds((prev) =>
                              e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                            )
                          }
                        />{' '}
                        {p.fileName}{' '}
                        <small
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 10,
                            color: 'var(--ink-muted)'
                          }}
                        >
                          ({(p.extractedText?.trim().length || 0).toLocaleString()} chars)
                        </small>
                      </label>
                      <button
                        className="saar-btn saar-btn-sm saar-btn-ghost"
                        style={{ flexShrink: 0 }}
                        onClick={() => handleDeletePdf(p.id)}
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>

          {/* RIGHT / BOTTOM: 3D Book-Fold Folio Reader for Mannan Syntheses */}
          <main className="saar-paper">
            <div className="saar-paper-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 className="saar-paper-title">Manthan · Mannan Syntheses</h2>
                <div className="saar-tape-meta" style={{ marginTop: 4 }}>
                  {vault.mannans.length} SYNTHES{vault.mannans.length === 1 ? 'IS' : 'ES'} · 3D
                  BOOK FOLIO
                </div>
              </div>
            </div>

            <FolioReader
              shrutiRuns={[]}
              smaranRuns={[]}
              mannanRuns={manthanFolioRuns}
              activeSheet="mannan"
              onChangeSheet={() => {}}
              formFactor={formFactor}
              singleSheetLabel="MANNAN SYNTHESES"
              emptyPlaceholder="Select any combination of Shruti transcripts, Smaran notes, and PDFs on the deck, then tap Churn Mannan."
            />
          </main>
        </div>
      )}

      {activeTab === 'settings' && (
        <section className="saar-paper" style={{ maxWidth: 680 }}>
          <h2 className="saar-paper-title" style={{ marginBottom: 16 }}>
            Keys, BYOK Models &amp; Ecosystem Sync
          </h2>
        
          {/* iOS Safari Standalone PWA Install Guidance */}
          {pwaEnv.isIos && !pwaEnv.isStandalone && (
            <div className="saar-ios-banner">
              <strong>Install Saar on iPhone / iPad:</strong> Tap Safari’s{' '}
              <strong>Share (□↑)</strong> button and choose{' '}
              <strong>Add to Home Screen</strong> for full-screen offline PWA capture with
              Safari-safe AAC/MP4 recording.
            </div>
          )}
          {/* Yantra SDK Encrypted Keyring (BYOK + SubQ Savant + Stage Routing) */}
          <div style={{ marginBottom: 20 }}>
            <YantraKeyringPanel />
          </div>
          

          {/* Vault Storage RAG Card & Audio Purge */}
          <div className="saar-rag-card" style={{ marginBottom: 18 }}>
            <div className="saar-rag-top">
              <span>SAAR VAULT STORAGE HEALTH</span>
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
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                marginTop: 10
              }}
            >
              <span className="saar-rag-sub" style={{ margin: 0 }}>
                {vaultRag.label} · {vaultRag.reclaimableTapeCount} distilled tape(s) hold{' '}
                {formatBytesCompact(vaultRag.reclaimableAudioBytes)} raw audio
              </span>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                disabled={vaultRag.reclaimableTapeCount === 0}
                onClick={handlePurgeDistilledAudio}
              >
                Purge Audio of Distilled Tapes
              </button>
            </div>
          </div>

          <label className="saar-field">
            <span>Vault Soft Storage Limit (MB)</span>
            <input
              className="saar-input"
              type="number"
              min={50}
              max={10000}
              value={vaultCapMb}
              onChange={(e) => setVaultCapMb(Number(e.target.value) || DEFAULT_VAULT_CAP_MB)}
            />
          </label>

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
              className="saar-input"
              value={tier}
              onChange={(e) => setTier(Number(e.target.value) as LadderTier)}
            >
              <option value={2}>Tier 2 — Live BYOK (Sarvam / Gemini)</option>
              <option value={1}>Tier 1 — Offline Mode</option>
            </select>
          </label>

          {/* Per-Stage BYOK Model Catalog (Shruti vs Smaran vs Mannan) */}
          <div
            className="saar-section"
            style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--paper-border)' }}
          >
            <div className="saar-deck-heading" style={{ marginBottom: 10 }}>
              <span>Per-Stage BYOK Model Assignment</span>
              <button
                type="button"
                className="saar-btn saar-btn-sm saar-btn-ghost"
                onClick={() => setStageModels(DEFAULT_PER_STAGE_CONFIG)}
              >
                Reset Defaults
              </button>
            </div>

            <div className="saar-stage-grid">
              {(
                [
                  { id: 'shruti', label: '01 · SHRUTI (TRANSCRIPTION)' },
                  { id: 'smaran', label: '02 · SMARAN (REFLECTION)' },
                  { id: 'mannan', label: '03 · MANNAN / MANTHAN (SYNTHESIS)' }
                ] as const
              ).map((st) => {
                const cfg = stageModels[st.id];
                const matchingCatalog = MODEL_CATALOG.filter((m) => m.stages.includes(st.id));
                return (
                  <div key={st.id} className="saar-stage-card">
                    <div className="saar-stage-card-head">
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          fontWeight: 700,
                          color: 'var(--ink)'
                        }}
                      >
                        {st.label}
                      </span>
                      <select
                        className="saar-inline-select"
                        value={cfg.mode}
                        onChange={(e) =>
                          setStageModels({
                            ...stageModels,
                            [st.id]: {
                              ...cfg,
                              mode: e.target.value as 'deck' | 'override'
                            }
                          })
                        }
                      >
                        <option value="deck">Follow Deck Rocker</option>
                        <option value="override">Pinned Stage Model</option>
                      </select>
                    </div>

                    {cfg.mode === 'override' && (
                      <div className="saar-stage-controls">
                        <select
                          className="saar-input"
                          style={{ height: 34, fontSize: 12 }}
                          value={cfg.family}
                          onChange={(e) =>
                            setStageModels({
                              ...stageModels,
                              [st.id]: {
                                ...cfg,
                                family: e.target.value as ModelFamily,
                                modelId: 'default'
                              }
                            })
                          }
                        >
                          <option value="sarvam">Sarvam</option>
                          <option value="google">Gemini</option>
                          <option value="local_llama">Offline</option>
                        </select>

                        <select
                          className="saar-input"
                          style={{ height: 34, fontSize: 12 }}
                          value={cfg.modelId}
                          onChange={(e) =>
                            setStageModels({
                              ...stageModels,
                              [st.id]: { ...cfg, modelId: e.target.value }
                            })
                          }
                        >
                          {matchingCatalog
                            .filter((m) => m.family === cfg.family || m.id === 'default')
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                        </select>

                        <input
                          className="saar-input"
                          style={{ height: 34, fontSize: 12, gridColumn: '1 / -1' }}
                          value={cfg.customModelId}
                          onChange={(e) =>
                            setStageModels({
                              ...stageModels,
                              [st.id]: { ...cfg, customModelId: e.target.value }
                            })
                          }
                          placeholder="Optional custom / unlisted model ID (overrides dropdown)..."
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Cloud Vault & Sutramandal Ecosystem Sync */}
          <div
            className="saar-section"
            style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--paper-border)' }}
          >
            <div className="saar-deck-heading">Cloud Vault &amp; Sutramandal Sync</div>

            <label className="saar-field">
              <span>Google OAuth Web Client ID (for Google Drive Vault backup)</span>
              <input
                className="saar-input"
                type="text"
                value={ecosystemCfg.googleOAuthClientId}
                onChange={(e) =>
                  setEcosystemCfg({ ...ecosystemCfg, googleOAuthClientId: e.target.value })
                }
                placeholder="1004652114015-xxxx.apps.googleusercontent.com"
              />
            </label>

            <label className="saar-field">
              <span>Sutramandal App URL (direct mindmap handoff target)</span>
              <input
                className="saar-input"
                type="url"
                value={ecosystemCfg.sutramandalUrl}
                onChange={(e) =>
                  setEcosystemCfg({ ...ecosystemCfg, sutramandalUrl: e.target.value })
                }
                placeholder="https://project-sutra.github.io/Ekam"
              />
            </label>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={handleGoogleDriveBackup}
                disabled={isDriveSyncing}
              >
                {isDriveSyncing ? 'Syncing Drive...' : '↑ Backup to Google Drive'}
              </button>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={handleGoogleDriveRestore}
                disabled={isDriveSyncing}
              >
                ↓ Restore from Drive
              </button>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={handleLocalVaultExport}
              >
                Export Vault File
              </button>
              <label className="saar-btn saar-btn-sm">
                Restore Vault File
                <input
                  type="file"
                  accept=".json"
                  className="saar-file-input"
                  onChange={handleLocalVaultRestore}
                />
              </label>
            </div>
          </div>

          {/* Saar Logo Mark Customization Slot */}
          <div
            className="saar-section"
            style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--paper-border)' }}
          >
            <div className="saar-deck-heading">Saar Brand Emblem</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <SaarLogoMark size={38} customLogoUrl={customLogoUrl} />
              <label className="saar-btn saar-btn-sm">
                Upload Custom Logo (SVG/PNG)
                <input
                  type="file"
                  accept="image/svg+xml,image/png,image/webp"
                  className="saar-file-input"
                  onChange={handleCustomLogoUpload}
                />
              </label>
              {customLogoUrl && (
                <button
                  type="button"
                  className="saar-btn saar-btn-sm saar-btn-ghost"
                  onClick={() => {
                    setCustomLogoUrl('');
                    saveCustomLogoUrl('');
                    setStatusNote('RESTORED DEFAULT SAAR BINDU-NAD EMBLEM.');
                  }}
                >
                  Reset Emblem
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
            <button className="saar-btn saar-btn-terracotta" onClick={handleSaveKeys}>
              Save Settings
            </button>
            <button
              className="saar-btn"
              onClick={() => {
                setPushedManifest(null);
                setIsKshanSyncOpen(true);
              }}
            >
              Open Kshan Sync
            </button>
            <button className="saar-btn" onClick={syncCloudHook}>
              Sync to Cloud Drive
            </button>
            <button className="saar-btn saar-btn-danger" onClick={handleClearVault}>
              Clear Vault
            </button>
          </div>

          <div
            className="saar-section"
            style={{
              marginTop: 22,
              paddingTop: 16,
              borderTop: '1px solid var(--paper-border)'
            }}
          >
            <div className="saar-deck-heading">Quick Demo Kshan Clips</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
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
        </section>
      )}

      {/* Unified Kshan Pull / Push Transfer & RAG Sheet */}
      <KshanSyncSheet
        isOpen={isKshanSyncOpen}
        onClose={() => setIsKshanSyncOpen(false)}
        vaultAudios={vault.audios}
        vaultRag={vaultRag}
        pushedManifest={pushedManifest}
        onImportVerifiedFile={ingestVerifiedAudioFile}
        onStatusMessage={setStatusNote}
        onLinkStateChanged={(m) => setKshanManifest(m)}
      />
    </div>
  );
};
