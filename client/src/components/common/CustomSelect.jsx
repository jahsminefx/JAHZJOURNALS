import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';

const WRAPPER_TOKEN_RE =
  /^(?:(?:sm|md|lg|xl|2xl):)?(?:w-|min-w-|max-w-|flex-|shrink|grow|basis-|self-|col-span-|row-span-|m[tblrxy]?-|!m[tblrxy]?-)/;

const splitClassNames = (raw = '') => {
  const tokens = String(raw || '')
    .split(/\s+/)
    .filter(Boolean);
  const wrapper = [];
  const trigger = [];
  let hasCustomPy = false;

  for (const tok of tokens) {
    if (tok === 'appearance-none' || tok === 'block') continue;
    if (/^(?:(?:sm|md|lg|xl|2xl):)?(?:py-|p-)/.test(tok)) {
      hasCustomPy = true;
    }
    if (WRAPPER_TOKEN_RE.test(tok)) {
      wrapper.push(tok);
    } else {
      trigger.push(tok);
    }
  }

  return {
    wrapperClass: wrapper.join(' '),
    triggerClass: trigger.join(' '),
    hasCustomPy,
  };
};

const extractOptionText = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractOptionText).join('');
  if (React.isValidElement(node) && node.props?.children !== undefined) {
    return extractOptionText(node.props.children);
  }
  return '';
};

const parseOptionsFromChildren = (children, groupLabel = null, parentDisabled = false) => {
  const result = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;

    if (child.type === React.Fragment) {
      result.push(...parseOptionsFromChildren(child.props?.children, groupLabel, parentDisabled));
      return;
    }

    if (child.type === 'optgroup') {
      const nextGroup = child.props?.label || groupLabel || '';
      const nextDisabled = parentDisabled || Boolean(child.props?.disabled);
      result.push(...parseOptionsFromChildren(child.props?.children, nextGroup, nextDisabled));
      return;
    }

    if (child.type === 'option') {
      const label = extractOptionText(child.props?.children).trim() || String(child.props?.value ?? '');
      const val =
        child.props?.value !== undefined ? String(child.props.value) : extractOptionText(child.props?.children);
      result.push({
        value: val,
        label,
        disabled: Boolean(parentDisabled || child.props?.disabled),
        group: groupLabel || undefined,
      });
      return;
    }

    if (child.props?.children !== undefined) {
      result.push(...parseOptionsFromChildren(child.props.children, groupLabel, parentDisabled));
    }
  });
  return result;
};

/**
 * Reusable accessible JAHZJOURNALS Select / Dropdown component.
 * Replaces native <select> elements to avoid browser/Android popups.
 */
export const CustomSelect = ({
  value,
  onChange,
  options = [],
  placeholder = 'Select option',
  disabled = false,
  icon: LeftIcon,
  className = '',
  dropdownClassName = '',
  id,
  name,
  'aria-label': ariaLabel,
  required = false,
  onBlur,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState(null);
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const listboxRef = useRef(null);
  const generatedId = useId();
  const selectId = id || generatedId;
  const listboxId = `${selectId}-listbox`;

  const { wrapperClass, triggerClass, hasCustomPy } = useMemo(
    () => splitClassNames(className),
    [className]
  );

  // Normalize options to { value, label, disabled, badge, icon, group }
  const normalizedOptions = useMemo(
    () =>
      (options || []).map((opt) => {
        if (typeof opt === 'object' && opt !== null) {
          return {
            value: opt.value ?? '',
            label: opt.label ?? String(opt.value ?? ''),
            disabled: Boolean(opt.disabled),
            badge: opt.badge,
            icon: opt.icon,
            group: opt.group,
          };
        }
        return {
          value: opt,
          label: String(opt),
          disabled: false,
        };
      }),
    [options]
  );

  const selectedOption = normalizedOptions.find(
    (opt) => String(opt.value) === String(value ?? '')
  );

  const updateMenuPosition = useCallback(() => {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 210 && spaceAbove > spaceBelow;
    const availableSpace = Math.max(120, Math.min(280, openAbove ? spaceAbove : spaceBelow));

    const width = Math.min(Math.max(rect.width, 160), vw - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));

    setMenuStyle({
      position: 'fixed',
      left,
      width,
      maxHeight: availableSpace,
      ...(openAbove ? { bottom: vh - rect.top + 6 } : { top: rect.bottom + 6 }),
      zIndex: 9999,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      setMenuStyle(null);
      return undefined;
    }
    updateMenuPosition();

    const handleRepositionOrClose = (event) => {
      if (event.type === 'scroll' && listboxRef.current && listboxRef.current.contains(event.target)) {
        return;
      }
      updateMenuPosition();
    };

    window.addEventListener('resize', handleRepositionOrClose);
    window.addEventListener('scroll', handleRepositionOrClose, true);

    return () => {
      window.removeEventListener('resize', handleRepositionOrClose);
      window.removeEventListener('scroll', handleRepositionOrClose, true);
    };
  }, [isOpen, updateMenuPosition]);

  // Close on outside click or touch (including checking the portal listbox)
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleOutsideClick = (event) => {
      const target = event.target;
      const inTrigger = containerRef.current && containerRef.current.contains(target);
      const inMenu = listboxRef.current && listboxRef.current.contains(target);
      if (!inTrigger && !inMenu) {
        setIsOpen(false);
        onBlur?.();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [isOpen, onBlur]);

  // Adjust highlighted index when opening
  useEffect(() => {
    if (isOpen) {
      const selectedIndex = normalizedOptions.findIndex(
        (opt) => String(opt.value) === String(value ?? '')
      );
      setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
    } else {
      setHighlightedIndex(-1);
    }
  }, [isOpen, value, normalizedOptions]);

  const handleKeyDown = (event) => {
    if (disabled) return;

    switch (event.key) {
      case ' ':
      case 'Enter': {
        event.preventDefault();
        if (isOpen) {
          if (highlightedIndex >= 0 && highlightedIndex < normalizedOptions.length) {
            const opt = normalizedOptions[highlightedIndex];
            if (!opt.disabled) {
              onChange?.(opt.value);
              setIsOpen(false);
              triggerRef.current?.focus();
            }
          }
        } else {
          setIsOpen(true);
        }
        break;
      }
      case 'ArrowDown': {
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
        } else if (normalizedOptions.length > 0) {
          setHighlightedIndex((prev) => {
            const next = prev + 1;
            return next < normalizedOptions.length ? next : 0;
          });
        }
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
        } else if (normalizedOptions.length > 0) {
          setHighlightedIndex((prev) => {
            const next = prev - 1;
            return next >= 0 ? next : normalizedOptions.length - 1;
          });
        }
        break;
      }
      case 'Home': {
        if (isOpen && normalizedOptions.length > 0) {
          event.preventDefault();
          setHighlightedIndex(0);
        }
        break;
      }
      case 'End': {
        if (isOpen && normalizedOptions.length > 0) {
          event.preventDefault();
          setHighlightedIndex(normalizedOptions.length - 1);
        }
        break;
      }
      case 'Escape': {
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          setIsOpen(false);
          triggerRef.current?.focus();
        }
        break;
      }
      case 'Tab': {
        if (isOpen) {
          setIsOpen(false);
          onBlur?.();
        }
        break;
      }
      default:
        break;
    }
  };

  const handleSelectOption = (opt) => {
    if (opt.disabled) return;
    onChange?.(opt.value);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const listboxContent =
    isOpen && menuStyle ? (
      <div
        ref={listboxRef}
        id={listboxId}
        role="listbox"
        aria-labelledby={selectId}
        tabIndex={-1}
        style={menuStyle}
        className={`overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-2xl backdrop-blur-md ${dropdownClassName}`}
      >
        {normalizedOptions.length === 0 ? (
          <div className="px-3 py-2 text-center text-xs text-muted">No options available</div>
        ) : (
          normalizedOptions.map((opt, index) => {
            const isSelected = String(opt.value) === String(value ?? '');
            const isHighlighted = index === highlightedIndex;
            const prevGroup = index > 0 ? normalizedOptions[index - 1]?.group : undefined;
            const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);

            return (
              <React.Fragment key={`${opt.value}-${index}`}>
                {showGroupHeader && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted select-none">
                    {opt.group}
                  </div>
                )}
                <div
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled}
                  onClick={() => handleSelectOption(opt)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={`flex cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                    opt.disabled
                      ? 'cursor-not-allowed opacity-40'
                      : isSelected
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                      : isHighlighted
                      ? 'bg-surface-muted text-foreground'
                      : 'text-foreground hover:bg-surface-muted'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    {opt.icon && <opt.icon size={15} className="shrink-0 text-muted" />}
                    <span className="truncate">{opt.label}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    {opt.badge && (
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-xs font-semibold text-muted">
                        {opt.badge}
                      </span>
                    )}
                    {isSelected && <Check size={16} className="shrink-0 text-emerald-500" />}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>
    ) : null;

  return (
    <div
      ref={containerRef}
      className={`relative min-w-0 ${wrapperClass} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
    >
      {name && <input type="hidden" name={name} value={value ?? ''} required={required} />}

      <button
        ref={triggerRef}
        id={selectId}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-label={ariaLabel || placeholder}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`flex w-full min-w-0 items-center justify-between rounded-lg border border-border bg-surface px-3.5 ${
          hasCustomPy ? '' : 'py-2.5 sm:py-3'
        } text-left text-sm text-foreground shadow-sm transition outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 hover:border-border/80 ${triggerClass}`}
      >
        <div className="flex min-w-0 items-center gap-2.5 truncate">
          {LeftIcon && <LeftIcon size={16} className="shrink-0 text-muted" aria-hidden="true" />}
          {selectedOption ? (
            <span className="truncate font-medium text-foreground">{selectedOption.label}</span>
          ) : (
            <span className="truncate text-muted">{placeholder}</span>
          )}
        </div>

        <ChevronDown
          size={16}
          className={`shrink-0 text-muted transition-transform duration-200 ml-2 ${
            isOpen ? 'rotate-180 text-emerald-500' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {listboxContent &&
        (typeof document !== 'undefined' ? createPortal(listboxContent, document.body) : listboxContent)}
    </div>
  );
};

/**
 * Drop-in replacement for native `<select>` elements across JAHZJOURNALS forms.
 * Supports JSX `<option>`/`<optgroup>` children, controlled `value`/`onChange`,
 * uncontrolled `defaultValue`, and `react-hook-form` `{...register('field')}` refs.
 */
export const FormSelect = React.forwardRef(
  (
    {
      value,
      defaultValue,
      onChange,
      onBlur,
      name,
      id,
      disabled = false,
      required = false,
      className = '',
      dropdownClassName = '',
      placeholder,
      'aria-label': ariaLabel,
      children,
      options: explicitOptions,
    },
    forwardedRef
  ) => {
    const hiddenInputRef = useRef(null);

    const parsedOptions = useMemo(() => {
      if (Array.isArray(explicitOptions)) return explicitOptions;
      return parseOptionsFromChildren(children);
    }, [explicitOptions, children]);

    const resolveFallbackInitial = () => {
      if (defaultValue !== undefined) return String(defaultValue);
      const hasEmpty = parsedOptions.some((o) => String(o.value) === '');
      if (hasEmpty) return '';
      const firstEnabled = parsedOptions.find((o) => !o.disabled);
      return firstEnabled ? String(firstEnabled.value) : '';
    };

    const isControlled = value !== undefined;
    const [uncontrolledValue, setUncontrolledValue] = useState(resolveFallbackInitial);

    const effectiveValue = isControlled ? String(value ?? '') : uncontrolledValue;

    // Intercept programmatic `.value = ...` writes (e.g. react-hook-form reset / setValue)
    const setHiddenInputRef = useCallback(
      (node) => {
        hiddenInputRef.current = node;
        if (node && !node.__jahzPatchedValue && typeof HTMLInputElement !== 'undefined') {
          const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
          if (desc?.set && desc?.get) {
            node.__jahzPatchedValue = true;
            Object.defineProperty(node, 'value', {
              configurable: true,
              get() {
                return desc.get.call(this);
              },
              set(nextVal) {
                const str = nextVal === null || nextVal === undefined ? '' : String(nextVal);
                desc.set.call(this, str);
                if (!node.__jahzInternalWrite) {
                  setUncontrolledValue(str);
                }
              },
            });
          }
        }
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef && typeof forwardedRef === 'object') {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const writeHiddenValue = (nextStr) => {
      const node = hiddenInputRef.current;
      if (!node) return null;
      node.__jahzInternalWrite = true;
      try {
        node.value = nextStr;
      } finally {
        node.__jahzInternalWrite = false;
      }
      return node;
    };

    // Keep hidden input synchronized when controlled `value` or initial options change
    useEffect(() => {
      if (!isControlled && defaultValue === undefined && uncontrolledValue === '' && parsedOptions.length > 0) {
        const hasEmpty = parsedOptions.some((o) => String(o.value) === '');
        if (!hasEmpty) {
          const firstEnabled = parsedOptions.find((o) => !o.disabled);
          if (firstEnabled) {
            setUncontrolledValue(String(firstEnabled.value));
            return;
          }
        }
      }
      if (hiddenInputRef.current) {
        writeHiddenValue(effectiveValue);
      }
    }, [effectiveValue, isControlled, defaultValue, uncontrolledValue, parsedOptions]);

    const handleSelectChange = (nextVal) => {
      const nextStr = nextVal === null || nextVal === undefined ? '' : String(nextVal);
      if (!isControlled) {
        setUncontrolledValue(nextStr);
      }
      const targetNode = writeHiddenValue(nextStr) || { name, value: nextStr };
      if (typeof onChange === 'function') {
        onChange({
          target: targetNode,
          currentTarget: targetNode,
          type: 'change',
        });
      }
      if (typeof onBlur === 'function') {
        onBlur({
          target: targetNode,
          currentTarget: targetNode,
          type: 'blur',
        });
      }
    };

    const handleBlur = () => {
      const targetNode = hiddenInputRef.current || { name, value: effectiveValue };
      if (typeof onBlur === 'function') {
        onBlur({
          target: targetNode,
          currentTarget: targetNode,
          type: 'blur',
        });
      }
    };

    const resolvedPlaceholder =
      placeholder ||
      parsedOptions.find((o) => String(o.value) === '')?.label ||
      'Select option';

    return (
      <>
        <input
          ref={setHiddenInputRef}
          type="hidden"
          name={name}
          defaultValue={effectiveValue}
          disabled={disabled}
        />
        <CustomSelect
          id={id}
          value={effectiveValue}
          onChange={handleSelectChange}
          onBlur={handleBlur}
          options={parsedOptions}
          placeholder={resolvedPlaceholder}
          disabled={disabled}
          required={required}
          className={className}
          dropdownClassName={dropdownClassName}
          aria-label={ariaLabel}
        />
      </>
    );
  }
);

FormSelect.displayName = 'FormSelect';

export default CustomSelect;
