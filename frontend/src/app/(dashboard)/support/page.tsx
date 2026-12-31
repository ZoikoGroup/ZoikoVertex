'use client';

import React, { useState, useEffect } from 'react';
import { 
  HelpCircle, 
  Mail, 
  MessageSquare, 
  ShieldCheck, 
  ExternalLink,
  Send,
  Loader2
} from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslations } from 'next-intl';

const SUPPORT_EMAIL = 'info@zoikovertex.com';

export default function SupportPage() {
  const t = useTranslations('supportPage');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);
  // Prefilled from query params (e.g. the billing page's "Contact Sales" → upgrade flow).
  const [category, setCategory] = useState('Authentication Issue');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  // Open Gmail's web compose window directly (works on any machine, no mail
  // handler needed). Also copy the address to the clipboard as a fallback so the
  // user can always reach support by email even if the popup is blocked.
  const GMAIL_COMPOSE = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(SUPPORT_EMAIL)}&su=${encodeURIComponent('ZoikoVertex Support Request')}`;
  const copySupportEmail = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    try {
      navigator.clipboard?.writeText(SUPPORT_EMAIL);
      setEmailCopied(true);
      setTimeout(() => setEmailCopied(false), 2500);
    } catch { /* clipboard unavailable — Gmail compose still opens */ }
    window.open(GMAIL_COMPOSE, '_blank', 'noopener,noreferrer');
  };

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const c = p.get('category'); const s = p.get('subject'); const m = p.get('message');
      if (c) setCategory(c);
      if (s) setSubject(s);
      if (m) setDescription(m);
    } catch { /* no query params */ }
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    
    const formData = new FormData(e.currentTarget);
    const payload = {
      category: formData.get('category'),
      urgency: formData.get('urgency'),
      subject: formData.get('subject'),
      description: formData.get('description'),
    };

    try {
      await api.post('/api/v1/support/tickets', payload);
      setSubmitted(true);
    } catch (err) {
      console.error('Support submission error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="border-b border-[var(--border)] pb-3 sm:pb-4">
        <h1 className="text-lg sm:text-xl font-semibold text-[var(--foreground)] flex items-center gap-2.5">
          <HelpCircle className="w-5 h-5 text-[var(--accent)]" />
          {t('title')}
        </h1>
        <p className="text-xs sm:text-sm text-[var(--foreground-muted)] mt-0.5">
          {t('subtitle')}
        </p>
      </div>

      {/* Contact Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-lg p-3 sm:p-4">
          <Mail className="w-5 h-5 text-[var(--accent)] mb-2" />
          <h3 className="text-sm font-medium text-[var(--foreground)] mb-0.5">{t('emailSupport')}</h3>
          <p className="text-xs text-[var(--foreground-muted)] mb-2">{t('emailResponse')}</p>
          <a
            href={GMAIL_COMPOSE}
            onClick={copySupportEmail}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-[var(--accent)] hover:underline inline-flex items-center gap-1"
          >
            {SUPPORT_EMAIL} <ExternalLink className="w-3 h-3" />
          </a>
          {emailCopied && (
            <p className="text-[10px] text-success-text mt-1">{t('gmailCopied')}</p>
          )}
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-lg p-3 sm:p-4">
          <MessageSquare className="w-5 h-5 text-[var(--accent)] mb-2" />
          <h3 className="text-sm font-medium text-[var(--foreground)] mb-0.5">{t('liveChat')}</h3>
          <p className="text-xs text-[var(--foreground-muted)] mb-2">{t('liveChatHours')}</p>
          <button onClick={() => window.dispatchEvent(new Event('toggle-chatbot'))} type="button" className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-90 cursor-pointer">
            <MessageSquare className="w-3.5 h-3.5" /> {t('openChat')}
          </button>
        </div>

      </div>

      {/* Ticket Form */}
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[var(--border)]">
          <h2 className="text-sm font-semibold text-[var(--foreground)]">{t('ticketTitle')}</h2>
          <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('ticketSubtitle')}</p>
        </div>

        {submitted ? (
          <div className="py-10 sm:py-12 px-4 sm:px-6 text-center">
            <div className="w-12 h-12 bg-success-bg dark:bg-success-text/10 rounded-full flex items-center justify-center mx-auto mb-4">
              <ShieldCheck className="w-6 h-6 text-success-text dark:text-success-text" />
            </div>
            <h3 className="text-base font-semibold text-[var(--foreground)] mb-1">{t('requestReceived')}</h3>
            <p className="text-sm text-[var(--foreground-muted)] max-w-md mx-auto mb-5">
              {t('requestReceivedBody')}
            </p>
            <button
              onClick={() => setSubmitted(false)}
              className="text-sm text-[var(--accent)] hover:underline font-medium"
            >
              {t('submitAnother')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--foreground)] mb-1">{t('category')}</label>
                <select name="category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)] transition-colors">
                  <option value="Authentication Issue">{t('catAuth')}</option>
                  <option value="Organization Management">{t('catOrg')}</option>
                  <option value="Social Posting Error">{t('catPosting')}</option>
                  <option value="Governance Workflow">{t('catGovernance')}</option>
                  <option value="Billing & Plans">{t('catBilling')}</option>
                  <option value="General Feedback">{t('catFeedback')}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground)] mb-1">{t('urgency')}</label>
                <select name="urgency" className="w-full bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)] transition-colors">
                  <option value="Standard (Normal operations)">{t('urgStandard')}</option>
                  <option value="Urgent (Execution blocked)">{t('urgUrgent')}</option>
                  <option value="Critical (Security/System down)">{t('urgCritical')}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--foreground)] mb-1">{t('subject')}</label>
              <input
                name="subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={t('subjectPlaceholder')}
                className="w-full bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--foreground)] mb-1">{t('description')}</label>
              <textarea
                name="description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('descriptionPlaceholder')}
                className="w-full bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors resize-none"
                required
              ></textarea>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-foreground text-sm font-medium rounded-md transition-colors flex items-center justify-center"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Send className="w-4 h-4 mr-2" />
                  {t('submit')}
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
