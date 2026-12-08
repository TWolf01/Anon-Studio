import { useEffect, useState } from 'react';
import { AudioFindingsSidebar } from './components/AudioFindingsSidebar';
import { AudioToolbar } from './components/AudioToolbar';
import { AudioWorkspace } from './components/AudioWorkspace';
import { FindingsSidebar } from './components/FindingsSidebar';
import { Header, type MediaTab } from './components/Header';
import { ImageFindingsSidebar } from './components/ImageFindingsSidebar';
import { ImageToolbar } from './components/ImageToolbar';
import { ImageWorkspace } from './components/ImageWorkspace';
import { MappingKeyModal } from './components/MappingKeyModal';
import { ModelManagerModal } from './components/ModelManagerModal';
import { ReceiptModal } from './components/ReceiptModal';
import { TextWorkspace } from './components/TextWorkspace';
import { Toolbar } from './components/Toolbar';
import { VideoFindingsSidebar } from './components/VideoFindingsSidebar';
import { VideoToolbar } from './components/VideoToolbar';
import { VideoWorkspace } from './components/VideoWorkspace';
import { useAnonymizerStore } from './state/useAnonymizerStore';
import { useAudioAnonymizerStore } from './state/useAudioAnonymizerStore';
import { useImageAnonymizerStore } from './state/useImageAnonymizerStore';
import { useVideoAnonymizerStore } from './state/useVideoAnonymizerStore';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem('anon-studio-theme');
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  const [activeTab, setActiveTab] = useState<MediaTab>('text');
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [mappingModalOpen, setMappingModalOpen] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [audioSeekReq, setAudioSeekReq] = useState<{ sec: number; seq: number } | null>(null);
  const [videoSeekReq, setVideoSeekReq] = useState<{ sec: number; seq: number } | null>(null);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);

  const store = useAnonymizerStore();
  const imageStore = useImageAnonymizerStore({
    nerModelReady: store.modelState.status === 'ready',
    scanExternalText: store.scanExternalText,
  });
  const audioStore = useAudioAnonymizerStore({
    nerModelReady: store.modelState.status === 'ready',
    scanExternalText: store.scanExternalText,
    sharedMappingKey: store.currentMappingKey,
    seed: store.seed,
    dateShiftDays: store.config.dateShiftDays,
    onSyncEntitiesToMappingKey: store.syncExternalEntitiesToMappingKey,
  });
  const videoStore = useVideoAnonymizerStore({
    nerModelReady: store.modelState.status === 'ready',
    scanExternalText: store.scanExternalText,
    sharedMappingKey: store.currentMappingKey,
    seed: store.seed,
    dateShiftDays: store.config.dateShiftDays,
    onSyncEntitiesToMappingKey: store.syncExternalEntitiesToMappingKey,
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('anon-studio-theme', theme);
  }, [theme]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 lg:h-screen lg:overflow-hidden dark:bg-slate-950 dark:text-slate-100">
      <Header
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        modelState={store.modelState}
        onOpenModelModal={() => setModelModalOpen(true)}
        hasActiveMappingKey={Boolean(store.activeMappingKey)}
        mappingEntryCount={store.currentMappingKey.entries.length}
        onOpenMappingModal={() => setMappingModalOpen(true)}
      />

      {activeTab === 'text' ? (
        <>
          <Toolbar
            filename={store.filename}
            activeFormat={store.activeFormat}
            config={store.config}
            scanState={store.scanState}
            modelState={store.modelState}
            canUndo={store.canUndo}
            canRedo={store.canRedo}
            hasText={store.sourceText.length > 0}
            outputText={store.rendered.outputText}
            onUndo={store.undo}
            onRedo={store.redo}
            onLoadFile={(text, name) => void store.loadDocument(text, name)}
            onClearText={() => {
              store.updateSourceText('');
              store.setViewMode('edit');
            }}
            onScan={() => void store.scanDocument()}
            onCancelScan={store.cancelScan}
            onSetGlobalMode={store.setGlobalMode}
            onSetDateShiftDays={store.setDateShiftDays}
            onRerollDateShift={store.rerollDateShift}
            onToggleNumberedLabels={() =>
              store.setNumberedLabels(!store.config.numberedLabels)
            }
            onOpenReceipt={() => setReceiptModalOpen(true)}
          />

          <main className="mx-auto flex w-full max-w-[1600px] min-h-0 flex-1 flex-col gap-3 p-4 lg:flex-row lg:overflow-hidden">
            <TextWorkspace
              sourceText={store.sourceText}
              filename={store.filename}
              activeFormat={store.activeFormat}
              structuredBadgeLabel={store.structuredBadgeLabel}
              isOutputStructurallyValid={store.isOutputStructurallyValid}
              notice={store.notice}
              onClearNotice={store.clearNotice}
              viewMode={store.viewMode}
              onChangeViewMode={store.setViewMode}
              segments={store.rendered.segments}
              outputText={store.rendered.outputText}
              selectedFindingId={store.selectedFindingId}
              onSelectFinding={store.setSelectedFindingId}
              onChangeSourceText={store.updateSourceText}
              onDropFile={(text, name) => void store.loadDocument(text, name)}
              onAddManualSpan={store.addManualFinding}
              scanState={store.scanState}
              modelState={store.modelState}
              onOpenModelModal={() => setModelModalOpen(true)}
              onScan={() => void store.scanDocument()}
            />

            <FindingsSidebar
              findings={store.findings}
              entities={store.entities}
              config={store.config}
              selectedFindingId={store.selectedFindingId}
              onSelectFinding={store.setSelectedFindingId}
              onToggleFindingStatus={store.toggleFindingStatus}
              onSetAllStatus={store.setAllFindingsStatus}
              onSetFindingMode={store.setFindingModeOverride}
              onSetFindingCustomReplacement={store.setFindingCustomReplacement}
              onDeleteManualFinding={store.deleteManualFinding}
              onUpdateEntityPseudonym={store.updateEntityPseudonym}
              onSetEntityMode={store.setEntityModeOverride}
              onMergeEntities={store.mergeTwoEntities}
              onSplitFinding={store.splitFinding}
              onToggleCategory={store.toggleCategoryEnabled}
              onSetCategoryMode={store.setCategoryModeOverride}
            />
          </main>
        </>
      ) : activeTab === 'images' ? (
        <>
          <ImageToolbar
            meta={imageStore.meta}
            config={imageStore.config}
            scanState={imageStore.scanState}
            canUndo={imageStore.canUndo}
            canRedo={imageStore.canRedo}
            onUndo={imageStore.undo}
            onRedo={imageStore.redo}
            onLoadFile={(file) => void imageStore.loadImageFile(file)}
            onLoadSample={(sample) => void imageStore.loadSampleImage(sample)}
            onClear={imageStore.clearImage}
            onRescan={() => void imageStore.rescanImage()}
            onSetGlobalStyle={imageStore.setGlobalStyle}
            onSetStrength={imageStore.setStrength}
            onSetDetectFaces={imageStore.setDetectFaces}
            onSetDetectTextPii={imageStore.setDetectTextPii}
            onSetRedactAllText={imageStore.setRedactAllText}
            onExport={() => void imageStore.exportImage()}
          />

          <main className="mx-auto flex w-full max-w-[1600px] min-h-0 flex-1 flex-col gap-3 p-4 lg:flex-row lg:overflow-hidden">
            <ImageWorkspace
              sourceBitmap={imageStore.sourceBitmap}
              meta={imageStore.meta}
              viewMode={imageStore.viewMode}
              onChangeViewMode={imageStore.setViewMode}
              findings={imageStore.findings}
              ocrIndex={imageStore.ocrIndex}
              ocrSearchQuery={imageStore.ocrSearchQuery}
              propagatePrompt={imageStore.propagatePrompt}
              onDismissPropagatePrompt={imageStore.dismissPropagatePrompt}
              config={imageStore.config}
              selectedFindingId={imageStore.selectedFindingId}
              onSelectFinding={imageStore.setSelectedFindingId}
              onAddManualRect={imageStore.addManualRect}
              onRedactOcrWord={(idx) => imageStore.redactOcrWordRange(idx, idx)}
              onRedactOcrPhrase={(q) => {
                imageStore.redactOcrPhrase(q);
              }}
              onDropFile={(file) => void imageStore.loadImageFile(file)}
              onLoadSample={(sample) => void imageStore.loadSampleImage(sample)}
              scanState={imageStore.scanState}
              modelState={store.modelState}
              notice={imageStore.notice}
              onClearNotice={imageStore.clearNotice}
              onOpenModelModal={() => setModelModalOpen(true)}
            />

            <ImageFindingsSidebar
              meta={imageStore.meta}
              findings={imageStore.findings}
              ocrIndex={imageStore.ocrIndex}
              ocrSearchQuery={imageStore.ocrSearchQuery}
              onChangeOcrSearchQuery={imageStore.setOcrSearchQuery}
              config={imageStore.config}
              selectedFindingId={imageStore.selectedFindingId}
              onSelectFinding={imageStore.setSelectedFindingId}
              onToggleFindingStatus={imageStore.toggleFindingStatus}
              onSetAllStatus={imageStore.setAllFindingsStatus}
              onSetFindingStyle={imageStore.setFindingStyleOverride}
              onDeleteManualFinding={imageStore.deleteManualFinding}
              onRedactOcrWordRange={imageStore.redactOcrWordRange}
              onRedactOcrPhrase={imageStore.redactOcrPhrase}
            />
          </main>
        </>
      ) : activeTab === 'audio' ? (
        <>
          <AudioToolbar
            meta={audioStore.meta}
            config={audioStore.config}
            pipelineState={audioStore.pipelineState}
            outputStale={audioStore.outputStale}
            hasOutput={Boolean(audioStore.anonymizedPcm)}
            hasTranscript={Boolean(audioStore.anonymizedTranscript)}
            voiceAvailability={audioStore.voiceAvailability}
            canUndo={audioStore.canUndo}
            canRedo={audioStore.canRedo}
            onUndo={audioStore.undo}
            onRedo={audioStore.redo}
            onLoadFile={(file) => void audioStore.loadAudioFile(file)}
            onLoadSample={(sample) => void audioStore.loadSampleAudio(sample)}
            onClear={audioStore.clearAudio}
            onGenerate={() => void audioStore.regenerateOutput()}
            onRetranscribe={() => void audioStore.retranscribeAudio()}
            onSetMode={audioStore.setMode}
            onSetLanguage={audioStore.setLanguage}
            onSetSpokenPiiAction={audioStore.setSpokenPiiAction}
            onSetVoiceId={audioStore.setVoiceId}
            onDownloadVoice={(id) => void audioStore.downloadVoicePreset(id)}
            onSetSpeakingSpeed={audioStore.setSpeakingSpeed}
            onSetPitchSemitones={audioStore.setPitchSemitones}
            onSetOriginalMaskStyle={audioStore.setOriginalMaskStyle}
            onSetMaskPaddingMs={audioStore.setMaskPaddingMs}
            onSetVoiceDisguiseEnabled={audioStore.setVoiceDisguiseEnabled}
            onSetVoiceDisguisePitch={audioStore.setVoiceDisguisePitch}
            onSetVoiceDisguiseFormant={audioStore.setVoiceDisguiseFormant}
            onExportWav={audioStore.exportWav}
            onExportTranscript={audioStore.exportTranscriptTxt}
          />

          <main className="mx-auto flex w-full max-w-[1600px] min-h-0 flex-1 flex-col gap-3 p-4 lg:flex-row lg:overflow-hidden">
            <AudioWorkspace
              meta={audioStore.meta}
              originalPcm={audioStore.originalPcm}
              anonymizedPcm={audioStore.anonymizedPcm}
              originalAudioUrl={audioStore.originalAudioUrl}
              anonymizedAudioUrl={audioStore.anonymizedAudioUrl}
              outputStale={audioStore.outputStale}
              transcriptText={audioStore.transcriptText}
              anonymizedTranscript={audioStore.anonymizedTranscript}
              words={audioStore.words}
              findings={audioStore.findings}
              entities={audioStore.entities}
              manualRegions={audioStore.manualRegions}
              config={audioStore.config}
              dateShiftDays={store.config.dateShiftDays}
              playbackTrack={audioStore.playbackTrack}
              onChangePlaybackTrack={audioStore.setPlaybackTrack}
              selectedFindingId={audioStore.selectedFindingId}
              onSelectFinding={audioStore.setSelectedFindingId}
              seekRequestSec={audioSeekReq}
              onDropFile={(file) => void audioStore.loadAudioFile(file)}
              onLoadSample={(sample) => void audioStore.loadSampleAudio(sample)}
              onApplyEditedTranscript={(text) => void audioStore.applyEditedTranscript(text)}
              onAddManualTranscriptSpan={audioStore.addManualTranscriptSpan}
              onAddManualWaveformRegion={audioStore.addManualWaveformRegion}
              onGenerate={() => void audioStore.regenerateOutput()}
              onPauseDownload={audioStore.pauseDownload}
              pipelineState={audioStore.pipelineState}
              modelState={store.modelState}
              onOpenModelModal={() => setModelModalOpen(true)}
              notice={audioStore.notice}
              onClearNotice={audioStore.clearNotice}
            />

            <AudioFindingsSidebar
              meta={audioStore.meta}
              findings={audioStore.findings}
              entities={audioStore.entities}
              manualRegions={audioStore.manualRegions}
              config={audioStore.config}
              selectedFindingId={audioStore.selectedFindingId}
              onSelectFinding={audioStore.setSelectedFindingId}
              onSeekToSec={(sec) => setAudioSeekReq((prev) => ({ sec, seq: (prev?.seq ?? 0) + 1 }))}
              onToggleFindingStatus={audioStore.toggleFindingStatus}
              onSetAllStatus={audioStore.setAllFindingsStatus}
              onSetFindingAction={audioStore.setFindingActionOverride}
              onSetFindingMaskStyle={audioStore.setFindingMaskStyleOverride}
              onUpdateEntityPseudonym={audioStore.updateEntityPseudonym}
              onSetManualFindingCategory={audioStore.setManualFindingCategory}
              onDeleteManualFinding={audioStore.deleteManualFinding}
              onToggleManualRegionStatus={audioStore.toggleManualRegionStatus}
              onSetManualRegionMaskStyle={audioStore.setManualRegionMaskStyle}
              onDeleteManualRegion={audioStore.deleteManualRegion}
            />
          </main>
        </>
      ) : (
        <>
          <VideoToolbar
            meta={videoStore.meta}
            config={videoStore.config}
            pipelineState={videoStore.pipelineState}
            audioOutputStale={videoStore.audioOutputStale}
            hasTranscript={Boolean(videoStore.anonymizedTranscript)}
            voiceAvailability={videoStore.voiceAvailability}
            canUndo={videoStore.canUndo}
            canRedo={videoStore.canRedo}
            onUndo={videoStore.undo}
            onRedo={videoStore.redo}
            onLoadFile={(file) => void videoStore.loadVideoFile(file)}
            onLoadSample={(sample) => void videoStore.loadSampleVideo(sample)}
            onClear={videoStore.clearVideo}
            onRescan={() => void videoStore.rescanVideo()}
            onSetGlobalStyle={videoStore.setGlobalStyle}
            onSetStrength={videoStore.setStrength}
            onSetDetectFaces={videoStore.setDetectFaces}
            onSetDetectTextPii={videoStore.setDetectTextPii}
            onSetRedactAllText={videoStore.setRedactAllText}
            onSetCapExport720p={videoStore.setCapExport720p}
            onSetAudioMode={videoStore.setAudioMode}
            onSetLanguage={videoStore.setLanguage}
            onSetSpokenPiiAction={videoStore.setSpokenPiiAction}
            onSetVoiceId={videoStore.setVoiceId}
            onSetSpeakingSpeed={videoStore.setSpeakingSpeed}
            onSetPitchSemitones={videoStore.setPitchSemitones}
            onSetOriginalMaskStyle={videoStore.setOriginalMaskStyle}
            onSetVoiceDisguiseEnabled={videoStore.setVoiceDisguiseEnabled}
            onSetVoiceDisguisePitch={videoStore.setVoiceDisguisePitch}
            onSetVoiceDisguiseFormant={videoStore.setVoiceDisguiseFormant}
            onRegenerateAudio={() => void videoStore.regenerateAudio()}
            onExportVideo={() => void videoStore.exportVideo()}
            onExportTranscript={videoStore.exportTranscriptTxt}
          />

          <main className="mx-auto flex w-full max-w-[1600px] min-h-0 flex-1 flex-col gap-3 p-4 lg:flex-row lg:overflow-hidden">
            <VideoWorkspace
              meta={videoStore.meta}
              sourceVideoUrl={videoStore.sourceVideoUrl}
              viewMode={videoStore.viewMode}
              onChangeViewMode={videoStore.setViewMode}
              audioPreviewTrack={videoStore.audioPreviewTrack}
              onChangeAudioPreviewTrack={videoStore.setAudioPreviewTrack}
              faceTracks={videoStore.faceTracks}
              ocrSnapshots={videoStore.ocrSnapshots}
              ocrFindings={videoStore.ocrFindings}
              manualBoxes={videoStore.manualBoxes}
              originalAudioUrl={videoStore.originalAudioUrl}
              anonymizedAudioUrl={videoStore.anonymizedAudioUrl}
              audioOutputStale={videoStore.audioOutputStale}
              transcriptText={videoStore.transcriptText}
              anonymizedTranscript={videoStore.anonymizedTranscript}
              words={videoStore.words}
              spokenFindings={videoStore.spokenFindings}
              entities={videoStore.entities}
              config={videoStore.config}
              dateShiftDays={store.config.dateShiftDays}
              selectedItemId={videoStore.selectedItemId}
              onSelectItem={videoStore.setSelectedItemId}
              currentTimeSec={videoCurrentTime}
              onTimeUpdateSec={setVideoCurrentTime}
              seekRequestSec={videoSeekReq}
              onDropFile={(file) => void videoStore.loadVideoFile(file)}
              onLoadSample={(sample) => void videoStore.loadSampleVideo(sample)}
              onAddManualVisualBox={videoStore.addManualVisualBox}
              onRedactOcrWordAtTime={videoStore.redactOcrWordAtTime}
              onApplyEditedTranscript={(text) => void videoStore.applyEditedTranscript(text)}
              onAddManualSpokenSpan={videoStore.addManualSpokenSpan}
              onRegenerateAudio={() => void videoStore.regenerateAudio()}
              onCancelExport={videoStore.cancelExport}
              pipelineState={videoStore.pipelineState}
              modelState={store.modelState}
              onOpenModelModal={() => setModelModalOpen(true)}
              notice={videoStore.notice}
              onClearNotice={videoStore.clearNotice}
            />

            <VideoFindingsSidebar
              meta={videoStore.meta}
              currentTimeSec={videoCurrentTime}
              faceTracks={videoStore.faceTracks}
              ocrFindings={videoStore.ocrFindings}
              manualBoxes={videoStore.manualBoxes}
              spokenFindings={videoStore.spokenFindings}
              entities={videoStore.entities}
              config={videoStore.config}
              selectedItemId={videoStore.selectedItemId}
              onSelectItem={videoStore.setSelectedItemId}
              onSeekToSec={(sec) => setVideoSeekReq((prev) => ({ sec, seq: (prev?.seq ?? 0) + 1 }))}
              onSetAllActive={videoStore.setAllItemsActive}
              onToggleFaceTrack={videoStore.toggleFaceTrack}
              onSetFaceTrackStyle={videoStore.setFaceTrackStyle}
              onToggleOcrFinding={videoStore.toggleOcrFinding}
              onSetOcrFindingStyle={videoStore.setOcrFindingStyle}
              onToggleManualBox={videoStore.toggleManualBox}
              onSetManualBoxStyle={videoStore.setManualBoxStyle}
              onUpdateManualBoxTimeRange={videoStore.updateManualBoxTimeRange}
              onDeleteManualBox={videoStore.deleteManualBox}
              onToggleSpokenFinding={videoStore.toggleSpokenFinding}
              onSetSpokenFindingAction={videoStore.setSpokenFindingAction}
              onSetSpokenFindingMaskStyle={videoStore.setSpokenFindingMaskStyle}
              onSetManualSpokenCategory={videoStore.setManualSpokenCategory}
              onUpdateEntityPseudonym={videoStore.updateEntityPseudonym}
              onDeleteManualSpokenFinding={videoStore.deleteManualSpokenFinding}
            />
          </main>
        </>
      )}

      <ModelManagerModal
        open={modelModalOpen}
        onClose={() => setModelModalOpen(false)}
        modelState={store.modelState}
        onSetPreference={store.setModelPreference}
        onSetCustomHost={store.setModelCustomHost}
        onLoadModel={() => store.loadMlModel()}
        onPauseDownload={store.pauseModelDownload}
        onClearCache={store.clearModelCache}
        onScanAfterLoad={() => void store.scanDocument()}
      />

      <MappingKeyModal
        open={mappingModalOpen}
        onClose={() => setMappingModalOpen(false)}
        currentMappingKey={store.currentMappingKey}
        hasActiveKey={Boolean(store.activeMappingKey)}
        reuseSessionKey={store.reuseSessionKey}
        onToggleReuseSessionKey={store.setReuseSessionKey}
        onApplyImportedKey={store.applyMappingKey}
        onResetKey={store.clearMappingKey}
      />

      <ReceiptModal
        open={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        receipt={store.rendered.receipt}
      />
    </div>
  );
}

export default App;
