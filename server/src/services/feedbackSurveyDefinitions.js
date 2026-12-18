const SURVEY_TIMING = Object.freeze({
  SNOOZE_HOURS: 12,
  NEW_USER: Object.freeze({
    minAgeHours: 24,
    inviteWindowStartHours: 24,
    inviteWindowEndHours: 36,
    recommendedBenchmark:
      '2–3 days after signup (active trigger set to 24–36 hours per product config)',
  }),
  INACTIVE_USER: Object.freeze({
    minAgeHours: 120,
    inviteWindowStartHours: 120,
    inviteWindowEndHours: 168,
    requiresZeroTrades: true,
    recommendedBenchmark: '5–7 days after signup with no trade logged',
  }),
});

const VALID_MAIN_GOALS = Object.freeze([
  'Trading discipline',
  'Risk management',
  'Prop-firm preparation',
  'Trade analysis',
  'Emotions/psychology',
  'Other',
]);

const SURVEY_THEMES = Object.freeze({
  ONBOARDING_FRICTION: {
    key: 'ONBOARDING_FRICTION',
    label: 'Onboarding Friction',
    description: 'Confusing first steps, setup hurdles, or trouble getting started.',
  },
  PRICING_CONCERN: {
    key: 'PRICING_CONCERN',
    label: 'Pricing Concern',
    description: 'Cost, free-plan limits, payment options, or currency questions.',
  },
  MISSING_FEATURE: {
    key: 'MISSING_FEATURE',
    label: 'Missing Feature',
    description: 'Requested tools, broker/MT4/MT5 auto-sync, mobile app, or missing capabilities.',
  },
  UNCLEAR_VALUE: {
    key: 'UNCLEAR_VALUE',
    label: 'Unclear Value',
    description: 'Unsure what JAHZJOURNALS offers, expecting signals/advice, or unconvinced yet.',
  },
  TECHNICAL_ISSUE: {
    key: 'TECHNICAL_ISSUE',
    label: 'Technical Issue',
    description: 'Bugs, errors, slow loading, verification emails, or import/upload issues.',
  },
  NOT_TRADING_YET: {
    key: 'NOT_TRADING_YET',
    label: 'Not Trading Yet / Timing',
    description: 'No trades taken yet, waiting for market setups, or short on time.',
  },
  PROP_FIRM_NEEDS: {
    key: 'PROP_FIRM_NEEDS',
    label: 'Prop-Firm Needs',
    description: 'Funded challenge tracking, drawdown rules, payout tracking, or evaluation workflows.',
  },
  POSITIVE_SMOOTH: {
    key: 'POSITIVE_SMOOTH',
    label: 'Smooth / Positive',
    description: 'Everything felt smooth and clear with no blockers reported.',
  },
  OTHER: {
    key: 'OTHER',
    label: 'Other / General',
    description: 'General comments that do not fit a specific category yet.',
  },
});

const VALID_SURVEY_THEME_KEYS = Object.freeze(Object.keys(SURVEY_THEMES));

const SURVEY_DEFINITIONS = Object.freeze({
  NEW_USER: {
    type: 'NEW_USER',
    title: "How's your start with JAHZJOURNALS?",
    intro:
      'Thanks for joining JAHZJOURNALS! Answer 4 quick questions to help us make your Forex, Gold, and prop-firm trading journal even better.',
    inAppInviteTitle: 'Got 1 minute to share how JAHZJOURNALS feels so far?',
    inAppInviteMessage:
      'Tell us what brought you here and what would make your first week more helpful—just 4 quick questions.',
    emailSubject: 'Quick question about your start with JAHZJOURNALS (1 min)',
    triggerSummary:
      'Appears 24–36 hours after signup (recommended benchmark: 2–3 days). Dismissing with "Remind me later" brings it back after 12 hours.',
    questions: [
      {
        key: 'broughtYou',
        label: 'What brought you to JAHZJOURNALS?',
        type: 'text_with_chips',
        required: true,
        maxLength: 400,
        placeholder: 'e.g. YouTube video, TikTok, prop-firm prep, friend recommendation...',
        chips: [
          'YouTube',
          'YouTube Shorts',
          'TikTok',
          'Instagram',
          'Friend / Community',
          'Google Search',
        ],
      },
      {
        key: 'mainGoal',
        label: 'What are you mainly trying to improve?',
        type: 'single_select',
        required: true,
        options: [...VALID_MAIN_GOALS],
        otherKey: 'mainGoalOther',
        otherMaxLength: 200,
        otherPlaceholder: 'Tell us what else you want to improve...',
      },
      {
        key: 'signupHesitation',
        label: 'What nearly stopped you from signing up?',
        type: 'text_with_chips',
        required: false,
        maxLength: 500,
        placeholder: 'Share anything that made you hesitate, or tap below if it felt easy...',
        chips: ['Nothing — signup felt smooth'],
      },
      {
        key: 'firstWeekImprovement',
        label: 'What would make your first week with JAHZJOURNALS more useful?',
        type: 'textarea',
        required: false,
        maxLength: 600,
        placeholder: 'Any quick win, guide, or feature that would help you right away...',
      },
    ],
  },
  INACTIVE_USER: {
    type: 'INACTIVE_USER',
    title: 'Need a hand logging your first trade?',
    intro:
      'No pressure at all—share 4 quick answers about what got in the way so we can make JAHZJOURNALS simpler and more useful for your trading routine.',
    inAppInviteTitle: "Haven't logged your first trade yet? Tell us what got in the way",
    inAppInviteMessage:
      'It takes less than a minute—share 4 quick answers so we can make getting started easier for you.',
    emailSubject: 'Need a hand getting started with JAHZJOURNALS?',
    triggerSummary:
      'Triggers 5–7 days after signup when 0 trades have been logged. Dismissing with "Remind me later" brings it back after 12 hours.',
    questions: [
      {
        key: 'stoppedGettingStarted',
        label: 'What stopped you from getting started?',
        type: 'text_with_chips',
        required: true,
        maxLength: 500,
        placeholder: 'e.g. Haven’t taken a trade this week, wasn’t sure what to click first...',
        chips: [
          "Haven't taken a trade yet",
          'Not sure where to start',
          'Short on time',
          'Wanted broker auto-sync',
        ],
      },
      {
        key: 'expectedFirstAction',
        label: 'What were you expecting to do first after signing up?',
        type: 'text',
        required: false,
        maxLength: 500,
        placeholder: 'e.g. Connect my broker, import MT5 history, log a Gold setup...',
      },
      {
        key: 'unclearOrDifficult',
        label: 'Was anything unclear or difficult to use?',
        type: 'text',
        required: false,
        maxLength: 500,
        placeholder: 'Let us know if any screen, form, or button felt confusing...',
      },
      {
        key: 'returnValue',
        label: 'What would make JAHZJOURNALS useful enough for you to return?',
        type: 'textarea',
        required: false,
        maxLength: 600,
        placeholder: 'What single change would bring you back into your journal regularly?',
      },
    ],
  },
});

const THEME_PATTERNS = [
  {
    key: 'TECHNICAL_ISSUE',
    patterns: [
      /\bbug\b/i,
      /\berror\b/i,
      /\bcrash(ed|ing)?\b/i,
      /\bbroken\b/i,
      /\bnot working\b/i,
      /\bdoesn'?t work\b/i,
      /\bfail(ed|ing)?\b/i,
      /\bslow\b/i,
      /\bstuck\b/i,
      /\bverification email\b/i,
      /\blogin\b/i,
      /\bblank screen\b/i,
      /\bglitch\b/i,
      /\bissue importing\b/i,
      /\bupload fail/i,
    ],
  },
  {
    key: 'PRICING_CONCERN',
    patterns: [
      /\bpric(e|ing)\b/i,
      /\bexpensive\b/i,
      /\bcost\b/i,
      /\bpaid\b/i,
      /\bpaywall\b/i,
      /\bfree plan\b/i,
      /\bfree tier\b/i,
      /\btrial\b/i,
      /\bsubscription\b/i,
      /\bbilling\b/i,
      /\bafford\b/i,
      /\bcheap(er)?\b/i,
      /\bpaystack\b/i,
      /\bstripe\b/i,
      /\bcard declined\b/i,
      /\btrade limit\b/i,
    ],
  },
  {
    key: 'ONBOARDING_FRICTION',
    patterns: [
      /\bonboard/i,
      /\bnot sure where to start\b/i,
      /\bfigure out how\b/i,
      /\bhow to start\b/i,
      /\bwhere to start\b/i,
      /\bconfus(ed|ing)\b/i,
      /\bunclear\b/i,
      /\bdifficult\b/i,
      /\bhard to use\b/i,
      /\bcomplicated\b/i,
      /\boverwhelm/i,
      /\btoo many fields\b/i,
      /\bwalkthrough\b/i,
      /\btutorial\b/i,
      /\bguide\b/i,
      /\bfirst step/i,
      /\bdidn'?t know what to click\b/i,
      /\bsetup took\b/i,
    ],
  },
  {
    key: 'MISSING_FEATURE',
    patterns: [
      /\bauto[- ]?sync\b/i,
      /\bbroker sync\b/i,
      /\bmt4\b/i,
      /\bmt5\b/i,
      /\bctrader\b/i,
      /\btradelocker\b/i,
      /\btradingview\b/i,
      /\bmobile app\b/i,
      /\bios\b/i,
      /\bandroid app\b/i,
      /\bmissing\b/i,
      /\bfeature\b/i,
      /\bwish it had\b/i,
      /\bneed an?\b/i,
      /\badd support for\b/i,
      /\bintegration\b/i,
      /\bcsv import\b/i,
      /\bbacktest/i,
      /\breplay\b/i,
    ],
  },
  {
    key: 'UNCLEAR_VALUE',
    patterns: [
      /\bsignal(s)?\b/i,
      /\badvice\b/i,
      /\balerts? to buy\b/i,
      /\bwhy should i use\b/i,
      /\bnot sure if i need\b/i,
      /\bdifference\b/i,
      /\bexcel\b/i,
      /\bnotion\b/i,
      /\bspreadsheet\b/i,
      /\balready use\b/i,
      /\bworth it\b/i,
      /\bvalue\b/i,
      /\bwhat it does\b/i,
      /\bthought it was\b/i,
      /\bnot useful\b/i,
    ],
  },
  {
    key: 'PROP_FIRM_NEEDS',
    patterns: [
      /\bprop[- ]?firm\b/i,
      /\bftmo\b/i,
      /\bfunding pips\b/i,
      /\bfunded\b/i,
      /\bchallenge\b/i,
      /\bdrawdown\b/i,
      /\bdaily loss\b/i,
      /\bpayout\b/i,
      /\bevaluation\b/i,
    ],
  },
  {
    key: 'NOT_TRADING_YET',
    patterns: [
      /\bhaven'?t taken a trade\b/i,
      /\bno trade(s)? yet\b/i,
      /\bnot trading\b/i,
      /\btaking a break\b/i,
      /\bweekend\b/i,
      /\bshort on time\b/i,
      /\bbusy\b/i,
      /\bwork schedule\b/i,
      /\bwaiting for (a )?(setup|market|monday)\b/i,
      /\bmarket (was )?closed\b/i,
      /\bjust signed up\b/i,
    ],
  },
];

const POSITIVE_ONLY_PATTERN =
  /\b(nothing\b|no issue|no problem|signup felt smooth|everything (felt )?(good|great|smooth|clear|easy)|all good|none\b)\b/i;

const classifySurveyThemes = (surveyType, answers = {}) => {
  const fieldsToInspect =
    surveyType === 'NEW_USER'
      ? [
          answers.signupHesitation,
          answers.firstWeekImprovement,
          answers.mainGoalOther,
          answers.broughtYou,
        ]
      : [
          answers.stoppedGettingStarted,
          answers.expectedFirstAction,
          answers.unclearOrDifficult,
          answers.returnValue,
        ];

  const combinedText = fieldsToInspect
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean)
    .join(' | ');

  if (!combinedText) {
    return { primaryTheme: 'OTHER', themes: ['OTHER'] };
  }

  const scored = [];
  for (const group of THEME_PATTERNS) {
    let score = 0;
    for (const pattern of group.patterns) {
      if (pattern.test(combinedText)) {
        score += 1;
      }
    }
    if (score > 0) {
      scored.push({ key: group.key, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const nonBroughtYouText = fieldsToInspect
    .slice(0, surveyType === 'NEW_USER' ? 3 : 4)
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean)
    .join(' | ');

  if (scored.length === 0) {
    if (nonBroughtYouText && POSITIVE_ONLY_PATTERN.test(nonBroughtYouText)) {
      return { primaryTheme: 'POSITIVE_SMOOTH', themes: ['POSITIVE_SMOOTH'] };
    }
    return { primaryTheme: 'OTHER', themes: ['OTHER'] };
  }

  const themes = scored.slice(0, 3).map((item) => item.key);
  return {
    primaryTheme: themes[0],
    themes,
  };
};

const extractAcquisitionSource = (broughtYouText = '') => {
  const raw = String(broughtYouText || '').trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  if (lower.includes('youtube short') || lower.includes('yt short') || lower === 'shorts') {
    return 'YouTube Shorts';
  }
  if (lower.includes('youtube') || lower.includes('yt')) {
    return 'YouTube';
  }
  if (lower.includes('tiktok') || lower.includes('tik tok')) {
    return 'TikTok';
  }
  if (lower.includes('instagram') || lower.includes('ig') || lower.includes('reels')) {
    return 'Instagram';
  }
  if (
    lower.includes('friend') ||
    lower.includes('community') ||
    lower.includes('discord') ||
    lower.includes('telegram') ||
    lower.includes('mentor') ||
    lower.includes('word of mouth')
  ) {
    return 'Friend / Community';
  }
  if (lower.includes('google') || lower.includes('search') || lower.includes('seo')) {
    return 'Google Search';
  }
  if (lower.includes('twitter') || lower === 'x' || /\bx\b/.test(lower)) {
    return 'X / Twitter';
  }
  return 'Other';
};

module.exports = {
  SURVEY_TIMING,
  VALID_MAIN_GOALS,
  SURVEY_THEMES,
  VALID_SURVEY_THEME_KEYS,
  SURVEY_DEFINITIONS,
  classifySurveyThemes,
  extractAcquisitionSource,
};
