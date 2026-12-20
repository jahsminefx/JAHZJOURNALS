const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config();

const prisma = require('../config/prisma');
const { seedDefaultCommunityChannels } = require('../services/community/communityConfigService');

async function main() {
  console.log('[Community Seed] Starting idempotent Community channel seed...');
  const result = await seedDefaultCommunityChannels(prisma);
  console.log(
    `[Community Seed] Complete! Created: ${result.created}, Existing: ${result.existing}, Total defaults: ${result.total}`
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[Community Seed] Failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
