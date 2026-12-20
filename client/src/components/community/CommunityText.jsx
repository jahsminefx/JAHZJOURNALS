import React from 'react';
import { Link } from 'react-router-dom';
import { tokenizeCommunityText } from './communityConstants';

/**
 * Safe plain-text renderer for Community content.
 * Renders only React text nodes and safe internal /u/:username Links (no raw HTML injection).
 */
const CommunityText = ({ text, className = '' }) => {
  const tokens = tokenizeCommunityText(text);
  return (
    <p className={`whitespace-pre-wrap break-words leading-relaxed ${className}`}>
      {tokens.map((tok, idx) =>
        tok.type === 'mention' ? (
          <Link
            key={`${tok.username}-${idx}`}
            to={`/u/${encodeURIComponent(tok.username)}`}
            onClick={(e) => e.stopPropagation()}
            className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-0.5"
          >
            {tok.value}
          </Link>
        ) : (
          <React.Fragment key={idx}>{tok.value}</React.Fragment>
        )
      )}
    </p>
  );
};

export default CommunityText;
