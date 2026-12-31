import React from 'react';
import { Clock, CheckCircle2, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useLocaleFormat } from '@/lib/i18nfx/displayPrefs';

interface SuggestedTime {
  time: string;
  label: string;
  reasoning?: string;
  confidence_score?: number;
}

interface SchedulingPanelProps {
  suggestedTimes: SuggestedTime[];
  selectedTime: string;
  onSelect: (time: string) => void;
  customTime: string;
  onCustomTimeChange: (val: string) => void;
  contentType: string;
  audienceRegion: string;
  setAudienceRegion: (val: string) => void;
  audienceAgeGroup: string;
  setAudienceAgeGroup: (val: string) => void;
  onMagicSchedule: () => void;
  isFetchingRecommendations: boolean;
}

const SchedulingPanel: React.FC<SchedulingPanelProps> = ({
  suggestedTimes,
  selectedTime,
  onSelect,
  customTime,
  onCustomTimeChange,
  contentType,
  audienceRegion,
  setAudienceRegion,
  audienceAgeGroup,
  setAudienceAgeGroup,
  onMagicSchedule,
  isFetchingRecommendations
}) => {
  const t = useTranslations('publishParts');
  const lf = useLocaleFormat();
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-lg font-bold text-[var(--foreground)] flex items-center gap-2">
          <Clock className="w-5 h-5 text-warning-text" />
          {t('schedulingTitle')}
        </h2>
        <button
          onClick={onMagicSchedule}
          disabled={isFetchingRecommendations}
          className="bg-info-text hover:brightness-110 text-foreground text-xs font-bold py-2 px-4 rounded-xl flex items-center gap-2 transition-colors shadow-lg shadow-info-text/20 disabled:opacity-50"
        >
          {isFetchingRecommendations ? (
            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
          {t('schedulingMagicSchedule')}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
        <div>
          <label className="block text-xs font-bold text-[var(--foreground-muted)] mb-1">{t('schedulingTargetRegion')}</label>
          <select 
            value={audienceRegion} 
            onChange={(e) => setAudienceRegion(e.target.value)}
            className="w-full bg-card border border-border rounded-lg px-3 py-2 text-foreground text-xs outline-none focus:border-info-border"
          >
            <option value="Global">{t('regionGlobal')}</option>
            <option value="US (EST)">{t('regionUsEst')}</option>
            <option value="US (PST)">{t('regionUsPst')}</option>
            <option value="UK / Europe">{t('regionUkEurope')}</option>
            <option value="Asia Pacific">{t('regionAsiaPacific')}</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-bold text-[var(--foreground-muted)] mb-1">{t('schedulingTargetAgeGroup')}</label>
          <select 
            value={audienceAgeGroup} 
            onChange={(e) => setAudienceAgeGroup(e.target.value)}
            className="w-full bg-card border border-border rounded-lg px-3 py-2 text-foreground text-xs outline-none focus:border-info-border"
          >
            <option value="All Ages">{t('ageAll')}</option>
            <option value="18-24">{t('age18to24')}</option>
            <option value="25-34">{t('age25to34')}</option>
            <option value="35-44">35-44</option>
            <option value="Professionals">{t('ageProfessionals')}</option>
          </select>
        </div>
      </div>

      {suggestedTimes.length > 0 ? (
        <div className="space-y-3 mb-6">
          <p className="text-xs text-[var(--foreground-muted)] mb-2">{t('schedulingSuggestedFor', { contentType })}</p>
          {suggestedTimes.map((slot, i) => (
            <label key={i} className={`flex items-start p-3 rounded-xl border cursor-pointer transition-colors ${selectedTime === slot.time ? 'bg-info-bg border-info-border' : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--card-border)]'}`}>
              <input 
                type="radio" name="schedule" 
                checked={selectedTime === slot.time}
                onChange={() => onSelect(slot.time)}
                className="hidden"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <p className={`text-sm font-bold ${selectedTime === slot.time ? 'text-info-text' : 'text-[var(--foreground)]'}`}>
                    {lf.dateTime(slot.time, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </p>
                  {slot.confidence_score && (
                    <span className="text-[10px] bg-info-bg text-info-text px-1.5 py-0.5 rounded-full font-mono">
                      {t('schedulingConfidence', { percent: Math.round(slot.confidence_score * 100) })}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--foreground-muted)] mt-1">{slot.label}</p>
                {slot.reasoning && (
                  <p className="text-xs text-info-text/80 mt-1.5 italic bg-info-bg p-2 rounded-lg border border-info-border">
                    &quot;{slot.reasoning}&quot;
                  </p>
                )}
              </div>
              {selectedTime === slot.time && <CheckCircle2 className="w-5 h-5 text-info-text mt-1 ml-3 shrink-0" />}
            </label>
          ))}
        </div>
      ) : (
        <div className="text-xs text-[var(--foreground-muted)] p-4 bg-[var(--surface)] rounded-xl border border-[var(--border)] mb-6 text-center">
          {t('schedulingEmpty')}
        </div>
      )}

      <label className={`flex items-center p-3 rounded-xl border cursor-pointer transition-colors mb-3 ${selectedTime === 'immediate' ? 'bg-success-bg border-success-border' : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--card-border)]'}`}>
        <input 
          type="radio" name="schedule" 
          checked={selectedTime === 'immediate'}
          onChange={() => onSelect('immediate')}
          className="hidden"
        />
        <div className="flex-1">
          <p className={`text-sm font-bold ${selectedTime === 'immediate' ? 'text-success-text' : 'text-[var(--foreground)]'}`}>{t('schedulingPostImmediately')}</p>
          <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('schedulingPostImmediatelyHint')}</p>
        </div>
        {selectedTime === 'immediate' && <CheckCircle2 className="w-5 h-5 text-success-text" />}
      </label>

      <div className={`p-3 rounded-xl border transition-colors ${selectedTime === 'custom' ? 'bg-info-bg border-info-border' : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--card-border)]'}`}>
        <label className="flex items-center cursor-pointer">
          <input 
            type="radio" name="schedule" 
            checked={selectedTime === 'custom'}
            onChange={() => onSelect('custom')}
            className="hidden"
          />
          <div className="flex-1">
            <p className={`text-sm font-bold ${selectedTime === 'custom' ? 'text-info-text' : 'text-[var(--foreground)]'}`}>{t('schedulingCustom')}</p>
            <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t('schedulingCustomHint')}</p>
          </div>
          {selectedTime === 'custom' && <CheckCircle2 className="w-5 h-5 text-info-text" />}
        </label>
        
        {selectedTime === 'custom' && (
          <div className="mt-3 pt-3 border-t border-[var(--border)]/50">
            <input 
              type="datetime-local" 
              value={customTime}
              onChange={(e) => onCustomTimeChange(e.target.value)}
              className="w-full bg-[var(--card)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)] text-xs outline-none focus:border-info-border"
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default SchedulingPanel;
