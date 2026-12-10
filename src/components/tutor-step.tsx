'use client';

/**
 * The Tutor step of /learn/[resourceId]: the voice tutor and the evaluation,
 * once two steps, in one, with the mode picked at the top. The layout is the
 * interview mock's (InterviewMode): a title with one paragraph, then the
 * choices as radio cards with a line each. The flows below are the same ones
 * the two steps had.
 */

import { cn } from '@/lib/utils';
import type { Language } from '@/lib/translations';
import type { TutorMode } from '@/lib/learn-progress';

const MODES: TutorMode[] = ['practice', 'evaluate'];

const COPY: Record<Language, { title: string; intro: string; legend: string; modes: Record<TutorMode, { label: string; blurb: string }> }> = {
  es: {
    title: 'Tutor',
    intro:
      'Repasás los conceptos de la lección en voz alta con un tutor. En Práctica te guía y te dice qué reforzar; en Evaluar comprueba cuánto sabés de cada concepto y te deja un puntaje.',
    legend: 'Modo',
    modes: {
      practice: { label: 'Práctica', blurb: 'Te guía concepto por concepto y te dice qué reforzar antes de evaluarte.' },
      evaluate: { label: 'Evaluar', blurb: 'Una conversación que comprueba cuánto sabés de cada concepto y te deja un puntaje.' },
    },
  },
  en: {
    title: 'Tutor',
    intro:
      'You go over the lesson’s concepts out loud with a tutor. In Practice it guides you and tells you what to reinforce; in Evaluate it checks how much you know about each concept and leaves a score.',
    legend: 'Mode',
    modes: {
      practice: { label: 'Practice', blurb: 'Guides you concept by concept and tells you what to reinforce before the evaluation.' },
      evaluate: { label: 'Evaluate', blurb: 'A conversation that checks how much you know about each concept and leaves a score.' },
    },
  },
};

interface TutorStepProps {
  language: Language;
  mode: TutorMode;
  onModeChange: (mode: TutorMode) => void;
  /** The flow of the chosen mode. */
  children: React.ReactNode;
}

export function TutorStep({ language, mode, onModeChange, children }: TutorStepProps) {
  const copy = COPY[language] ?? COPY.es;
  return (
    <div className="space-y-6" data-testid="tutor-step">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-j-text">{copy.title}</h1>
        <p className="text-sm text-j-text-secondary">{copy.intro}</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">{copy.legend}</legend>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={copy.legend}>
          {MODES.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={id === mode}
              data-tutor-mode={id}
              onClick={() => onModeChange(id)}
              className={cn(
                'min-h-[56px] border px-3 py-2 text-left transition-colors',
                id === mode ? 'border-j-accent bg-j-accent/10' : 'border-j-border-input hover:border-j-accent',
              )}
            >
              <span className="block text-sm font-medium text-j-text">{copy.modes[id].label}</span>
              <span className="block text-xs text-j-text-secondary">{copy.modes[id].blurb}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="border-t border-j-border pt-8">{children}</div>
    </div>
  );
}
