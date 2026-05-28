'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { saveReadinessResult, type DimensionScoreSerialized } from '@/lib/user-data';
import { trackEmailCaptured } from '@/lib/analytics/events';

interface EmailGateProps {
  readonly score: number;
  readonly tierId: string;
  readonly tierLabel: string;
  readonly answers: readonly number[];
  readonly version?: 'v1' | 'v2' | 'v3';
  readonly maxScore?: number;
  readonly dimensionBreakdown?: Record<string, DimensionScoreSerialized>;
  readonly onCaptured: (
    email: string,
    extras: {
      readonly firstName?: string;
      readonly institutionName?: string;
      readonly profileId?: string | null;
      /** True when the captured email is from a known free-mail provider.
          Lets the post-capture surface show a soft nudge to re-submit with
          a work email. See #189 + 2026-05-18 product call. */
      readonly usedFreeEmail?: boolean;
      /** One-click magic-link URL into /dashboard. Null when Supabase isn't
          configured locally or when link generation failed — the report
          still renders, just without the dashboard CTA. #303. */
      readonly magicLinkUrl?: string | null;
    },
  ) => void;
}

type Status = 'idle' | 'submitting' | 'error';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Free-mail providers. When an email matches one of these AND institution
// is empty, the gate blocks submit with an inline message asking for the
// institution. When institution IS provided, the submit proceeds and the
// post-capture surface shows a soft nudge. See #189 + 2026-05-18 product
// call (DECISIONS.md).
const FREE_EMAIL_DOMAINS = new Set<string>([
  'gmail.com', 'googlemail.com',
  'yahoo.com', 'yahoo.co.uk', 'yahoo.ca', 'ymail.com', 'rocketmail.com',
  'hotmail.com', 'hotmail.co.uk', 'hotmail.fr', 'live.com', 'live.co.uk', 'msn.com',
  'outlook.com', 'outlook.co.uk',
  'icloud.com', 'me.com', 'mac.com',
  'aol.com',
  'protonmail.com', 'proton.me', 'pm.me',
  'mail.com', 'gmx.com', 'gmx.us',
  'zoho.com',
  'yandex.com', 'yandex.ru',
  'fastmail.com', 'fastmail.fm',
  'tutanota.com', 'tuta.io',
]);

function isFreeEmailDomain(email: string): boolean {
  const domain = email.split('@')[1]?.toLowerCase().trim();
  return domain ? FREE_EMAIL_DOMAINS.has(domain) : false;
}

export function EmailGate({
  score,
  tierId,
  tierLabel,
  answers,
  version,
  maxScore,
  dimensionBreakdown,
  onCaptured,
}: EmailGateProps) {
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState<string | null>(null);

  // Auto-skip the gate if the visitor is already signed in. We re-use their
  // auth-session email instead of asking them for it again — the most common
  // UX complaint from logged-in users completing the assessment.
  //
  // Hits the server endpoint instead of importing the Supabase browser SDK,
  // which would balloon the assessment route's First Load JS by ~64 KB.
  const autoSubmittedRef = useRef(false);
  useEffect(() => {
    if (autoSubmittedRef.current) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { user: { email: string | null } | null };
        const sessionEmail = data.user?.email;
        if (cancelled || autoSubmittedRef.current) return;
        if (!sessionEmail || !EMAIL_RE.test(sessionEmail)) return;
        autoSubmittedRef.current = true;
        setEmail(sessionEmail);
        void submit(sessionEmail);
      } catch {
        // Service down or offline — fall through to the manual form. The
        // gate still works; the user just has to type their email.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(emailToUse: string): Promise<void> {
    setStatus('submitting');
    setMessage(null);
    try {
      const res = await fetch('/api/capture-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailToUse,
          score,
          tier: tierId,
          tierLabel,
          answers,
          version,
          maxScore,
          dimensionBreakdown,
          firstName: firstName.trim() || undefined,
          institutionName: institutionName.trim() || undefined,
          // Every completer gets tier-routed follow-ups about their result —
          // there is no separate newsletter to opt into.
          marketingOptIn: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        profileId?: string | null;
        mailerliteTagAdded?: boolean;
        magicLinkUrl?: string | null;
      };
      if (!res.ok) {
        throw new Error(data.error ?? 'Something went wrong. Please try again.');
      }
      saveReadinessResult(emailToUse, {
        score,
        tierId,
        tierLabel,
        answers,
        ...(version ? { version } : {}),
        ...(maxScore !== undefined ? { maxScore } : {}),
        ...(dimensionBreakdown ? { dimensionBreakdown } : {}),
      });
      trackEmailCaptured({ tier: tierId });
      onCaptured(emailToUse, {
        firstName: firstName.trim() || undefined,
        institutionName: institutionName.trim() || undefined,
        profileId: data.profileId ?? null,
        usedFreeEmail: isFreeEmailDomain(emailToUse),
        magicLinkUrl: data.magicLinkUrl ?? null,
      });
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Unexpected error.');
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setStatus('error');
      setMessage('Please enter a valid work email.');
      return;
    }
    // Soft-gate on free-email providers: accept the personal email, but
    // only after the user provides an institution name. Without that
    // context, the report can't be tailored.
    if (isFreeEmailDomain(trimmedEmail) && !institutionName.trim()) {
      setStatus('error');
      setMessage(
        'Add your institution name so we can tailor your report. A work email also works — but if you prefer a personal address, we just need to know where you work.',
      );
      return;
    }
    await submit(trimmedEmail);
  }

  return (
    <div className="w-full max-w-5xl mx-auto">
      <div className="grid lg:grid-cols-[1fr_1fr] gap-0 border border-[color:var(--ink)]/10 rounded-[3px] overflow-hidden">
        <DeliverablePanel />

        <div className="bg-[color:#FFFFFF] p-8 md:p-10 lg:p-12">
          <p className="font-serif-sc text-[11px] uppercase tracking-[0.2em] text-[color:var(--gold)] mb-3">
            See your full results
          </p>
          <h3 className="font-serif text-3xl leading-tight text-[color:var(--ink)]">
            Where should we send your breakdown?
          </h3>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
            <FormField
              id="gate-email"
              label="Work email"
              required
              error={status === 'error' ? message : null}
            >
              <input
                id="gate-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                placeholder="name@yourbank.com"
                value={email}
                aria-invalid={status === 'error' || undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (status === 'error') {
                    setStatus('idle');
                    setMessage(null);
                  }
                }}
                className="w-full px-4 py-3 border border-[color:var(--ink)]/20 rounded-[2px] bg-[color:var(--cream)] text-[color:var(--ink)] font-sans text-base focus:outline-none focus:border-[color:var(--gold)]"
              />
            </FormField>

            <FormField
              id="gate-firstname"
              label="First name"
              hint="Optional — so we can address you correctly"
            >
              <input
                id="gate-firstname"
                type="text"
                autoComplete="given-name"
                maxLength={80}
                placeholder="Sarah"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-4 py-3 border border-[color:var(--ink)]/20 rounded-[2px] bg-[color:var(--cream)] text-[color:var(--ink)] font-sans text-base focus:outline-none focus:border-[color:var(--gold)]"
              />
            </FormField>

            <FormField
              id="gate-institution"
              label="Institution name"
              hint="Optional — helps us tailor recommendations"
            >
              <input
                id="gate-institution"
                type="text"
                autoComplete="organization"
                maxLength={120}
                placeholder="First Federal Credit Union"
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                className="w-full px-4 py-3 border border-[color:var(--ink)]/20 rounded-[2px] bg-[color:var(--cream)] text-[color:var(--ink)] font-sans text-base focus:outline-none focus:border-[color:var(--gold)]"
              />
            </FormField>

            <button
              type="submit"
              disabled={status === 'submitting'}
              className="w-full px-6 py-3 bg-[color:var(--gold)] text-[color:var(--cream)] font-sans text-[11px] font-semibold uppercase tracking-[1.2px] rounded-[2px] hover:bg-[color:var(--gold-2)] active:scale-[0.98] transition-all disabled:opacity-60"
            >
              {status === 'submitting' ? 'Sending…' : 'Show my full results'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// Left column — visual proof of what they're getting.
function DeliverablePanel() {
  return (
    <div className="bg-[color:var(--cream)] p-8 md:p-10 lg:p-12 border-b lg:border-b-0 lg:border-r border-[color:var(--ink)]/10">
      <p className="font-serif-sc text-[11px] uppercase tracking-[0.2em] text-[color:var(--gold)] mb-3">
        What you get
      </p>
      <h3 className="font-serif text-3xl leading-tight text-[color:var(--ink)]">
        A working diagnostic, not a teaser.
      </h3>

      <div
        className="mt-6 border border-[color:var(--ink)]/10 bg-[color:#FFFFFF] p-4 rounded-[2px]"
        aria-hidden="true"
      >
        <div className="flex items-baseline justify-between mb-3">
          <p className="font-serif-sc text-[10px] uppercase tracking-[0.18em] text-[color:var(--slate-600)]">
            Readiness breakdown
          </p>
          <p className="font-mono text-[10px] tabular-nums text-[color:var(--slate-600)]">
            12 dimensions
          </p>
        </div>
        {/* 12 v3 dimension labels with illustrative sample bars */}
        <div className="space-y-2">
          {([
            ['Strategic Value',          0.50],
            ['Infrastructure Readiness', 0.42],
            ['Data Quality',             0.38],
            ['Security & Approved Tools',0.55],
            ['Runtime Safeguards',       0.35],
            ['Regulatory Compliance',    0.48],
            ['Fair Lending Testing',     0.30],
            ['Human-in-the-Loop',        0.56],
            ['Talent & Culture',         0.44],
            ['Data Safety Reflexes',     0.40],
            ['Continuous Validation',    0.28],
            ['Vendor Risk',              0.62],
          ] as const).map(([label, value]) => (
            <div key={label} className="flex items-center gap-3">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[color:var(--slate-600)] w-28 shrink-0 truncate">
                {label}
              </span>
              <div className="flex-1 h-1.5 bg-[color:var(--ink)]/10 rounded-sm overflow-hidden">
                <div
                  className="h-full bg-[color:var(--gold)]"
                  style={{ width: `${value * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 font-mono text-[9px] uppercase tracking-widest text-[color:var(--slate-600)]">
          Sample only — yours will reflect your actual answers
        </p>
      </div>

      <ul className="mt-6 space-y-3">
        {[
          ['Score across 12 dimensions', 'Where you stand on strategic value, compliance, data safety, vendor risk, and eight more.'],
          ['Tailored starter artifact', 'A copy-paste-ready Markdown deliverable for your weakest dimension.'],
          ['Email copy of both', 'Yours to share with your team, your board, or your examiners.'],
        ].map(([title, body]) => (
          <li key={title} className="flex gap-3">
            <span className="mt-2 h-1.5 w-1.5 rounded-sm bg-[color:var(--gold)] shrink-0" />
            <div>
              <p className="font-serif text-base text-[color:var(--ink)]">{title}</p>
              <p className="text-sm text-[color:var(--slate-600)] leading-relaxed">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FormField({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly error?: string | null;
  readonly children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className="font-mono text-[10px] uppercase tracking-widest text-[color:var(--slate-600)]"
        >
          {label}
          {required && <span className="ml-1 text-[color:var(--gold)]">*</span>}
        </label>
        {hint && !error && (
          <span className="text-xs text-[color:var(--slate-600)]/80">{hint}</span>
        )}
      </div>
      <div className="mt-1.5">{children}</div>
      {error && (
        <p
          id={`${id}-error`}
          className="mt-1.5 text-xs text-[color:#9b2226] flex items-start gap-1.5"
          role="alert"
        >
          <span aria-hidden="true" className="font-mono leading-tight">!</span>
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
