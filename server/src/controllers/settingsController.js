const { z } = require('zod');
const prisma = require('../config/prisma');

const brokerProfileInstrumentOverrideSchema = z.object({
  contractSize: z.coerce.number().positive().optional(),
  pipSize: z.coerce.number().positive().optional(),
  tickSize: z.coerce.number().positive().optional(),
  tickValue: z.coerce.number().positive().optional(),
  lotStep: z.coerce.number().positive().optional(),
  minLot: z.coerce.number().positive().optional(),
  maxLot: z.coerce.number().positive().optional(),
  quoteCurrency: z.string().trim().min(3).max(10).optional(),
  decimals: z.coerce.number().int().min(0).max(8).optional(),
  customSymbol: z.boolean().optional(),
}).strict().superRefine((val, ctx) => {
  if (val.minLot !== undefined && val.maxLot !== undefined && val.minLot > val.maxLot) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Minimum lot cannot exceed maximum lot.' });
  }
  if (val.lotStep !== undefined && val.maxLot !== undefined && val.lotStep > val.maxLot) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Lot step cannot exceed maximum lot.' });
  }
});

const brokerProfileSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(100),
  accountCurrency: z.string().trim().min(3).max(10).optional().default('USD'),
  commissionPerLot: z.coerce.number().min(0).max(10000).optional().default(0),
  commissionType: z.enum(['ROUND_TRIP', 'PER_SIDE']).optional().default('ROUND_TRIP'),
  defaultSpreadPips: z.coerce.number().min(0).max(10000).optional().default(0),
  defaultSlippagePips: z.coerce.number().min(0).max(10000).optional().default(0),
  instrumentOverrides: z.record(z.string().max(30), brokerProfileInstrumentOverrideSchema).optional().default({}),
  updatedAt: z.string().max(64).optional(),
}).strict();

const brokerProfilesSchema = z.array(brokerProfileSchema).max(30);

const getSettings = async (req, res) => {
  try {
    let settings = await prisma.userSettings.findUnique({
      where: { userId: req.user.id },
    });

    if (!settings) {
      settings = await prisma.userSettings.create({
        data: { userId: req.user.id },
      });
    }

    res.json(settings);
  } catch (error) {
    console.error('Failed to get settings:', error);
    res.status(500).json({ message: "We couldn't retrieve your settings." });
  }
};

const floatFields = [
  'defaultRiskPercent', 'minimumRiskRewardRatio', 'dailyLossLimit', 
  'riskPerTrade', 'dailyDrawdownLimit', 'weeklyDrawdownLimit'
];
const intFields = [
  'maxTradesPerDay', 'maxLossesPerDay', 'maximumOpenTrades', 
  'stopAfterLosses', 'maximumScreenshotsPerTrade'
];

const updateSettingsSection = async (req, res, sectionFields) => {
  try {
    const dataToUpdate = {};
    for (const field of sectionFields) {
      if (req.body[field] !== undefined) {
        let val = req.body[field];
        if (field === 'brokerProfiles') {
          const parsedProfiles = brokerProfilesSchema.safeParse(val);
          if (!parsedProfiles.success) {
            return res.status(400).json({ message: 'Invalid broker profiles configuration.' });
          }
          dataToUpdate.brokerProfiles = parsedProfiles.data;
          continue;
        }
        if (val === '') {
          val = null;
        } else if (floatFields.includes(field)) {
          val = parseFloat(val);
          if (isNaN(val)) val = null;
        } else if (intFields.includes(field)) {
          val = parseInt(val, 10);
          if (isNaN(val)) val = null;
        }
        dataToUpdate[field] = val;
      }
    }

    if (dataToUpdate.includeScreenshots !== undefined && dataToUpdate.allowScreenshotAnalysis === undefined) {
      dataToUpdate.allowScreenshotAnalysis = dataToUpdate.includeScreenshots;
    }
    if (dataToUpdate.allowScreenshotAnalysis !== undefined && dataToUpdate.includeScreenshots === undefined) {
      dataToUpdate.includeScreenshots = dataToUpdate.allowScreenshotAnalysis;
    }

    if (Object.keys(dataToUpdate).length === 0) {
      return res.status(400).json({ message: 'No valid settings provided to update.' });
    }

    if (dataToUpdate.defaultTradingAccountId) {
      const ownedAccount = await prisma.tradingAccount.findFirst({
        where: { id: dataToUpdate.defaultTradingAccountId, userId: req.user.id },
        select: { id: true },
      });
      if (!ownedAccount) {
        return res.status(400).json({ message: 'Selected default trading account does not belong to you.' });
      }
    }

    const settings = await prisma.userSettings.upsert({
      where: { userId: req.user.id },
      update: dataToUpdate,
      create: { userId: req.user.id, ...dataToUpdate },
    });

    res.json(settings);
  } catch (error) {
    console.error('Failed to update settings:', error);
    res.status(500).json({ message: 'We hit a snag updating your settings.' });
  }
};

const updateTradingPreferences = (req, res) => updateSettingsSection(req, res, [
  'defaultTradingAccountId',
  'defaultRiskPercent',
  'minimumRiskRewardRatio',
  'defaultHigherTimeframe',
  'defaultEntryTimeframe',
  'mainStrategy',
  'mainPairs',
  'preferredSession',
  'maxTradesPerDay',
  'maxLossesPerDay',
  'dailyLossLimit',
  'brokerProfiles',
]);

const updateRiskSettings = (req, res) => updateSettingsSection(req, res, [
  'riskPerTrade',
  'dailyDrawdownLimit',
  'weeklyDrawdownLimit',
  'maximumOpenTrades',
  'stopAfterLosses',
  'warnRiskAboveLimit',
  'warnRiskRewardBelowMinimum',
  'brokerProfiles',
]);

const updateJournalPreferences = (req, res) => updateSettingsSection(req, res, [
  'defaultTradeGrade',
  'requireScreenshotBeforeCompletion',
  'requirePostTradeNotes',
  'requireEmotionTracking',
  'requireRuleChecklist',
  'showOpenTradesFirst',
  'defaultTradeListView',
  'defaultAnalyticsPeriod',
  'requiredTradeFields',
  'defaultScreenshotType',
  'defaultScreenshotQuality',
  'maximumScreenshotsPerTrade',
  'automaticallyCompressImages',
  'keepOriginalImage',
  'deleteCloudinaryImagesWithTrade',
  'enableAiTradeReviews',
  'generateReviewAfterClose',
  'includeEmotions',
  'includeRuleViolations',
  'includeScreenshots',
  'allowScreenshotAnalysis',
  'weeklyAiSummary',
  'coachingTone',
  'assignedMentor',
  'shareTradesWithMentor',
  'shareScreenshots',
  'shareEmotions',
  'shareWeeklyReviews',
  'allowMentorComments',
]);

const updateNotifications = (req, res) => updateSettingsSection(req, res, [
  'weeklyReviewReminders',
  'dailyJournalingReminders',
  'tradeFollowUpReminders',
  'riskLimitWarnings',
  'propFirmDrawdownWarnings',
  'mentorFeedbackNotifications',
  'productUpdates',
  'emailNotifications',
  'inAppNotifications',
]);

const updateAppearance = (req, res) => updateSettingsSection(req, res, [
  'theme',
  'dashboardDensity',
  'tradeTableDensity',
  'chartAnimations',
  'preferredDateFormat',
  'preferredNumberFormat',
]);

const updateSecurity = (req, res) => updateSettingsSection(req, res, [
  'loginAlerts',
]);

const updateBilling = (req, res) => updateSettingsSection(req, res, [
  'billingEmail',
  'renewalReminders',
]);

const updateDataPrivacy = (req, res) => updateSettingsSection(req, res, [
  'allowAiUseOfJournalData',
  'allowScreenshotAnalysis',
  'allowTradeDataAnalysis',
  'enableJahzAi',
  'shareTradesWithMentor',
  'shareScreenshots',
  'shareEmotions',
  'shareWeeklyReviews',
  'allowMentorComments',
]);

module.exports = {
  getSettings,
  updateTradingPreferences,
  updateRiskSettings,
  updateJournalPreferences,
  updateNotifications,
  updateAppearance,
  updateSecurity,
  updateBilling,
  updateDataPrivacy,
};
