const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config();

const prisma = require('../config/prisma');
const { computeContentHash } = require('../validation/communitySchemas');

/**
 * Idempotently seeds ONE clearly labelled official JAHZJOURNALS welcome/guidelines discussion.
 * Never creates fake member activity, testimonials, replies, or artificial engagement.
 */
async function main() {
  const superAdmin = await prisma.user.findFirst({
    where: { role: 'SUPER_ADMIN', isDisabled: false },
    select: { id: true },
  });
  if (!superAdmin) {
    console.log('[Community Welcome] No active SUPER_ADMIN found — skipping.');
    return;
  }

  const channel = await prisma.communityChannel.findUnique({
    where: { slug: 'general-trading-discussion' },
  });
  if (!channel) {
    console.log('[Community Welcome] Default channel missing — run seedCommunityChannels.js first.');
    return;
  }

  const title = 'Welcome to JAHZJOURNALS Community — Official Guidelines';
  const body = [
    'Welcome! This Community is a focused space for evidence, trade review, risk discipline, and trading psychology — not a signal group or promotional feed.',
    'What belongs here: thoughtful questions, Market Context observations (with invalidation), privacy-safe Journal Reflections, rule/discipline lessons, prop-firm prep discussions, and Platform Help.',
    'What does not belong here: buy/sell signals, copy-trading offers, guaranteed profit claims, affiliate links, paid signal groups, broker referrals, or private account details/credentials.',
    'Beta trust protection: new members’ first two contributions are reviewed by moderation to keep the space safe from spam, scams, and signals.',
    'Verified Mentor badges confirm an active approved mentor account only — they do not imply guaranteed results, profitability, or financial advice.',
  ].join('\n\n');
  const bodyHash = computeContentHash(`RULE_DISCIPLINE_LESSON\n${title}\n${body}`);

  const existing = await prisma.communityPost.findFirst({
    where: { channelId: channel.id, isOfficial: true, title },
    select: { id: true },
  });

  if (existing) {
    console.log('[Community Welcome] Official welcome post already exists — skipping.');
    return;
  }

  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.communityPost.create({
      data: {
        channelId: channel.id,
        authorId: superAdmin.id,
        discussionType: 'RULE_DISCIPLINE_LESSON',
        title,
        body,
        bodyHash,
        status: 'PUBLISHED',
        isOfficial: true,
        isPinned: true,
      },
    });
    await tx.communityChannel.update({
      where: { id: channel.id },
      data: { postCount: { increment: 1 }, lastPostAt: p.createdAt },
    });
    return p;
  });

  console.log(`[Community Welcome] Created official welcome post: ${post.id}`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[Community Welcome] Failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
