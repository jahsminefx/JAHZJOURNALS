import React from 'react';
import { Filter, ChevronDown, ChevronUp } from 'lucide-react';
import { FormSelect } from '../common/CustomSelect';

const inputStyle = 'mt-1.5 block w-full rounded-xl border border-border/80 bg-surface px-3 py-2 text-xs text-foreground placeholder:text-muted/60 outline-none transition focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/20';

const AnalyticsFilters = ({
  accounts = [],
  strategies = [],
  setups = [],
  filters,
  showAdvancedFilters,
  setShowAdvancedFilters,
  hasAdvancedFilters,
  updateFilter,
}) => (
  <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 sm:p-5 shadow-sm space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Filter size={14} className="text-emerald-600 dark:text-emerald-400" />
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">Filter Executions</span>
      </div>
      <button
        type="button"
        onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
        className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline transition flex items-center gap-1 cursor-pointer"
      >
        <span>{showAdvancedFilters ? 'Fewer filters' : hasAdvancedFilters ? 'Advanced filters (active)' : 'Advanced filters'}</span>
        {showAdvancedFilters ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div>
        <label htmlFor="analytics-account" className="block text-xs font-medium text-foreground">Account</label>
        <FormSelect id="analytics-account" value={filters.accountId} onChange={(e) => updateFilter('accountId', e.target.value)} className={inputStyle}>
          <option value="">All Accounts</option>
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name} ({acc.currency || 'USD'})
            </option>
          ))}
        </FormSelect>
      </div>

      <div>
        <label htmlFor="analytics-pair" className="block text-xs font-medium text-foreground">Pair / Symbol</label>
        <input
          id="analytics-pair"
          value={filters.pair}
          onChange={(e) => updateFilter('pair', e.target.value)}
          placeholder="e.g. EURUSD, XAUUSD"
          className={`${inputStyle} uppercase font-mono font-medium`}
        />
      </div>

      <div>
        <label htmlFor="analytics-start-date" className="block text-xs font-medium text-foreground">From Date</label>
        <input
          id="analytics-start-date"
          type="date"
          value={filters.startDate}
          onChange={(e) => updateFilter('startDate', e.target.value)}
          className={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="analytics-end-date" className="block text-xs font-medium text-foreground">To Date</label>
        <input
          id="analytics-end-date"
          type="date"
          value={filters.endDate}
          onChange={(e) => updateFilter('endDate', e.target.value)}
          className={inputStyle}
        />
      </div>
    </div>

    {showAdvancedFilters && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-3.5 border-t border-border/60">
        <div>
          <label htmlFor="analytics-direction" className="block text-xs font-medium text-foreground">Direction</label>
          <FormSelect id="analytics-direction" value={filters.direction} onChange={(e) => updateFilter('direction', e.target.value)} className={inputStyle}>
            <option value="">Any Direction</option>
            <option value="BUY">Long (Buy)</option>
            <option value="SELL">Short (Sell)</option>
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-session" className="block text-xs font-medium text-foreground">Session</label>
          <FormSelect id="analytics-session" value={filters.session} onChange={(e) => updateFilter('session', e.target.value)} className={inputStyle}>
            <option value="">Any Session</option>
            <option value="ASIAN">Asian</option>
            <option value="LONDON">London</option>
            <option value="NEW_YORK">New York</option>
            <option value="LONDON_NEW_YORK_OVERLAP">London/NY Overlap</option>
            <option value="OTHER">Other</option>
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-strategy" className="block text-xs font-medium text-foreground">Strategy</label>
          <FormSelect id="analytics-strategy" value={filters.strategy} onChange={(e) => updateFilter('strategy', e.target.value)} className={inputStyle}>
            <option value="">All Strategies</option>
            {strategies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-setup" className="block text-xs font-medium text-foreground">Setup</label>
          <FormSelect id="analytics-setup" value={filters.setup} onChange={(e) => updateFilter('setup', e.target.value)} className={inputStyle}>
            <option value="">All Setups</option>
            {setups.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-timeframe" className="block text-xs font-medium text-foreground">Timeframe</label>
          <input
            id="analytics-timeframe"
            value={filters.timeframe}
            onChange={(e) => updateFilter('timeframe', e.target.value)}
            placeholder="e.g. 5M, 15M, 1H"
            className={inputStyle}
          />
        </div>

        <div>
          <label htmlFor="analytics-result" className="block text-xs font-medium text-foreground">Result</label>
          <FormSelect id="analytics-result" value={filters.result} onChange={(e) => updateFilter('result', e.target.value)} className={inputStyle}>
            <option value="">Any Result</option>
            <option value="WIN">Win</option>
            <option value="LOSS">Loss</option>
            <option value="BREAKEVEN">Breakeven</option>
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-followed-plan" className="block text-xs font-medium text-foreground">Followed Plan</label>
          <FormSelect id="analytics-followed-plan" value={filters.followedPlan} onChange={(e) => updateFilter('followedPlan', e.target.value)} className={inputStyle}>
            <option value="">Any</option>
            <option value="true">Yes (Followed)</option>
            <option value="false">No (Deviation)</option>
          </FormSelect>
        </div>

        <div>
          <label htmlFor="analytics-aplus" className="block text-xs font-medium text-foreground">Trade Quality</label>
          <FormSelect id="analytics-aplus" value={filters.isAPlusSetup} onChange={(e) => updateFilter('isAPlusSetup', e.target.value)} className={inputStyle}>
            <option value="">All Setups</option>
            <option value="true">A+ Setups Only</option>
            <option value="false">Non-A+ Setups</option>
          </FormSelect>
        </div>
      </div>
    )}
  </div>
);

export default AnalyticsFilters;
