const { z } = require('zod');
const prisma = require('../config/prisma');
const { logAudit } = require('../services/auditService');
const {
  SURVEY_TIMING,
  VALID_MAIN_GOALS,
  SURVEY_THEMES,
  VALID_SURVEY_THEME_KEYS,
  SURVEY_DEFINITIONS,
} = require('../services/feedbackSurveyDefinitions');
const {
  getPendingSurveyForUser,
  snoozeSurveyForUser,
  dismissSurveyForUser,
  submitSurveyForUser,
} = require('../services/feedbackSurveyService');

const surveyTypeParamSchema = z.enum(['NEW_USER', 'INACTIVE_USER']);

const newUserSubmitSchema = z
  .object({
    broughtYou: z
      .string({ error: 'Please tell us what brought you to JAHZJOURNALS.' })
      .trim()
      .min(1, 'Please tell us what brought you to JAHZJOURNALS.')
      .max(400, 'Please keep your answer under 400 characters.'),
    mainGoal: z.enum(VALID_MAIN_GOALS, {
      error: 'Please choose what you are mainly trying to improve.',
    }),
    mainGoalOther: z.string().trim().max(200).optional().default(''),
    signupHesitation: z.string().trim().max(500).optional().default(''),
    firstWeekImprovement: z.string().trim().max(600).optional().default(''),
    submittedVia: z
      .enum(['IN_APP_MODAL', 'EMAIL_LINK', 'NOTIFICATION_LINK'])
      .optional()
      .default('IN_APP_MODAL'),
  })
  .strict();

const inactiveUserSubmitSchema = z
  .object({
    stoppedGettingStarted: z
      .string({ error: 'Please share what stopped you from getting started.' })
      .trim()
      .min(1, 'Please share what stopped you from getting started.')
      .max(500, 'Please keep your answer under 500 characters.'),
    expectedFirstAction: z.string().trim().max(500).optional().default(''),
    unclearOrDifficult: z.string().trim().max(500).optional().default(''),
    returnValue: z.string().trim().max(600).optional().default(''),
    submittedVia: z
      .enum(['IN_APP_MODAL', 'EMAIL_LINK', 'NOTIFICATION_LINK'])
      .optional()
      .default('IN_APP_MODAL'),
  })
  .strict();

const adminUpdateSurveySchema = z
  .object({
    primaryTheme: z.enum(VALID_SURVEY_THEME_KEYS).optional(),
    themes: z.array(z.enum(VALID_SURVEY_THEME_KEYS)).min(1).max(4).optional(),
    reviewStatus: z.enum(['NEW', 'REVIEWED', 'ACTIONED', 'ARCHIVED']).optional(),
    staffNote: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  subscriptionPlan: true,
  createdAt: true,
};

const getFirstZodIssueMessage = (error, fallback = 'Please check your input and try again.') => {
  const issues = error?.issues || error?.errors || [];
  if (Array.isArray(issues) && issues.length > 0 && issues[0]?.message) {
    return issues[0].message;
  }
  return fallback;
};

const escapeCsvField = (val) => {
  if (val === null || val === undefined) return '';
  let str = String(val);
  const isPlainNumber = typeof val === 'number' || /^-?\d+(\.\d+)?$/.test(str.trim());
  if (!isPlainNumber && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const buildAdminSurveyWhere = ({ surveyType, theme, reviewStatus, search } = {}) => {
  const where = {};

  if (surveyType && ['NEW_USER', 'INACTIVE_USER'].includes(surveyType)) {
    where.surveyType = surveyType;
  }

  if (theme && VALID_SURVEY_THEME_KEYS.includes(theme)) {
    where.OR = [{ primaryTheme: theme }, { themes: { has: theme } }];
  }

  if (reviewStatus && ['NEW', 'REVIEWED', 'ACTIONED', 'ARCHIVED'].includes(reviewStatus)) {
    where.reviewStatus = reviewStatus;
  }

  if (search && String(search).trim()) {
    const q = String(search).trim();
    const searchOr = [
      { staffNote: { contains: q, mode: 'insensitive' } },
      { acquisitionSource: { contains: q, mode: 'insensitive' } },
      { primaryGoal: { contains: q, mode: 'insensitive' } },
      { user: { name: { contains: q, mode: 'insensitive' } } },
      { user: { email: { contains: q, mode: 'insensitive' } } },
    ];
    if (where.OR) {
      where.AND = [{ OR: where.OR }, { OR: searchOr }];
      delete where.OR;
    } else {
      where.OR = searchOr;
    }
  }

  return where;
};

// User Endpoints

const getPendingSurvey = async (req, res) => {
  try {
    const rawType = req.query?.type ? String(req.query.type).trim().toUpperCase() : null;
    let requestedType = null;
    if (rawType) {
      const parsedType = surveyTypeParamSchema.safeParse(rawType);
      if (!parsedType.success) {
        return res.status(400).json({ message: 'Invalid survey type parameter.' });
      }
      requestedType = parsedType.data;
    }

    const result = await getPendingSurveyForUser(req.user.id, {
      requestedType,
      isImpersonating: Boolean(req.user?.isImpersonating),
    });

    res.json({
      survey: result.survey || null,
      alreadyCompleted: Boolean(result.alreadyCompleted),
      openedDirectly: Boolean(result.openedDirectly),
      snoozedUntil: result.snoozedUntil || null,
      snoozeHours: result.snoozeHours || SURVEY_TIMING.SNOOZE_HOURS,
      reason: result.reason || null,
    });
  } catch (error) {
    console.error('[FeedbackSurvey] Failed checking pending survey:', error);
    res.status(500).json({ message: 'Could not check feedback survey status right now.' });
  }
};

const submitSurvey = async (req, res) => {
  try {
    const parsedType = surveyTypeParamSchema.safeParse(req.params.surveyType);
    if (!parsedType.success) {
      return res.status(400).json({ message: 'Invalid survey type.' });
    }
    const surveyType = parsedType.data;

    const schema = surveyType === 'NEW_USER' ? newUserSubmitSchema : inactiveUserSubmitSchema;
    const parsedBody = schema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({
        message: getFirstZodIssueMessage(
          parsedBody.error,
          'Please check your survey answers and try again.'
        ),
      });
    }

    const result = await submitSurveyForUser(req.user.id, surveyType, parsedBody.data);

    const statusCode = result.alreadySubmitted ? 200 : 201;
    res.status(statusCode).json({
      message: result.alreadySubmitted
        ? 'Your feedback was already saved. Thank you!'
        : 'Thank you! Your feedback helps us make JAHZJOURNALS better.',
      alreadySubmitted: result.alreadySubmitted,
      response: {
        id: result.response.id,
        surveyType: result.response.surveyType,
        primaryTheme: result.response.primaryTheme,
        createdAt: result.response.createdAt,
      },
    });
  } catch (error) {
    if (error?.statusCode === 404) {
      return res.status(404).json({ message: error.message });
    }
    console.error('[FeedbackSurvey] Failed saving survey submission:', error);
    res.status(500).json({ message: 'Could not save your feedback right now. Please try again.' });
  }
};

const snoozeSurvey = async (req, res) => {
  try {
    const parsedType = surveyTypeParamSchema.safeParse(req.params.surveyType);
    if (!parsedType.success) {
      return res.status(400).json({ message: 'Invalid survey type.' });
    }

    const result = await snoozeSurveyForUser(req.user.id, parsedType.data);
    res.json({
      message: result.alreadyCompleted
        ? 'You already completed this survey.'
        : "Got it—we'll check back in 12 hours.",
      alreadyCompleted: Boolean(result.alreadyCompleted),
      status: result.status,
      snoozedUntil: result.snoozedUntil,
      snoozeHours: result.snoozeHours || SURVEY_TIMING.SNOOZE_HOURS,
    });
  } catch (error) {
    if (error?.statusCode === 404) {
      return res.status(404).json({ message: error.message });
    }
    console.error('[FeedbackSurvey] Failed snoozing survey:', error);
    res.status(500).json({ message: 'Could not snooze survey right now.' });
  }
};

const dismissSurvey = async (req, res) => {
  try {
    const parsedType = surveyTypeParamSchema.safeParse(req.params.surveyType);
    if (!parsedType.success) {
      return res.status(400).json({ message: 'Invalid survey type.' });
    }

    const result = await dismissSurveyForUser(req.user.id, parsedType.data);
    res.json({
      message: 'Survey dismissed.',
      alreadyCompleted: Boolean(result.alreadyCompleted),
      status: result.status,
    });
  } catch (error) {
    if (error?.statusCode === 404) {
      return res.status(404).json({ message: error.message });
    }
    console.error('[FeedbackSurvey] Failed dismissing survey:', error);
    res.status(500).json({ message: 'Could not dismiss survey right now.' });
  }
};

// Admin & Support Endpoints

const getAdminSurveys = async (req, res) => {
  try {
    const pageNum = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const skip = (pageNum - 1) * limitNum;

    const where = buildAdminSurveyWhere(req.query);

    const [responses, total, allSummaryRows] = await Promise.all([
      prisma.feedbackSurveyResponse.findMany({
        where,
        skip,
        take: limitNum,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: SAFE_USER_SELECT },
        },
      }),
      prisma.feedbackSurveyResponse.count({ where }),
      prisma.feedbackSurveyResponse.findMany({
        select: {
          surveyType: true,
          primaryTheme: true,
          themes: true,
          reviewStatus: true,
          primaryGoal: true,
          acquisitionSource: true,
        },
      }),
    ]);

    let newUserCount = 0;
    let inactiveUserCount = 0;
    let unreviewedCount = 0;
    const themeCounts = new Map(VALID_SURVEY_THEME_KEYS.map((k) => [k, 0]));
    const goalCounts = new Map();
    const sourceCounts = new Map();

    for (const row of allSummaryRows) {
      if (row.surveyType === 'NEW_USER') newUserCount += 1;
      if (row.surveyType === 'INACTIVE_USER') inactiveUserCount += 1;
      if (row.reviewStatus === 'NEW') unreviewedCount += 1;

      const rowThemes = new Set(
        Array.isArray(row.themes) && row.themes.length > 0 ? row.themes : [row.primaryTheme]
      );
      for (const themeKey of rowThemes) {
        if (themeCounts.has(themeKey)) {
          themeCounts.set(themeKey, themeCounts.get(themeKey) + 1);
        }
      }

      if (row.primaryGoal) {
        goalCounts.set(row.primaryGoal, (goalCounts.get(row.primaryGoal) || 0) + 1);
      }

      if (row.acquisitionSource) {
        sourceCounts.set(
          row.acquisitionSource,
          (sourceCounts.get(row.acquisitionSource) || 0) + 1
        );
      }
    }

    const themeBreakdown = VALID_SURVEY_THEME_KEYS.map((key) => ({
      key,
      label: SURVEY_THEMES[key].label,
      description: SURVEY_THEMES[key].description,
      count: themeCounts.get(key) || 0,
    })).sort((a, b) => b.count - a.count);

    const goalBreakdown = Array.from(goalCounts.entries())
      .map(([goal, count]) => ({ goal, count }))
      .sort((a, b) => b.count - a.count);

    const sourceBreakdown = Array.from(sourceCounts.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count);

    res.json({
      responses,
      total,
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
      summary: {
        totalResponses: allSummaryRows.length,
        newUserCount,
        inactiveUserCount,
        unreviewedCount,
        themeBreakdown,
        goalBreakdown,
        sourceBreakdown,
      },
      definitions: SURVEY_DEFINITIONS,
      themes: SURVEY_THEMES,
      timing: SURVEY_TIMING,
    });
  } catch (error) {
    console.error('[FeedbackSurvey Admin] Failed loading survey responses:', error);
    res.status(500).json({ message: 'Failed to load user feedback surveys.' });
  }
};

const updateAdminSurveyResponse = async (req, res) => {
  try {
    const parsed = adminUpdateSurveySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid survey update fields.' });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ message: 'No valid update fields supplied.' });
    }

    const existing = await prisma.feedbackSurveyResponse.findUnique({
      where: { id: req.params.id },
    });
    if (!existing) {
      return res.status(404).json({ message: 'Feedback survey response not found.' });
    }

    const updateData = {
      reviewedById: req.user.id,
      reviewedAt: new Date(),
    };

    const hasThemeChange =
      parsed.data.primaryTheme !== undefined || parsed.data.themes !== undefined;

    if (hasThemeChange) {
      let nextPrimary = parsed.data.primaryTheme || existing.primaryTheme;
      let nextThemes = parsed.data.themes
        ? [...parsed.data.themes]
        : Array.isArray(existing.themes)
          ? [...existing.themes]
          : [nextPrimary];

      if (parsed.data.themes && !parsed.data.primaryTheme && !nextThemes.includes(nextPrimary)) {
        nextPrimary = nextThemes[0];
      }
      if (!nextThemes.includes(nextPrimary)) {
        nextThemes = [nextPrimary, ...nextThemes];
      }
      nextThemes = Array.from(new Set(nextThemes)).slice(0, 4);

      updateData.primaryTheme = nextPrimary;
      updateData.themes = nextThemes;
      updateData.themeSource = 'MANUAL';
    }

    if (parsed.data.reviewStatus !== undefined) {
      updateData.reviewStatus = parsed.data.reviewStatus;
    }
    if (parsed.data.staffNote !== undefined) {
      updateData.staffNote = parsed.data.staffNote;
    }

    const updated = await prisma.feedbackSurveyResponse.update({
      where: { id: req.params.id },
      data: updateData,
      include: {
        user: { select: SAFE_USER_SELECT },
      },
    });

    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_FEEDBACK_SURVEY',
      resource: 'FeedbackSurveyResponse',
      resourceId: updated.id,
      oldValue: {
        primaryTheme: existing.primaryTheme,
        themes: existing.themes,
        reviewStatus: existing.reviewStatus,
      },
      newValue: parsed.data,
      ipAddress: req.ip,
    });

    res.json(updated);
  } catch (error) {
    console.error('[FeedbackSurvey Admin] Failed updating survey response:', error);
    res.status(500).json({ message: 'Failed to update survey response.' });
  }
};

const exportAdminSurveysCsv = async (req, res) => {
  try {
    const where = buildAdminSurveyWhere(req.query);
    const rows = await prisma.feedbackSurveyResponse.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 2000,
      include: {
        user: { select: SAFE_USER_SELECT },
      },
    });

    const headers = [
      'id',
      'surveyType',
      'submittedAt',
      'userName',
      'userEmail',
      'subscriptionPlan',
      'acquisitionSource',
      'primaryGoal',
      'primaryTheme',
      'themes',
      'themeSource',
      'reviewStatus',
      'hoursSinceSignup',
      'tradesAtSubmission',
      'submittedVia',
      'q1_answer',
      'q2_answer',
      'q3_answer',
      'q4_answer',
      'staffNote',
    ];

    const lines = [headers.join(',')];
    for (const r of rows) {
      const a = r.answers && typeof r.answers === 'object' ? r.answers : {};
      const q1 =
        r.surveyType === 'NEW_USER' ? a.broughtYou || '' : a.stoppedGettingStarted || '';
      const q2 =
        r.surveyType === 'NEW_USER'
          ? a.mainGoal === 'Other' && a.mainGoalOther
            ? `Other: ${a.mainGoalOther}`
            : a.mainGoal || ''
          : a.expectedFirstAction || '';
      const q3 =
        r.surveyType === 'NEW_USER' ? a.signupHesitation || '' : a.unclearOrDifficult || '';
      const q4 =
        r.surveyType === 'NEW_USER' ? a.firstWeekImprovement || '' : a.returnValue || '';

      const rowValues = [
        r.id,
        r.surveyType,
        r.createdAt ? new Date(r.createdAt).toISOString() : '',
        r.user?.name || '',
        r.user?.email || '',
        r.user?.subscriptionPlan || '',
        r.acquisitionSource || '',
        r.primaryGoal || '',
        r.primaryTheme,
        Array.isArray(r.themes) ? r.themes.join('; ') : '',
        r.themeSource,
        r.reviewStatus,
        r.hoursSinceSignup,
        r.tradesAtSubmission,
        r.submittedVia,
        q1,
        q2,
        q3,
        q4,
        r.staffNote || '',
      ];
      lines.push(rowValues.map(escapeCsvField).join(','));
    }

    await logAudit({
      adminId: req.user.id,
      action: 'EXPORT_FEEDBACK_SURVEYS',
      resource: 'FeedbackSurveyResponse',
      resourceId: 'CSV_EXPORT',
      newValue: { exportedCount: rows.length },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="jahzjournals-feedback-surveys.csv"');
    res.status(200).send(lines.join('\n'));
  } catch (error) {
    console.error('[FeedbackSurvey Admin] Failed exporting survey CSV:', error);
    res.status(500).json({ message: 'Failed to export feedback surveys CSV.' });
  }
};

module.exports = {
  getPendingSurvey,
  submitSurvey,
  snoozeSurvey,
  dismissSurvey,
  getAdminSurveys,
  updateAdminSurveyResponse,
  exportAdminSurveysCsv,
};
