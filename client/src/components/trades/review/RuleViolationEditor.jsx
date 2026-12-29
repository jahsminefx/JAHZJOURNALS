import React, { useState } from 'react';
import { Trash2, Plus, Tag, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { FormSelect } from '../../common/CustomSelect';
import { dialog } from '../../common/dialog';
import api from '../../../utils/api';

const severityOptions = ['MINOR', 'MODERATE', 'MAJOR'];

const PRESET_MISTAKE_TAGS = [
  'FOMO',
  'Chased Entry',
  'Oversized Lot',
  'Moved Stop Loss',
  'Early Exit',
  'Revenge Trade',
  'Counter-Trend',
  'No Stop Loss',
  'Ignored News',
];

const RuleViolationEditor = ({ ruleViolations, setRuleViolations, activeRules = [], onRuleCreated }) => {
  const [showViolations, setShowViolations] = useState(ruleViolations.length > 0);
  const [creatingRule, setCreatingRule] = useState(false);
  const [busyTag, setBusyTag] = useState(null);
  const [newRuleName, setNewRuleName] = useState('');

  const findRuleByName = (name) =>
    activeRules.find((r) => String(r.name || '').trim().toLowerCase() === name.trim().toLowerCase());

  const isPresetSelected = (tagName) => {
    const matchedRule = findRuleByName(tagName);
    if (!matchedRule) return false;
    return ruleViolations.some((v) => v.tradeRuleId === matchedRule.id);
  };

  const handleToggleNo = async () => {
    if (ruleViolations.length > 0) {
      const confirmed = await dialog.confirm({
        title: 'Clear logged violations?',
        message: `You have ${ruleViolations.length} rule violation(s) / mistake tag(s) selected. Switching to "No" will clear them when you save this review.`,
        confirmText: 'Clear Violations',
        cancelText: 'Keep Editing',
        variant: 'warning',
      });
      if (!confirmed) return;
      setRuleViolations([]);
    }
    setShowViolations(false);
  };

  const handleToggleYes = () => {
    setShowViolations(true);
    if (ruleViolations.length === 0 && activeRules.length > 0) {
      setRuleViolations([{ tradeRuleId: activeRules[0].id, severity: 'MINOR', note: '' }]);
    }
  };

  const addRuleViolation = () => {
    if (activeRules.length === 0) {
      toast.error('Use the quick-add box or click a mistake tag below to get started.');
      return;
    }
    setRuleViolations((current) => [
      ...current,
      { tradeRuleId: activeRules[0].id, severity: 'MINOR', note: '' },
    ]);
    setShowViolations(true);
  };

  const handleToggleMistakeTag = async (tagName) => {
    if (busyTag) return;
    const existingRule = findRuleByName(tagName);

    if (existingRule) {
      const alreadyLinked = ruleViolations.some((v) => v.tradeRuleId === existingRule.id);
      if (alreadyLinked) {
        const nextArr = ruleViolations.filter((v) => v.tradeRuleId !== existingRule.id);
        setRuleViolations(nextArr);
        if (nextArr.length === 0) setShowViolations(false);
      } else {
        setRuleViolations((current) => [
          ...current,
          { tradeRuleId: existingRule.id, severity: 'MODERATE', note: 'Mistake tag' },
        ]);
        setShowViolations(true);
      }
      return;
    }

    setBusyTag(tagName);
    try {
      const { data: created } = await api.post('/rules', {
        name: tagName,
        description: 'Preset mistake tag for trade reviews and analytics',
        active: true,
      });
      if (onRuleCreated) onRuleCreated(created);
      setRuleViolations((current) => [
        ...current,
        { tradeRuleId: created.id, severity: 'MODERATE', note: 'Mistake tag' },
      ]);
      setShowViolations(true);
      toast.success(`Tagged "${tagName}"`);
    } catch (error) {
      toast.error(error.response?.data?.message || `Could not create "${tagName}" tag.`);
    } finally {
      setBusyTag(null);
    }
  };

  const handleQuickCreateRule = async () => {
    const trimmed = newRuleName.trim();
    if (!trimmed || creatingRule) return;
    setCreatingRule(true);
    try {
      const { data: created } = await api.post('/rules', {
        name: trimmed,
        description: 'Added from trade review',
        active: true,
      });
      if (onRuleCreated) onRuleCreated(created);
      setRuleViolations((current) => [
        ...current,
        { tradeRuleId: created.id, severity: 'MODERATE', note: '' },
      ]);
      setNewRuleName('');
      setShowViolations(true);
      toast.success(`Rule "${trimmed}" created and linked.`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not create rule.');
    } finally {
      setCreatingRule(false);
    }
  };

  const updateViolation = (index, field, value) => {
    setRuleViolations((current) => current.map((v, i) => (i === index ? { ...v, [field]: value } : v)));
  };

  const removeViolation = (index) => {
    const nextArr = ruleViolations.filter((_, i) => i !== index);
    setRuleViolations(nextArr);
    if (nextArr.length === 0) setShowViolations(false);
  };

  return (
    <section className="bg-surface-muted p-6 rounded-xl border border-border space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h3 className="text-lg font-medium text-emerald-600 dark:text-emerald-400">Rules Broken &amp; Mistake Tags</h3>
          <p className="text-sm text-muted">Tag trading mistakes or specific rules broken on this trade.</p>
        </div>
        <div className="flex bg-surface p-1 rounded-lg border border-border self-start">
          <button
            type="button"
            onClick={handleToggleNo}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition ${!showViolations ? 'bg-green-500 text-gray-900' : 'text-muted hover:text-foreground'}`}
          >
            No
          </button>
          <button
            type="button"
            onClick={handleToggleYes}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition ${showViolations ? 'bg-red-500 text-white' : 'text-muted hover:text-foreground'}`}
          >
            Yes
          </button>
        </div>
      </div>

      {/* Quick Mistake Tags */}
      <div className="space-y-2 pt-1">
        <p className="text-xs font-medium text-muted flex items-center gap-1.5">
          <Tag size={12} /> Quick Mistake Tags (click to toggle)
        </p>
        <div className="flex flex-wrap gap-2">
          {PRESET_MISTAKE_TAGS.map((tag) => {
            const active = isPresetSelected(tag);
            const isBusy = busyTag === tag;
            return (
              <button
                key={tag}
                type="button"
                disabled={Boolean(busyTag)}
                onClick={() => handleToggleMistakeTag(tag)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition ${
                  active
                    ? 'bg-rose-500/15 border-rose-500/50 text-rose-600 dark:text-rose-300'
                    : 'bg-surface border-border text-muted hover:text-foreground hover:border-emerald-500/40'
                } disabled:opacity-60`}
              >
                {isBusy && <Loader2 size={11} className="animate-spin" />}
                {tag}
              </button>
            );
          })}
        </div>
      </div>

      {showViolations && (
        <div className="space-y-3 mt-4 pt-3 border-t border-border/60">
          {ruleViolations.map((violation, index) => (
            <div key={`${violation.tradeRuleId}-${index}`} className="grid grid-cols-1 lg:grid-cols-[2fr_1fr_2fr_auto] gap-3 bg-surface p-3 rounded-lg border border-border items-center">
              <FormSelect
                value={violation.tradeRuleId}
                onChange={(e) => updateViolation(index, 'tradeRuleId', e.target.value)}
                className="bg-background border border-border rounded-md py-2 px-3 text-sm focus:border-green-500 outline-none"
              >
                {activeRules.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </FormSelect>
              <FormSelect
                value={violation.severity}
                onChange={(e) => updateViolation(index, 'severity', e.target.value)}
                className="bg-background border border-border rounded-md py-2 px-3 text-sm focus:border-green-500 outline-none"
              >
                {severityOptions.map((sev) => (
                  <option key={sev} value={sev}>{sev}</option>
                ))}
              </FormSelect>
              <input
                value={violation.note || ''}
                onChange={(e) => updateViolation(index, 'note', e.target.value)}
                placeholder="What happened..."
                className="bg-background border border-border rounded-md py-2 px-3 text-sm focus:border-green-500 outline-none"
              />
              <button
                type="button"
                onClick={() => removeViolation(index)}
                aria-label="Remove violation"
                className="text-red-400 hover:text-red-300 p-2"
              >
                <Trash2 size={18} />
              </button>
            </div>
          ))}

          {/* Inline quick-create rule input */}
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="text"
              value={newRuleName}
              onChange={(e) => setNewRuleName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickCreateRule();
                }
              }}
              placeholder="Or create a new rule / mistake tag..."
              className="flex-1 bg-surface border border-border rounded-md py-2 px-3 text-sm text-foreground focus:border-green-500 outline-none"
            />
            <button
              type="button"
              onClick={handleQuickCreateRule}
              disabled={creatingRule || !newRuleName.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition"
            >
              {creatingRule ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              Add Custom
            </button>
          </div>

          {activeRules.length > 0 && (
            <button
              type="button"
              onClick={addRuleViolation}
              className="text-sm font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 dark:hover:text-emerald-300"
            >
              + Add another rule
            </button>
          )}
        </div>
      )}
    </section>
  );
};

export default RuleViolationEditor;
