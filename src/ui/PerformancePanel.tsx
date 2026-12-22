import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  MessageSquare,
  Play,
  RotateCcw,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { EXPRESSION_LABELS, FACIAL_EXPRESSIONS } from '../performance/facialExpressions';
import { GESTURE_LIBRARY, resolveGestureClip } from '../performance/gestureLibrary';
import { formatScenesJson } from '../script/ScriptParser';
import type {
  AudioSnapshot,
  ExpressionPreset,
  FacialExpressionType,
  GestureType,
  LipSyncMode,
  ManagedCharacterSnapshot,
  PerformanceStudioSnapshot,
  SceneEvent,
  ScriptSnapshot,
} from '../types/studio';

interface PerformancePanelProps {
  characters: ManagedCharacterSnapshot[];
  selectedCharacterId: string | null;
  performance: PerformanceStudioSnapshot;
  audio: AudioSnapshot;
  script: ScriptSnapshot;
  onSelectCharacter: (id: string) => void;
  onSetExpression: (
    characterId: string,
    expression: FacialExpressionType,
    intensity: number,
    transitionDuration: number
  ) => void;
  onClearExpression: (characterId: string) => void;
  onSavePreset: (preset: Omit<ExpressionPreset, 'id'>) => void;
  onRemovePreset: (id: string) => void;
  onSetGesture: (
    characterId: string,
    gesture: GestureType,
    opts: { intensity: number; speed: number; duration?: number }
  ) => void;
  onClearGesture: (characterId: string) => void;
  onSetLipSyncEnabled: (characterId: string, enabled: boolean) => void;
  onSetLipSyncIntensity: (characterId: string, intensity: number) => void;
  onPreviewDialogue: (
    characterId: string,
    opts: { text: string; audioId?: string; duration?: number; lipSync: boolean }
  ) => void;
  onStopDialogue: (characterId: string) => void;
  onJumpToTime: (globalTimeSec: number) => void;
  onApplyScriptJson: (json: string) => { ok: boolean };
}

const PERFORMANCE_EVENT_TYPES = new Set<SceneEvent['type']>([
  'dialogue',
  'expression',
  'gesture',
  'lipSync',
  'performance',
  'clearExpression',
  'clearGesture',
]);

function describeLipSyncMode(
  mode: LipSyncMode,
  hasAudio: boolean,
  enabled: boolean
): {
  label: string;
  tone: string;
  note: string;
} {
  if (!enabled) {
    return {
      label: 'Off',
      tone: 'text-zinc-400 border-white/10 bg-white/[0.03]',
      note: 'Lip-sync is disabled for this actor.',
    };
  }
  if (mode === 'off') {
    return {
      label: 'Ready',
      tone: 'text-zinc-300 border-white/10 bg-white/[0.03]',
      note: 'Ready for dialogue preview or script speech events.',
    };
  }
  if (mode === 'viseme-keyframes') {
    return {
      label: 'Viseme Keyframes',
      tone: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
      note: 'Driven by authored viseme keyframes in the script.',
    };
  }
  if (mode === 'amplitude-fallback' || hasAudio) {
    return {
      label: 'Audio Amplitude Fallback',
      tone: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
      note: 'Driven by live loudness only — not phoneme recognition.',
    };
  }
  return {
    label: 'Text Heuristic',
    tone: 'text-sky-300 border-sky-500/30 bg-sky-500/10',
    note: 'Approximate mouth shapes derived from text — not true phoneme recognition.',
  };
}

function summarizeEventLabel(ev: SceneEvent): string {
  if (ev.type === 'dialogue') return `Dialogue · "${ev.text.slice(0, 26)}${ev.text.length > 26 ? '…' : ''}"`;
  if (ev.type === 'expression') return `Expression · ${EXPRESSION_LABELS[ev.expression] ?? ev.expression}`;
  if (ev.type === 'gesture') return `Gesture · ${ev.gesture}`;
  if (ev.type === 'lipSync') return `Lip-Sync · ${ev.enabled ? 'On' : 'Off'}`;
  if (ev.type === 'performance') return `Performance · ${ev.characterId ?? 'actor'}`;
  if (ev.type === 'clearExpression') return 'Clear Expression';
  if (ev.type === 'clearGesture') return 'Clear Gesture';
  return ev.type;
}

export const PerformancePanel: React.FC<PerformancePanelProps> = ({
  characters,
  selectedCharacterId,
  performance,
  audio,
  script,
  onSelectCharacter,
  onSetExpression,
  onClearExpression,
  onSavePreset,
  onRemovePreset,
  onSetGesture,
  onClearGesture,
  onSetLipSyncEnabled,
  onSetLipSyncIntensity,
  onPreviewDialogue,
  onStopDialogue,
  onJumpToTime,
  onApplyScriptJson,
}) => {
  const actorId = selectedCharacterId ?? characters[0]?.id ?? null;
  const actor = characters.find((c) => c.id === actorId) ?? null;
  const perfSnap = actorId ? performance.characters[actorId] ?? null : null;

  const [exprIntensity, setExprIntensity] = useState(0.85);
  const [exprTransition, setExprTransition] = useState(0.35);
  const [presetName, setPresetName] = useState('');

  const [dialogueText, setDialogueText] = useState('Welcome to the studio stage. Ready for camera roll.');
  const [dialogueAudioId, setDialogueAudioId] = useState('');
  const [dialogueDuration, setDialogueDuration] = useState('3.2');

  const [gestureSpeed, setGestureSpeed] = useState(1.0);
  const [gestureWeight, setGestureWeight] = useState(0.85);

  const [timelineEdits, setTimelineEdits] = useState<
    Record<number, { time: string; duration: string }>
  >({});
  const [timelineFeedback, setTimelineFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (perfSnap) {
      setExprIntensity(perfSnap.expressionIntensity);
      setExprTransition(perfSnap.expressionTransitionDuration);
      setGestureSpeed(perfSnap.gestureSpeed);
      setGestureWeight(perfSnap.gestureWeight);
    }
  }, [actorId]);

  const activeScene = script.scenes[script.activeSceneIndex] ?? script.scenes[0] ?? null;
  const sceneStartTime = useMemo(() => {
    let cursor = 0;
    for (let i = 0; i < script.activeSceneIndex; i += 1) {
      cursor += script.scenes[i]?.duration ?? 0;
    }
    return cursor;
  }, [script.scenes, script.activeSceneIndex]);

  const perfEvents = useMemo(() => {
    if (!activeScene) return [];
    return activeScene.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => PERFORMANCE_EVENT_TYPES.has(event.type));
  }, [activeScene]);

  useEffect(() => {
    setTimelineEdits({});
    setTimelineFeedback(null);
  }, [script.activeSceneIndex, script.appliedAt]);

  if (!actor || !actorId) {
    return (
      <section aria-label="Character performance" className="space-y-3">
        <p className="rounded-md border border-white/[0.06] bg-[#161920] p-3 text-xs leading-relaxed text-zinc-400">
          Spawn or import a character in the Cast or Assets panel to direct expressions, lip-sync, and body gestures.
        </p>
      </section>
    );
  }

  const rig = perfSnap?.rigInfo;
  const clipNames = actor.clips.map((c) => c.name);
  const lipSyncBadge = describeLipSyncMode(
    perfSnap?.lipSyncMode ?? 'off',
    Boolean(dialogueAudioId || perfSnap?.activeAudioId),
    perfSnap?.lipSyncEnabled ?? true
  );

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const targetExpr = perfSnap?.targetExpression ?? 'happy';
    onSavePreset({
      name: presetName.trim() || EXPRESSION_LABELS[targetExpr],
      expression: targetExpr,
      intensity: exprIntensity,
      transitionDuration: exprTransition,
    });
    setPresetName('');
  };

  const handleSpeakPreview = () => {
    const text = dialogueText.trim();
    if (!text) return;
    const parsedDur = Number.parseFloat(dialogueDuration);
    const dur = Number.isFinite(parsedDur) && parsedDur >= 0.4 ? parsedDur : undefined;
    onPreviewDialogue(actorId, {
      text,
      audioId: dialogueAudioId || undefined,
      duration: dur,
      lipSync: perfSnap?.lipSyncEnabled ?? true,
    });
  };

  const handleApplyTimelineEdits = () => {
    if (!activeScene) return;
    const nextEvents = activeScene.events.map((ev, idx) => {
      const edit = timelineEdits[idx];
      if (!edit) return ev;
      const nextTime = Number.parseFloat(edit.time);
      const nextDur = Number.parseFloat(edit.duration);
      const patched: SceneEvent = { ...ev };
      if (Number.isFinite(nextTime) && nextTime >= 0) {
        patched.time = nextTime;
      }
      if ('duration' in patched && Number.isFinite(nextDur) && nextDur >= 0) {
        patched.duration = nextDur;
      }
      return patched;
    });

    const nextScenes = script.scenes.map((sc, i) =>
      i === script.activeSceneIndex ? { ...sc, events: nextEvents } : sc
    );
    const res = onApplyScriptJson(formatScenesJson(nextScenes));
    if (res.ok) {
      setTimelineEdits({});
      setTimelineFeedback('Performance timeline applied to active scene script.');
    } else {
      setTimelineFeedback('Could not apply edits — check timing values.');
    }
  };

  const hasPendingEdits = Object.keys(timelineEdits).length > 0;

  return (
    <section aria-label="Character performance and facial animation" className="space-y-5">
      {/* Actor Selector + Rig Capability Readout */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="perf-actor-select" className="text-xs font-semibold text-zinc-200 tracking-wide">
            Active Actor
          </label>
          <select
            id="perf-actor-select"
            value={actorId}
            onChange={(e) => onSelectCharacter(e.target.value)}
            className="min-w-0 max-w-[165px] rounded border border-white/10 bg-[#0c0e12] px-2 py-1 text-[11px] text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
          >
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {rig && (
          <div className="rounded-md border border-white/[0.06] bg-[#161920] px-2.5 py-2 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="inline-flex items-center gap-1 font-medium text-zinc-300">
                <Info className="h-3 w-3 text-[#e5a00d]" aria-hidden="true" />
                Facial Rig Mode
              </span>
              <span className="font-mono uppercase tracking-wide text-[#f5b324]">
                {rig.mode}
              </span>
            </div>
            <p className="text-[10px] leading-relaxed text-zinc-400">
              {rig.note}
            </p>
            <div className="flex items-center gap-3 font-mono text-[10px] text-zinc-500 tabular-nums">
              <span>Morphs: {rig.morphTargetNames.length}</span>
              <span>Bones: {rig.facialBoneNames.length}</span>
            </div>
          </div>
        )}
      </div>

      <div className="h-px bg-white/[0.06]" />

      {/* A. Facial Expression Panel */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200 tracking-wide">
            <Smile className="h-3.5 w-3.5 text-[#e5a00d]" aria-hidden="true" />
            Facial Expressions
          </h2>
          <button
            type="button"
            onClick={() => onClearExpression(actorId)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-100"
          >
            <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
            Neutral
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {FACIAL_EXPRESSIONS.map((expr) => {
            const active = (perfSnap?.targetExpression ?? 'neutral') === expr;
            return (
              <button
                key={expr}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onSetExpression(
                    actorId,
                    expr,
                    expr === 'neutral' ? 0 : exprIntensity,
                    exprTransition
                  )
                }
                className={`rounded-md border px-2 py-1.5 text-left text-[11px] font-medium transition-colors min-h-[34px] ${
                  active
                    ? 'border-[#e5a00d]/70 bg-[#232018] text-[#f5b324]'
                    : 'border-white/[0.06] bg-[#161920] text-zinc-300 hover:border-white/15 hover:text-white'
                }`}
              >
                {EXPRESSION_LABELS[expr]}
              </button>
            );
          })}
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <label htmlFor="expr-intensity" className="text-zinc-300">Intensity</label>
            <span className="font-mono text-zinc-400 tabular-nums">{exprIntensity.toFixed(2)}</span>
          </div>
          <input
            id="expr-intensity"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={exprIntensity}
            onChange={(e) => {
              const v = Number(e.target.value);
              setExprIntensity(v);
              const cur = perfSnap?.targetExpression ?? 'neutral';
              if (cur !== 'neutral') {
                onSetExpression(actorId, cur, v, exprTransition);
              }
            }}
            className="studio-range studio-range-amber"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <label htmlFor="expr-transition" className="text-zinc-300">Transition</label>
            <span className="font-mono text-zinc-400 tabular-nums">{exprTransition.toFixed(2)} s</span>
          </div>
          <input
            id="expr-transition"
            type="range"
            min={0.05}
            max={1.5}
            step={0.05}
            value={exprTransition}
            onChange={(e) => setExprTransition(Number(e.target.value))}
            className="studio-range"
          />
        </div>

        {/* Presets */}
        <div className="space-y-1.5 pt-1">
          <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Expression Presets
          </span>
          <form onSubmit={handleSavePreset} className="flex gap-1.5">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name..."
              aria-label="Expression preset name"
              className="min-w-0 flex-1 rounded border border-white/10 bg-[#0c0e12] px-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 bg-[#1a1e26] px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-[#e5a00d]/60 hover:text-white"
            >
              <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
              Save
            </button>
          </form>
          <div className="flex flex-wrap gap-1">
            {performance.expressionPresets.map((preset) => (
              <div
                key={preset.id}
                className="inline-flex items-center rounded border border-white/[0.08] bg-[#161920]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setExprIntensity(preset.intensity);
                    setExprTransition(preset.transitionDuration);
                    onSetExpression(
                      actorId,
                      preset.expression,
                      preset.intensity,
                      preset.transitionDuration
                    );
                  }}
                  className="px-2 py-1 text-[10px] text-zinc-300 hover:text-[#f5b324]"
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  aria-label={`Delete preset ${preset.name}`}
                  onClick={() => onRemovePreset(preset.id)}
                  className="border-l border-white/[0.06] px-1 py-1 text-zinc-500 hover:text-rose-300"
                >
                  <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="h-px bg-white/[0.06]" />

      {/* B. Lip-Sync Panel */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200 tracking-wide">
            <MessageSquare className="h-3.5 w-3.5 text-[#e5a00d]" aria-hidden="true" />
            Lip-Sync & Dialogue
          </h2>
          <button
            type="button"
            aria-pressed={perfSnap?.lipSyncEnabled ?? true}
            onClick={() => onSetLipSyncEnabled(actorId, !(perfSnap?.lipSyncEnabled ?? true))}
            className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
              perfSnap?.lipSyncEnabled ?? true
                ? 'border-[#e5a00d]/60 bg-[#232018] text-[#f5b324]'
                : 'border-white/10 bg-[#161920] text-zinc-400'
            }`}
          >
            {perfSnap?.lipSyncEnabled ?? true ? 'On' : 'Off'}
          </button>
        </div>

        {/* Honest Mode Readout */}
        <div className={`rounded-md border px-2.5 py-2 space-y-0.5 ${lipSyncBadge.tone}`}>
          <div className="flex items-center justify-between text-[10px] font-medium">
            <span>{lipSyncBadge.label}</span>
            <span className="font-mono tabular-nums">
              Viseme: {perfSnap?.activeViseme ?? 'Rest'}
            </span>
          </div>
          <p className="text-[10px] opacity-85 leading-snug">{lipSyncBadge.note}</p>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-zinc-300">Dialogue Line</span>
          <textarea
            rows={2}
            value={dialogueText}
            onChange={(e) => setDialogueText(e.target.value)}
            placeholder="Enter spoken dialogue..."
            aria-label="Dialogue text for lip-sync preview"
            className="w-full resize-none rounded border border-white/10 bg-[#0c0e12] px-2 py-1.5 text-[11px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-[1fr_76px] gap-1.5">
          <label className="flex items-center gap-1.5 rounded border border-white/10 bg-[#0c0e12] px-2 py-1 text-[11px]">
            <Volume2 className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden="true" />
            <select
              value={dialogueAudioId}
              onChange={(e) => setDialogueAudioId(e.target.value)}
              aria-label="Dialogue audio track"
              className="w-full min-w-0 bg-transparent text-[11px] text-zinc-200 focus:outline-none"
            >
              <option value="">No audio track</option>
              {audio.tracks.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name} ({tr.category})
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 rounded border border-white/10 bg-[#0c0e12] px-2 py-1 text-[11px]">
            <input
              type="number"
              min="0.4"
              max="30"
              step="0.2"
              value={dialogueDuration}
              onChange={(e) => setDialogueDuration(e.target.value)}
              aria-label="Dialogue duration in seconds"
              className="w-full min-w-0 bg-transparent font-mono text-zinc-100 tabular-nums focus:outline-none"
            />
            <span className="text-[10px] text-zinc-500">s</span>
          </label>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <label htmlFor="lipsync-intensity" className="text-zinc-300">Lip-Sync Intensity</label>
            <span className="font-mono text-zinc-400 tabular-nums">
              {(perfSnap?.lipSyncIntensity ?? 0.9).toFixed(2)}
            </span>
          </div>
          <input
            id="lipsync-intensity"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={perfSnap?.lipSyncIntensity ?? 0.9}
            onChange={(e) => onSetLipSyncIntensity(actorId, Number(e.target.value))}
            className="studio-range studio-range-amber"
          />
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-1.5">
          <button
            type="button"
            onClick={handleSpeakPreview}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#e5a00d] px-3 py-1.5 text-xs font-semibold text-[#0c0e12] transition-colors hover:bg-[#f5b324]"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            {perfSnap?.isSpeaking ? 'Restart Sync' : 'Speak Preview'}
          </button>
          <button
            type="button"
            onClick={() => onStopDialogue(actorId)}
            aria-label="Stop dialogue preview"
            className="inline-flex items-center justify-center rounded-md border border-white/10 bg-[#161920] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-[#222732] hover:text-white"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
          </button>
        </div>

        {performance.supportedAudioFormats.length > 0 && (
          <p className="font-mono text-[10px] text-zinc-500">
            Browser decode support: {performance.supportedAudioFormats.join(' · ')}
          </p>
        )}
      </div>

      <div className="h-px bg-white/[0.06]" />

      {/* C. Body Gesture Panel */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200 tracking-wide">
            <Sparkles className="h-3.5 w-3.5 text-[#e5a00d]" aria-hidden="true" />
            Body Gestures
          </h2>
          <button
            type="button"
            onClick={() => onClearGesture(actorId)}
            className="rounded px-1.5 py-0.5 text-[10px] text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-100"
          >
            Clear
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {GESTURE_LIBRARY.map((g) => {
            const res = resolveGestureClip(g.type, clipNames, {
              customDefinitions: performance.customGestures,
            });
            const active = perfSnap?.activeGesture === g.type;
            return (
              <button
                key={g.type}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onSetGesture(actorId, g.type, {
                    intensity: gestureWeight,
                    speed: gestureSpeed,
                    duration: g.defaultDuration,
                  })
                }
                className={`flex flex-col items-start rounded-md border px-2 py-1.5 text-left transition-colors min-h-[42px] ${
                  active
                    ? 'border-[#e5a00d]/70 bg-[#232018] text-[#f5b324]'
                    : res.available
                      ? 'border-white/[0.06] bg-[#161920] text-zinc-200 hover:border-white/15 hover:bg-[#1a1e26]'
                      : 'border-white/[0.05] bg-[#13151b] text-zinc-400 hover:border-amber-500/30'
                }`}
              >
                <span className="text-[11px] font-medium leading-tight">{g.label}</span>
                <span
                  className={`mt-0.5 font-mono text-[9px] leading-none ${
                    res.clipName
                      ? 'text-emerald-400'
                      : res.fallbackActive
                        ? 'text-sky-400'
                        : 'text-amber-400/90'
                  }`}
                >
                  {res.clipName ? `Clip: ${res.clipName}` : res.fallbackActive ? 'Procedural' : 'No clip'}
                </span>
              </button>
            );
          })}
        </div>

        {perfSnap?.gestureStatusMessage && (
          <div
            className={`flex items-start gap-1.5 rounded-md border px-2.5 py-2 text-[10px] leading-snug ${
              perfSnap.gestureAvailable
                ? 'border-white/[0.08] bg-[#161920] text-zinc-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            }`}
          >
            {!perfSnap.gestureAvailable && (
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
            )}
            <span>{perfSnap.gestureStatusMessage}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="gesture-speed" className="text-zinc-300">Speed</label>
              <span className="font-mono text-zinc-400 tabular-nums">{gestureSpeed.toFixed(1)}×</span>
            </div>
            <input
              id="gesture-speed"
              type="range"
              min={0.25}
              max={2.5}
              step={0.05}
              value={gestureSpeed}
              onChange={(e) => setGestureSpeed(Number(e.target.value))}
              className="studio-range"
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="gesture-weight" className="text-zinc-300">Weight</label>
              <span className="font-mono text-zinc-400 tabular-nums">{gestureWeight.toFixed(2)}</span>
            </div>
            <input
              id="gesture-weight"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={gestureWeight}
              onChange={(e) => setGestureWeight(Number(e.target.value))}
              className="studio-range studio-range-amber"
            />
          </div>
        </div>
      </div>

      <div className="h-px bg-white/[0.06]" />

      {/* D. Performance Timeline */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-zinc-200 tracking-wide">
            Performance Timeline
          </h2>
          <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
            {perfEvents.length} events
          </span>
        </div>

        {perfEvents.length === 0 ? (
          <p className="rounded-md border border-white/[0.06] bg-[#161920] p-2.5 text-[11px] leading-relaxed text-zinc-400">
            No performance events in {activeScene?.name ?? 'this scene'}. Add dialogue, expression, or gesture events in the Script tab to edit their timing here.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {perfEvents.map(({ event, index }) => {
              const edit = timelineEdits[index];
              const timeVal = edit?.time ?? String(event.time);
              const hasDuration = 'duration' in event && typeof event.duration === 'number';
              const durVal = edit?.duration ?? (hasDuration ? String(event.duration) : '');

              return (
                <li
                  key={`${index}-${event.type}-${event.time}`}
                  className="rounded-md border border-white/[0.06] bg-[#161920] p-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-medium text-zinc-200">
                      {summarizeEventLabel(event)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToTime(sceneStartTime + event.time)}
                      className="shrink-0 rounded border border-white/10 bg-[#0c0e12] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-[#e5a00d]/60 hover:text-[#f5b324]"
                    >
                      Preview
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="flex items-center gap-1 rounded border border-white/10 bg-[#0c0e12] px-1.5 py-0.5 text-[10px]">
                      <span className="text-zinc-500">t</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={timeVal}
                        onChange={(e) =>
                          setTimelineEdits((prev) => ({
                            ...prev,
                            [index]: {
                              time: e.target.value,
                              duration: prev[index]?.duration ?? durVal,
                            },
                          }))
                        }
                        aria-label={`Event ${index + 1} start time`}
                        className="w-full min-w-0 bg-transparent font-mono text-zinc-100 tabular-nums focus:outline-none"
                      />
                      <span className="text-zinc-500">s</span>
                    </label>
                    {'duration' in event && (
                      <label className="flex items-center gap-1 rounded border border-white/10 bg-[#0c0e12] px-1.5 py-0.5 text-[10px]">
                        <span className="text-zinc-500">dur</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={durVal}
                          onChange={(e) =>
                            setTimelineEdits((prev) => ({
                              ...prev,
                              [index]: {
                                time: prev[index]?.time ?? timeVal,
                                duration: e.target.value,
                              },
                            }))
                          }
                          aria-label={`Event ${index + 1} duration`}
                          className="w-full min-w-0 bg-transparent font-mono text-zinc-100 tabular-nums focus:outline-none"
                        />
                        <span className="text-zinc-500">s</span>
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasPendingEdits && (
          <button
            type="button"
            onClick={handleApplyTimelineEdits}
            className="w-full rounded-md bg-[#e5a00d] px-3 py-1.5 text-xs font-semibold text-[#0c0e12] transition-colors hover:bg-[#f5b324]"
          >
            Apply Timing Changes
          </button>
        )}

        {timelineFeedback && (
          <p className="text-[10px] text-emerald-300">{timelineFeedback}</p>
        )}
      </div>
    </section>
  );
};
