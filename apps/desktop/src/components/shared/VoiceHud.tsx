import { Loader2, Square, X } from 'lucide-react';
import { useHud } from '../../lib/voice-hud';

const DOTS = 9;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Pílula flutuante, sempre visível enquanto a Cactos está ouvindo ou transcrevendo — em qualquer tela. */
export function VoiceHud() {
  const hud = useHud();
  if (!hud) return null;
  const recording = hud.phase === 'recording';
  const label = recording ? 'Ouvindo' : hud.phase === 'transcribing' ? 'Transcrevendo…' : 'Iniciando o microfone…';
  const active = Math.max(1, Math.round(hud.level * DOTS * 2));
  return (
    <div className="voice-hud" role="status" aria-live="polite" aria-label={recording ? `Ouvindo ${clock(hud.seconds)}` : label}>
      {recording ? (
        <span className="voice-hud-dots" aria-hidden>{Array.from({ length: DOTS }, (_, index) => <i key={index} data-on={Math.abs(index - (DOTS - 1) / 2) * 2 < active || undefined} style={{ ['--i' as string]: index }} />)}</span>
      ) : <Loader2 size={14} className="fr-spin" aria-hidden />}
      <span className="voice-hud-label">{label}</span>
      {recording && <span className="voice-hud-clock">{clock(hud.seconds)}</span>}
      {recording && (
        <>
          <span className="voice-hud-sep" aria-hidden />
          <button type="button" className="voice-hud-stop" onClick={hud.onStop} aria-label={hud.pushToTalk ? 'Parar e transcrever' : 'Parar e transcrever'} title="Parar e transcrever"><Square size={12} aria-hidden /></button>
          {!hud.pushToTalk && <button type="button" className="voice-hud-cancel" onClick={hud.onCancel} aria-label="Descartar gravação" title="Descartar"><X size={12} aria-hidden /></button>}
        </>
      )}
    </div>
  );
}
