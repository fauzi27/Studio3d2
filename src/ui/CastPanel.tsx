import React, { useState } from 'react';
import { Eye, EyeOff, MessageSquare, Plus, Trash2, UserPlus } from 'lucide-react';
import type {
  CharacterInteractionMode,
  LoadedAssetRecord,
  ManagedCharacterSnapshot,
} from '../types/studio';

interface CastPanelProps {
  characters: ManagedCharacterSnapshot[];
  selectedCharacterId: string | null;
  assets: LoadedAssetRecord[];
  onSpawnStandIn: (name?: string) => void;
  onSpawnFromAsset: (assetId: string) => void;
  onSelectCharacter: (id: string) => void;
  onRemoveCharacter: (id: string) => void;
  onSetCharacterVisible: (id: string, visible: boolean) => void;
  onSetCharacterSpeed: (id: string, speed: number) => void;
  onTriggerInteraction: (
    actorId: string,
    targetId: string,
    mode: CharacterInteractionMode
  ) => void;
}

export const CastPanel: React.FC<CastPanelProps> = ({
  characters,
  selectedCharacterId,
  assets,
  onSpawnStandIn,
  onSpawnFromAsset,
  onSelectCharacter,
  onRemoveCharacter,
  onSetCharacterVisible,
  onSetCharacterSpeed,
  onTriggerInteraction,
}) => {
  const [newName, setNewName] = useState('');
  const [interactTarget, setInteractTarget] = useState('');
  const charAssets = assets.filter((a) => a.role === 'character');
  const selected = characters.find((c) => c.id === selectedCharacterId) ?? null;
  const otherActors = characters.filter((c) => c.id !== selectedCharacterId);
  const effectiveTarget =
    otherActors.find((a) => a.id === interactTarget)?.id ?? otherActors[0]?.id ?? '';

  const handleSpawn = (e: React.FormEvent) => {
    e.preventDefault();
    onSpawnStandIn(newName.trim() || undefined);
    setNewName('');
  };

  return (
    <section aria-label="Cast and multi-character manager" className="space-y-4">
      {/* Add Cast Member */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-zinc-200 tracking-wide">Cast</h2>
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {characters.length}
          </span>
        </div>

        <form onSubmit={handleSpawn} className="grid grid-cols-[1fr_auto] gap-1.5">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Actor name (e.g. Customer)"
            aria-label="New actor name"
            className="min-w-0 rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1 rounded-md bg-[#e5a00d] px-2.5 text-xs font-semibold text-[#0c0e12] transition-colors hover:bg-[#f5b324] whitespace-nowrap"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </button>
        </form>

        {charAssets.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {charAssets.map((asset) => (
              <button
                key={asset.id}
                type="button"
                onClick={() => onSpawnFromAsset(asset.id)}
                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[10px] text-zinc-300 transition-colors hover:border-[#e5a00d]/60 hover:text-white"
              >
                <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                {asset.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="h-px bg-white/[0.06]" />

      {/* Active Characters List */}
      <div className="space-y-2">
        {characters.length === 0 ? (
          <p className="rounded-md border border-white/[0.06] bg-[#161920] p-3 text-xs text-zinc-400">
            No actors on stage. Add an actor above or import a GLB character.
          </p>
        ) : (
          <ul className="space-y-2">
            {characters.map((c) => {
              const active = c.id === selectedCharacterId;
              return (
                <li
                  key={c.id}
                  className={`space-y-2 rounded-md border p-2.5 transition-colors ${
                    active
                      ? 'border-[#e5a00d]/70 bg-[#1f222a]'
                      : 'border-white/[0.06] bg-[#161920]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectCharacter(c.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-medium text-zinc-100">{c.name}</div>
                      <div className="font-mono text-[10px] text-zinc-400 truncate">
                        id: {c.id}
                        {c.activeClipName ? ` · ${c.activeClipName}` : ''}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSetCharacterVisible(c.id, !c.visible)}
                        aria-label={c.visible ? `Hide ${c.name}` : `Show ${c.name}`}
                        className="rounded p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        {c.visible ? (
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 text-zinc-600" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveCharacter(c.id)}
                        aria-label={`Remove ${c.name}`}
                        className="rounded p-1 text-zinc-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Independent character playback speed */}
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Clip Speed</span>
                      <span className="font-mono tabular-nums">{c.playbackSpeed.toFixed(2)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={2.5}
                      step={0.05}
                      value={c.playbackSpeed}
                      onChange={(e) => onSetCharacterSpeed(c.id, Number(e.target.value))}
                      aria-label={`${c.name} animation speed`}
                      className="studio-range"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Character-to-Character Interaction */}
      {selected && otherActors.length > 0 && (
        <>
          <div className="h-px bg-white/[0.06]" />
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-200 tracking-wide">
              Interaction ({selected.name})
            </h3>
            <select
              value={effectiveTarget}
              onChange={(e) => setInteractTarget(e.target.value)}
              aria-label="Interaction target character"
              className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
            >
              {otherActors.map((o) => (
                <option key={o.id} value={o.id}>
                  Target: {o.name} ({o.id})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onTriggerInteraction(selected.id, effectiveTarget, 'lookAt')}
                className="rounded border border-white/[0.08] bg-[#161920] px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-[#e5a00d]/60 hover:text-white"
              >
                Look At
              </button>
              <button
                type="button"
                onClick={() => onTriggerInteraction(selected.id, effectiveTarget, 'talk')}
                className="inline-flex items-center justify-center gap-1 rounded border border-[#e5a00d]/50 bg-[#232018] px-2 py-1.5 text-[11px] font-medium text-[#f5b324] transition-colors hover:border-[#e5a00d]"
              >
                <MessageSquare className="h-3 w-3" aria-hidden="true" />
                Talk
              </button>
              <button
                type="button"
                onClick={() => onTriggerInteraction(selected.id, effectiveTarget, 'none')}
                className="rounded border border-white/[0.08] bg-[#161920] px-2 py-1.5 text-[11px] font-medium text-zinc-400 transition-colors hover:text-zinc-100"
              >
                Clear
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
