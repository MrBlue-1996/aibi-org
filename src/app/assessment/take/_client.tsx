'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { SiteHeader } from '@/components/mockup';
import { useAssessmentV2, QUESTIONS_PER_SESSION } from '../_lib/useAssessmentV2';
import { ProgressBar } from '../_components/ProgressBar';
import { EmailGate } from '../_components/EmailGate';

// ResultsViewV3 is a ~25 KB source component (drags in PdfDownloadButton +
// SignupModal + result-rendering helpers). It only renders after the user
// completes questions AND captures email. Defer the chunk until then so
// the initial page bundle stays light — the user has spent ~2 minutes
// answering questions by the time this is needed.
const ResultsViewV3 = dynamic(
  () => import('../_components/ResultsViewV3').then((mod) => mod.ResultsViewV3),
  { ssr: false },
);

export default function AssessmentPage() {
  const state = useAssessmentV2();
  const [capturedEmail, setCapturedEmail] = useState<string | null>(null);
  const [capturedFirstName, setCapturedFirstName] = useState<string | null>(null);
  const [capturedInstitution, setCapturedInstitution] = useState<string | null>(null);
  const [capturedProfileId, setCapturedProfileId] = useState<string | null>(null);
  const [usedFreeEmail, setUsedFreeEmail] = useState(false);
  const [mounted, setMounted] = useState(false);
  const scoreHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (state.isComplete && state.phase === 'score') {
      requestAnimationFrame(() => scoreHeadingRef.current?.focus());
    }
  }, [state.isComplete, state.phase, state.totalScore, state.tier]);

  useEffect(() => {
    if (state.phase === 'results' && capturedEmail) {
      requestAnimationFrame(() => {
        window.scrollTo(0, 0);
      });
    }
  }, [state.phase, capturedEmail]);

  if (!mounted) {
    return <AssessmentSkeleton />;
  }

  const inQuestionsPhase = state.phase === 'questions';

  return (
    <div className="mockup-scope">
      {inQuestionsPhase ? (
        <AssessmentFlowHeader
          progress={state.progress}
          questionNumber={state.currentQuestion + 1}
          totalQuestions={QUESTIONS_PER_SESSION}
        />
      ) : (
        <SiteHeader
          activePath="/assessment"
          cta={{ label: 'Restart', href: '#restart' }}
        />
      )}
      <main className="mk-take">
        <h1 className="sr-only">AI Readiness Assessment</h1>
        {!inQuestionsPhase && (
          <ProgressBar progress={1} />
        )}

        {inQuestionsPhase && state.selectedQuestions.length > 0 && (() => {
          const q = state.selectedQuestions[state.currentQuestion];
          const selected = state.answers[state.currentQuestion];
          return (
            <>
              <section className="mk-take-q-panel" aria-label="Question">
                <div className="mk-take-q-prompt">
                  <p className="mk-k">{q.dimension}</p>
                  <h2>{q.prompt}</h2>
                  {state.currentQuestion > 0 && (
                    <button
                      type="button"
                      className="mk-take-q-back"
                      onClick={state.goBack}
                    >
                      ← Back
                    </button>
                  )}
                </div>
                <div className="mk-take-q-options">
                  {q.options.map((opt) => {
                    const isSelected = selected === opt.points;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => state.answer(opt.points)}
                        className={`mk-take-q-option${isSelected ? ' is-selected' : ''}`}
                      >
                        <span className="mk-take-q-option-label">{opt.label}</span>
                        <span className="mk-take-q-option-mark" aria-hidden="true">
                          {isSelected ? '✓' : '→'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </>
          );
        })()}

        <div className="mk-take-inner">

          {state.phase === 'score' && state.tier && (() => {
            const breakdown = state.getDimensionBreakdown();
            const breakdownEntries = Object.entries(breakdown);
            const topGapEntry = breakdownEntries.length > 0
              ? breakdownEntries.reduce((a, b) =>
                  a[1].score / a[1].maxScore < b[1].score / b[1].maxScore ? a : b
                )
              : null;
            const topGapLabel = topGapEntry?.[1].label ?? 'Documentation';
            return (
              <div className="mk-take-score">
                {/* SCORE REVEAL — dark navy, no email yet */}
                <section
                  ref={scoreHeadingRef as React.RefObject<HTMLElement>}
                  tabIndex={-1}
                  className="mk-take-snap"
                  aria-label="Readiness snapshot"
                >
                  <div className="mk-take-snap-copy">
                    <p className="mk-take-snap-k">Diagnostic complete</p>
                    <h2>Your top gap: {topGapLabel}.</h2>
                    <p className="mk-take-snap-lede">
                      Enter your work email below for the full breakdown and a starter artifact you can use this week.
                    </p>
                  </div>
                  <div className="mk-take-snap-card">
                    <div className="mk-take-snap-score">
                      <p className="mk-k">Readiness score</p>
                      <div className="mk-take-snap-num">
                        <span className="mk-v">{state.totalScore}</span>
                        <span className="mk-u">/ 48</span>
                      </div>
                      <div className="mk-take-snap-tier">
                        <p className="mk-k">Tier</p>
                        <p className="mk-take-snap-tier-v">{state.tier.label}</p>
                      </div>
                    </div>
                    <div className="mk-take-snap-meta">
                      <ResultMeta
                        label="Dimensions scored"
                        value={String(Object.keys(state.getDimensionBreakdown()).length)}
                      />
                      <ResultMeta label="Top gap" value={topGapLabel} />
                      <ResultMeta
                        label="Questions"
                        value={`${QUESTIONS_PER_SESSION} of ${QUESTIONS_PER_SESSION}`}
                      />
                    </div>
                  </div>
                </section>

                {/* INSIGHT CARD — 3-column on cream */}
                <section className="mk-take-insight" aria-label="Your first move">
                  <div className="mk-take-insight-col">
                    <p className="mk-k">Your first move</p>
                    <h3>Write the review path.</h3>
                    <p>
                      Your top gap is <strong>{topGapLabel}</strong>. Start by defining who
                      reviews AI-supported work, what they check, and where the reviewed output
                      is saved.
                    </p>
                  </div>
                  <div className="mk-take-insight-col">
                    <p className="mk-k">Starter outline</p>
                    <h3>AI Workflow SOP</h3>
                    <ul className="mk-take-insight-list">
                      <li>Tool used</li>
                      <li>Allowed input</li>
                      <li>Human reviewer</li>
                      <li>Retention rule</li>
                    </ul>
                  </div>
                  <div className="mk-take-insight-col">
                    <p className="mk-k">Useful next reads</p>
                    <a href="/playbooks/compliance" className="mk-take-insight-link">
                      <strong>Compliance Playbook</strong>
                      <span>Use-case intake, review evidence, approval workflow.</span>
                    </a>
                    <a
                      href="/research/templates/ai-workflow-sop"
                      className="mk-take-insight-link"
                    >
                      <strong>AI Workflow SOP Template</strong>
                      <span>The fields examiners actually look at.</span>
                    </a>
                  </div>
                </section>

                {/* EMAIL CAPTURE — the real EmailGate */}
                <section className="mk-take-send" aria-label="Send the full report">
                  <header>
                    <p className="mk-k">Ready for the full breakdown?</p>
                    <h2>Send the report and keep the starter artifact.</h2>
                    <p>
                      Get the 8-dimension breakdown, copy-ready Markdown artifact, and
                      recommended next step sent to your work email.
                    </p>
                  </header>
                  <div className="mk-take-send-form">
                    <EmailGate
                      score={state.totalScore}
                      tierId={state.tier.id}
                      tierLabel={state.tier.label}
                      answers={state.answers}
                      version="v3"
                      maxScore={48}
                      dimensionBreakdown={breakdown}
                      onCaptured={(email, extras) => {
                        setCapturedEmail(email);
                        setCapturedFirstName(extras.firstName ?? null);
                        setCapturedInstitution(extras.institutionName ?? null);
                        setCapturedProfileId(extras.profileId ?? null);
                        setUsedFreeEmail(extras.usedFreeEmail ?? false);
                        if (extras.profileId) {
                          try {
                            window.history.replaceState({}, '', `/results/${extras.profileId}`);
                          } catch {
                            // ignore
                          }
                        }
                        state.advanceToResults();
                      }}
                    />
                  </div>
                </section>

                <div className="mk-take-restart">
                  <button type="button" onClick={state.restart} className="mk-take-restart-btn">
                    Start over
                  </button>
                </div>
              </div>
            );
          })()}

          {state.phase === 'results' && state.tier && capturedEmail && (
            <>
              {usedFreeEmail && (
                <aside className="mk-take-note" aria-label="Personal email notice">
                  <p className="mk-k">Note</p>
                  <p>
                    You submitted a personal email. The report below is tailored using the
                    institution you provided. If you&rsquo;d prefer follow-up emails to land at
                    your work address, just retake the assessment with your work email and
                    we&rsquo;ll merge the records.
                  </p>
                </aside>
              )}
              <ResultsViewV3
                score={state.totalScore}
                tier={state.tier}
                dimensionBreakdown={state.getDimensionBreakdown()}
                email={capturedEmail}
                tierId={state.tier.id}
                firstName={capturedFirstName}
                institutionName={capturedInstitution}
                profileId={capturedProfileId}
              />
            </>
          )}
        </div>
      </main>
    </div>
  );
}

// Compact in-flow header for the questions phase. The full marketing
// SiteHeader (Home · Assess · Learn · Resources · Institutions) is wrong
// chrome mid-task — the user is answering, not browsing. This minimal
// header keeps the wordmark for trust, gives a Save & exit, and shows
// the live position. The thin progress bar lives inside the same band so
// the question prompt is the first content the user reads.
function AssessmentFlowHeader({
  progress,
  questionNumber,
  totalQuestions,
}: {
  progress: number;
  questionNumber: number;
  totalQuestions: number;
}) {
  return (
    <header className="mk-take-flow-header" role="banner">
      <div className="mk-take-flow-header-row">
        <Link href="/" className="mk-take-flow-brand" aria-label="The AI Banking Institute home">
          <span className="mk-take-flow-brand-name">The AI Banking Institute</span>
          <span className="mk-take-flow-brand-sub">AI Readiness Assessment</span>
        </Link>
        <div className="mk-take-flow-meta">
          <span className="mk-take-flow-q">
            Question {questionNumber} of {totalQuestions}
          </span>
          <Link href="/assessment" className="mk-take-flow-exit">
            Save &amp; exit
          </Link>
        </div>
      </div>
      <ProgressBar progress={progress} />
    </header>
  );
}

function ResultMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className="mk-take-snap-meta-card">
      <p className="mk-k">{label}</p>
      <p className="mk-take-snap-meta-v">{value}</p>
    </div>
  );
}

// Pre-hydration skeleton — purely shape, no copy. Matches the QuestionCard
// layout (label row + heading + 4 option rows) so the layout doesn't jump
// when real content swaps in.
function AssessmentSkeleton() {
  return (
    <div className="mockup-scope">
      <main className="mk-take" aria-hidden="true">
        <div className="mk-take-progress-skeleton" />
        <div className="mk-take-inner">
          <div className="mk-take-skeleton">
            <div className="mk-take-skeleton-row">
              <div className="mk-take-skeleton-bar mk-w-32" />
              <div className="mk-take-skeleton-bar mk-w-24" />
            </div>
            <div className="mk-take-skeleton-bar mk-h-10" />
            <div className="mk-take-skeleton-bar mk-h-10 mk-w-75" />
            <div className="mk-take-skeleton-options">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="mk-take-skeleton-opt" />
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
