'use client';

import type { Language } from '@/lib/translations';
import { sectionBlurb, type LessonOverview as Overview } from '@/lib/lessons/lesson-overview';

/**
 * The first screen of a lesson: what it is about, what it holds and how it is
 * studied. Nothing here is a new place: every row opens a section or a step
 * that the lesson index already has, so a first-time learner sees the whole
 * lesson before the first click.
 */

export interface OverviewStep {
  id: string;
  label: string;
  /** One plain line: what the learner does in this step. */
  description: string;
  /** A short progress note ("12/81"). */
  note?: string;
  visited: boolean;
}

export interface OverviewSection {
  title: string;
  complete: boolean;
}

interface LessonOverviewProps {
  language: Language;
  title: string;
  overview: Overview;
  /** Empty when the lesson has its own hand-written introduction, which already walks its sections. */
  sections: OverviewSection[];
  steps: OverviewStep[];
  /** The introduction is itself one of the steps: it is listed, not opened. */
  currentStepId: string;
  onSection: (index: number) => void;
  onStep: (id: string) => void;
}

const LABEL = 'font-mono text-[10px] uppercase tracking-[0.2em] text-j-text-tertiary';
const ROW = 'flex min-h-[44px] w-full items-baseline gap-3 px-3 py-2.5 text-left transition-colors';
const NUMBER = 'w-5 shrink-0 font-mono text-[10px] tabular-nums';

export function LessonOverview({
  language,
  title,
  overview,
  sections,
  steps,
  currentStepId,
  onSection,
  onStep,
}: LessonOverviewProps) {
  const es = language === 'es';
  const done = sections.filter((s) => s.complete).length;

  return (
    <div className="pt-8 pb-10 sm:pt-16 sm:pb-12" data-testid="lesson-overview">
      {sections.length > 0 && (
        <header className="mb-8 space-y-3 sm:mb-10">
          <p className={LABEL}>{es ? 'Lección' : 'Lesson'}</p>
          <h1 className="text-2xl font-bold text-j-text">{title}</h1>
          {overview.summary && <p className="text-sm leading-relaxed text-j-text-secondary" data-testid="lesson-summary">{overview.summary}</p>}
        </header>
      )}

      {sections.length > 0 && (
        <section className="mb-8 sm:mb-10" aria-label={es ? 'Qué vas a ver' : 'What it covers'}>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <p className={LABEL}>{es ? 'Qué vas a ver' : 'What it covers'}</p>
            <p className="font-mono text-[10px] tabular-nums text-j-text-tertiary">
              {es
                ? `${done} de ${sections.length} ${sections.length === 1 ? 'sección leída' : 'secciones leídas'}`
                : `${done} of ${sections.length} ${sections.length === 1 ? 'section' : 'sections'} read`}
            </p>
          </div>
          <ol className="border border-j-border">
            {sections.map((section, i) => {
              const blurb = sectionBlurb(section.title, overview.sectionBlurbs[i + 1]);
              return (
                <li key={`${i}-${section.title}`} className={i > 0 ? 'border-t border-j-border' : undefined}>
                  <button type="button" onClick={() => onSection(i)} className={`${ROW} hover:bg-j-bg-alt`}>
                    <span className={`${NUMBER} ${section.complete ? 'text-j-accent' : 'text-j-text-tertiary'}`}>
                      {section.complete ? '✓' : String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-j-text">{section.title}</span>
                      {blurb && <span className="mt-0.5 block text-xs leading-relaxed text-j-text-secondary">{blurb}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <section aria-label={es ? 'Cómo se estudia' : 'How to study it'}>
        <p className={`${LABEL} mb-3`}>{es ? 'Cómo se estudia · los pasos, en orden' : 'How to study it · the steps, in order'}</p>
        <ol className="border border-j-border">
          {steps.map((step, i) => {
            const here = step.id === currentStepId;
            const body = (
              <>
                <span className={`${NUMBER} ${here || step.visited ? 'text-j-accent' : 'text-j-text-tertiary'}`}>
                  {step.visited && !here ? '✓' : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[11px] uppercase tracking-[0.1em] text-j-text">
                    {step.label}
                    {step.note && <span className="ml-2 font-normal tabular-nums text-j-text-tertiary">{step.note}</span>}
                    {here && <span className="ml-2 font-normal normal-case tracking-normal text-j-text-tertiary">{es ? '· estás acá' : '· you are here'}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-j-text-secondary">{step.description}</span>
                </span>
              </>
            );
            return (
              <li key={step.id} className={i > 0 ? 'border-t border-j-border' : undefined}>
                {here ? (
                  <div className={`${ROW} bg-j-accent-light`}>{body}</div>
                ) : (
                  <button type="button" onClick={() => onStep(step.id)} className={`${ROW} hover:bg-j-bg-alt`}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
