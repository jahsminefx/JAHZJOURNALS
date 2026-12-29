import React from 'react';
import AiDraftHelper from './AiDraftHelper';

const TradeReflectionReview = ({ register, getValues, setValue, trade, ruleViolations = [], emotionLogs = [] }) => {
  return (
    <section className="bg-surface-muted p-6 rounded-xl border border-border space-y-4">
      <h3 className="text-lg font-medium text-emerald-600 dark:text-emerald-400">Notes &amp; Reflection</h3>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <label className="text-sm text-muted">
          Why did you enter this trade? (Thesis)
          <textarea rows="3" {...register('entryReason')} className="mt-1 block w-full bg-surface border border-border rounded-md py-2 px-3 focus:outline-none focus:border-green-500 resize-none" />
        </label>
        <label className="text-sm text-muted">
          Why did you exit?
          <textarea rows="3" {...register('exitReason')} className="mt-1 block w-full bg-surface border border-border rounded-md py-2 px-3 focus:outline-none focus:border-green-500 resize-none" />
        </label>
        <div className="text-sm text-muted">
          <label className="block">
            Pre-trade Notes (Feelings/Thoughts)
            <textarea rows="3" {...register('notesBefore')} className="mt-1 block w-full bg-surface border border-border rounded-md py-2 px-3 focus:outline-none focus:border-green-500 resize-none" />
          </label>
          <AiDraftHelper
            getValues={getValues}
            setValue={setValue}
            fieldName="notesBefore"
            draftType="BEFORE"
            trade={trade}
            ruleViolations={ruleViolations}
            emotionLogs={emotionLogs}
          />
        </div>
        <div className="text-sm text-muted">
          <label className="block">
            Post-trade Reflection (What went well/wrong?)
            <textarea rows="3" {...register('notesAfter')} className="mt-1 block w-full bg-surface border border-border rounded-md py-2 px-3 focus:outline-none focus:border-green-500 resize-none" />
          </label>
          <AiDraftHelper
            getValues={getValues}
            setValue={setValue}
            fieldName="notesAfter"
            draftType="AFTER"
            trade={trade}
            ruleViolations={ruleViolations}
            emotionLogs={emotionLogs}
          />
        </div>
      </div>
    </section>
  );
};

export default TradeReflectionReview;
