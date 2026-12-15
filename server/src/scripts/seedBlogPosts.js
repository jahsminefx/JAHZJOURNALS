const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function seedBlogPosts() {
  console.log('[Seed Blog Posts] Starting idempotent migration of blog articles...');

  const candidatePaths = [
    path.resolve(__dirname, '../../../client/src/data/blogPosts.js'),
    path.resolve(process.cwd(), 'client/src/data/blogPosts.js'),
    path.resolve(process.cwd(), '../client/src/data/blogPosts.js'),
    path.resolve(__dirname, '../../client/src/data/blogPosts.js'),
  ];

  let blogPath = null;
  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      blogPath = candidate;
      break;
    }
  }

  if (!blogPath) {
    console.warn('[Seed Blog Posts] blogPosts.js file not found in any candidate paths:', candidatePaths);
    return;
  }

  console.log(`[Seed Blog Posts] Found blog source at: ${blogPath}`);
  const raw = fs.readFileSync(blogPath, 'utf8');
  const cleaned = raw.replace(/export\s+const\s+BLOG_POSTS\s*=\s*/, 'return ');
  const fn = new Function(cleaned);
  const posts = fn();

  if (!Array.isArray(posts) || posts.length === 0) {
    throw new Error('No articles found in blogPosts.js');
  }

  console.log(`[Seed Blog Posts] Loaded ${posts.length} articles from file. Processing...`);

  let createdCount = 0;
  let updatedCount = 0;

  for (const post of posts) {
    const existing = await prisma.blogPost.findUnique({
      where: { slug: post.slug },
    });

    const data = {
      slug: post.slug,
      title: post.title,
      summary: post.summary || post.excerpt,
      excerpt: post.excerpt || post.summary,
      content: post.content,
      category: post.category,
      tags: Array.isArray(post.tags) ? post.tags : [],
      readTime: post.readTime || '8 min read',
      publishedAt: post.publishedAt ? new Date(post.publishedAt) : new Date(),
      status: post.status || 'PUBLISHED',
      featured: Boolean(post.featured),
      authorName: post.author?.name || 'Jahsmine Aninta',
      authorTitle: post.author?.title || 'Founder & Senior Architect, JAHZJOURNALS',
      authorAvatar: post.author?.avatar || '/logo-mark.png',
      coverImage: post.coverImage || null,
      altText: post.altText || null,
      keywords: post.keywords || null,
      tableOfContents: Array.isArray(post.tableOfContents) ? post.tableOfContents : [],
      contextualCta: post.contextualCta || null,
    };

    if (existing) {
      await prisma.blogPost.update({
        where: { id: existing.id },
        data: {
          ...data,
          youtubeVideo: existing.youtubeVideo !== undefined ? existing.youtubeVideo : (post.youtubeVideo || null),
        },
      });
      updatedCount++;
    } else {
      await prisma.blogPost.create({
        data: {
          ...data,
          youtubeVideo: post.youtubeVideo || null,
        },
      });
      createdCount++;
    }
  }

  const totalInDb = await prisma.blogPost.count();
  console.log(`[Seed Blog Posts] Complete! Created: ${createdCount}, Updated: ${updatedCount}, Total in DB: ${totalInDb}`);

  return { createdCount, updatedCount, totalInDb };
}

if (require.main === module) {
  seedBlogPosts()
    .catch((err) => {
      console.error('[Seed Blog Posts] Migration error:', err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}

module.exports = { seedBlogPosts };
