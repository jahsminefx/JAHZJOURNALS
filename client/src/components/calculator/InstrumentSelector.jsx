import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, ChevronDown, Plus, X, Check } from 'lucide-react';
import {
  INSTRUMENT_SPECS,
  INSTRUMENT_CATEGORIES,
  QUICK_PICK_SYMBOLS,
  searchInstruments,
  normalizeSymbol,
} from '../../config/instrumentSpecs.js';
import { SUPPORTED_QUOTE_CURRENCIES } from '../../services/currencyConversionService.js';

const CATEGORY_LABELS = {
  FOREX_MAJORS: 'Forex Majors',
  FOREX_CROSSES: 'Forex Crosses',
  FOREX_EXOTICS: 'Forex Exotics',
  METALS: 'Metals',
  INDICES: 'Indices',
  CRYPTO: 'Crypto',
  ENERGY: 'Energy',
};

const InstrumentSelector = ({
  value,
  isCustomSymbol = false,
  customQuoteCurrency = 'USD',
  onSelectInstrument,
  onSelectCustomSymbol,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [quoteCurrInput, setQuoteCurrInput] = useState(customQuoteCurrency || 'USD');

  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  const normalizedValue = normalizeSymbol(value);
  const currentBuiltIn = INSTRUMENT_SPECS[normalizedValue] || null;

  useEffect(() => {
    setQuoteCurrInput(customQuoteCurrency || 'USD');
  }, [customQuoteCurrency]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
        setShowCustomForm(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setShowCustomForm(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    if (!showCustomForm && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, showCustomForm]);

  const filteredInstruments = useMemo(
    () => searchInstruments(searchQuery, activeCategory),
    [searchQuery, activeCategory]
  );

  const groupedResults = useMemo(() => {
    const groups = new Map();
    for (const item of filteredInstruments) {
      const groupKey = item.categoryGroup || item.assetClass;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(item);
    }
    return Array.from(groups.entries());
  }, [filteredInstruments]);

  const handleChooseBuiltIn = (symbol) => {
    onSelectInstrument(symbol);
    setIsOpen(false);
    setShowCustomForm(false);
    setSearchQuery('');
  };

  const handleApplyCustom = (e) => {
    e.preventDefault();
    const cleaned = String(customInput || '').trim().toUpperCase().replace(/[^A-Z0-9./_-]/g, '');
    if (!cleaned || cleaned.length < 2) return;
    onSelectCustomSymbol(cleaned, quoteCurrInput || 'USD');
    setIsOpen(false);
    setShowCustomForm(false);
    setCustomInput('');
    setSearchQuery('');
  };

  return (
    <div className="space-y-2 relative" ref={containerRef}>
      {/* Trigger button */}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Select trading instrument or pair"
        onClick={() => {
          setIsOpen((prev) => !prev);
          setShowCustomForm(false);
        }}
        className="w-full min-h-[40px] bg-surface-muted border border-border rounded-xl px-3 py-2 text-left flex items-center justify-between gap-2 hover:border-emerald-500/60 focus:border-emerald-500 focus:outline-none transition-colors cursor-pointer"
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-xs font-black text-foreground truncate">
            {currentBuiltIn ? currentBuiltIn.displayName : String(value || 'EURUSD').toUpperCase()}
          </span>
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface border border-border text-muted">
            {isCustomSymbol && !currentBuiltIn ? 'CUSTOM' : (currentBuiltIn?.assetClass || 'CUSTOM')}
          </span>
        </div>
        <ChevronDown size={15} className={`shrink-0 text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Quick-pick chips */}
      <div className="flex flex-wrap gap-1.5" aria-label="Quick pick instruments">
        {QUICK_PICK_SYMBOLS.map((sym) => {
          const isActive = !isCustomSymbol && normalizedValue === sym;
          return (
            <button
              key={sym}
              type="button"
              onClick={() => handleChooseBuiltIn(sym)}
              className={`px-2 py-0.5 text-[10px] font-bold rounded-md border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-emerald-500/15 border-emerald-500 text-emerald-500 dark:text-emerald-400'
                  : 'bg-surface-muted border-border text-muted hover:text-foreground hover:border-border/80'
              }`}
            >
              {sym}
            </button>
          );
        })}
      </div>

      {/* Popover dropdown */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Instrument search"
          className="absolute left-0 right-0 sm:min-w-[340px] z-50 mt-1 bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden"
        >
          {!showCustomForm ? (
            <>
              <div className="p-2.5 border-b border-border space-y-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search 56 pairs (e.g. gold, nas, dax, gbp)..."
                    aria-label="Search trading instruments"
                    className="w-full bg-surface-muted border border-border rounded-lg pl-8 pr-7 py-1.5 text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear instrument search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-foreground cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {/* Category tabs */}
                <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                  {INSTRUMENT_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(cat.id)}
                      className={`shrink-0 px-2 py-1 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                        activeCategory === cat.id
                          ? 'bg-emerald-500/15 border-emerald-500 text-emerald-500 dark:text-emerald-400'
                          : 'bg-surface-muted border-border text-muted hover:text-foreground'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Instrument list */}
              <div className="max-h-64 overflow-y-auto p-1.5 space-y-2" role="listbox">
                {groupedResults.length === 0 ? (
                  <div className="py-5 px-3 text-center text-xs text-muted space-y-2">
                    <p>No built-in instrument matches &ldquo;{searchQuery}&rdquo;.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomInput(searchQuery.toUpperCase());
                        setShowCustomForm(true);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-500/15 border border-purple-500/40 text-purple-400 font-bold text-xs hover:bg-purple-500/25 cursor-pointer"
                    >
                      <Plus size={13} /> Use &ldquo;{searchQuery.toUpperCase()}&rdquo; as Custom Symbol
                    </button>
                  </div>
                ) : (
                  groupedResults.map(([groupKey, items]) => (
                    <div key={groupKey}>
                      <div className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-muted">
                        {CATEGORY_LABELS[groupKey] || groupKey}
                      </div>
                      <div className="space-y-0.5">
                        {items.map((item) => {
                          const isSelected = !isCustomSymbol && normalizedValue === item.symbol;
                          return (
                            <button
                              key={item.symbol}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => handleChooseBuiltIn(item.symbol)}
                              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-500/15 text-foreground'
                                  : 'hover:bg-surface-muted text-foreground'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-bold">{item.symbol}</span>
                                  <span className="text-[10px] text-muted truncate">{item.name}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[10px] font-mono text-muted">{item.quoteCurrency}</span>
                                {isSelected && <Check size={13} className="text-emerald-400" />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Footer: Custom Symbol action */}
              <div className="p-2 border-t border-border bg-surface-muted/40 flex items-center justify-between gap-2">
                <span className="text-[10px] text-muted font-medium">
                  {filteredInstruments.length} built-in pairs
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCustomInput(searchQuery ? searchQuery.toUpperCase() : '');
                    setShowCustomForm(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-500/15 border border-purple-500/40 text-purple-500 dark:text-purple-400 text-[11px] font-bold hover:bg-purple-500/25 cursor-pointer"
                >
                  <Plus size={12} /> Custom Symbol
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleApplyCustom} className="p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-foreground">Add Custom Broker Symbol</span>
                <button
                  type="button"
                  onClick={() => setShowCustomForm(false)}
                  aria-label="Back to built-in instrument list"
                  className="text-[11px] text-muted hover:text-foreground cursor-pointer"
                >
                  Back
                </button>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="block text-[10px] font-semibold text-muted mb-1">Symbol Name</label>
                  <input
                    type="text"
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value.toUpperCase())}
                    placeholder="e.g. V75, USOIL.m, EURPLN"
                    maxLength={20}
                    autoFocus
                    required
                    className="w-full bg-surface-muted border border-border rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-foreground focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-muted mb-1">Quote / Profit Currency</label>
                  <select
                    value={quoteCurrInput}
                    onChange={(e) => setQuoteCurrInput(e.target.value)}
                    aria-label="Custom symbol quote currency"
                    className="w-full bg-surface-muted border border-border rounded-lg px-2.5 py-1.5 text-xs font-bold text-foreground focus:border-purple-500 focus:outline-none"
                  >
                    {SUPPORTED_QUOTE_CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="text-[10px] text-muted leading-relaxed">
                After selecting a custom symbol, the Broker Specification drawer opens so you can enter your broker&apos;s exact Contract Size, Pip Size, and Tick Size.
              </p>

              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Apply Custom Symbol
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};

export default InstrumentSelector;
